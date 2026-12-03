import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

const supabaseUrl=process.env.SUPABASE_URL;
const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
const apiKey=process.env.HIGGSFIELD_API_KEY;
if(!supabaseUrl||!serviceKey) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
const supabase=createClient(supabaseUrl,serviceKey,{auth:{persistSession:false}});
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let shuttingDown=false;
for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>{console.log(signal+" received; finishing the current video segment before shutdown");shuttingDown=true;});

function findVideoUrl(value){
 if(!value||typeof value!=="object")return null;
 for(const k of ["video_url","url"]){if(typeof value[k]==="string"&&value[k].startsWith("https://"))return value[k];}
 for(const v of Object.values(value)){if(v&&typeof v==="object"){const found=findVideoUrl(v);if(found)return found;}}
 return null;
}
async function waitForHiggsfield(request,segmentId=null){
 const statusUrl=request.status_url||("https://api.higgsfield.ai/requests/"+encodeURIComponent(request.request_id)+"/status");
 for(let i=0;i<90;i++){
  if(segmentId)await supabase.from("generation_segments").update({updated_at:new Date().toISOString()}).eq("id",segmentId);
  const r=await fetch(statusUrl,{headers:{Authorization:"Key "+apiKey}});
  const data=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error("Higgsfield status "+r.status);
  const status=String(data.status||data.state||"").toLowerCase();
  if(["completed","complete","succeeded","success","finished"].includes(status))return data;
  if(["failed","error","cancelled","canceled","nsfw"].includes(status))throw new Error(String(data.error||data.message||"Higgsfield generation failed"));
  await sleep(5000);
 }
 throw new Error("Higgsfield generation timed out");
}
async function runFfmpeg(args){
 await new Promise((resolve,reject)=>{
  const child=spawn("ffmpeg",args,{stdio:"inherit"});
  child.on("error",reject);child.on("close",code=>code===0?resolve():reject(new Error("ffmpeg exited "+code)));
 });
}
async function failJob(jobId,segmentId,error){
 const detail=String(error);
 const providerBalanceLow=/insufficient|not enough|low balance|balance too low|credits? exhausted|no credits|funds required|payment required/i.test(detail);
 const code=providerBalanceLow?"PROVIDER_INSUFFICIENT_BALANCE":"VIDEO_SEGMENT_FAILED";
 const message=providerBalanceLow
  ?"Le solde API Higgsfield est insuffisant. Les crédits WINNER réservés ont été restitués."
  :"Une séquence vidéo a échoué : "+detail.slice(0,380);
 if(segmentId)await supabase.from("generation_segments").update({status:"failed",error_code:code,error_message:message,updated_at:new Date().toISOString()}).eq("id",segmentId);
 await supabase.from("generation_segments").update({status:"failed",error_code:code,error_message:"Une séquence du projet a échoué.",updated_at:new Date().toISOString()}).eq("generation_job_id",jobId).in("status",["queued","processing"]);
 await supabase.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:code,p_error_message:message});
}
async function processOne(segment){
 const {data:job,error:jobError}=await supabase.from("generation_jobs").select("id,user_id,model_id,prompt,parameters,status").eq("id",segment.generation_job_id).single();
 if(jobError||!job||["succeeded","refunded"].includes(job.status))return;
 const {data:model,error:modelError}=await supabase.from("ai_models").select("id,code,name,api_provider_model,capabilities,provider_id,ai_providers(code)").eq("id",job.model_id).single();
 if(modelError||!model)throw new Error("AI model not found");
 if(model.ai_providers?.code!=="higgsfield")throw new Error("Long-video worker currently supports Higgsfield models only");
 if(!apiKey)throw new Error("HIGGSFIELD_API_KEY is not configured");
 if(model.capabilities?.requires_video_reference)throw new Error("This model requires a reference-video upload and is not yet enabled for segment jobs");
 const modelPath=String(model.api_provider_model||"");
 if(!modelPath)throw new Error("Provider API path is not configured for "+model.code);
 const resolution=String(job.parameters?.resolution||"480p");
 const aspect=String(job.parameters?.aspect_ratio||"9:16");
 let requestId=String(segment.external_job_id||"");
 let statusUrl=null;
 if(!requestId){
  const submit=await fetch("https://api.higgsfield.ai/"+modelPath,{
   method:"POST",headers:{Authorization:"Key "+apiKey,"Content-Type":"application/json"},
   body:JSON.stringify({prompt:segment.prompt,duration:segment.duration_seconds,resolution,aspect_ratio:aspect,generate_audio:true,...(Array.isArray(job.parameters?.image_urls)&&job.parameters.image_urls.length?{image_urls:job.parameters.image_urls}:{}),...(Array.isArray(job.parameters?.video_urls)&&job.parameters.video_urls.length?{video_urls:job.parameters.video_urls}:{})})
  });
  const accepted=await submit.json().catch(()=>({}));
  if(!submit.ok)throw new Error("Higgsfield rejected segment: "+String(accepted.message||submit.statusText));
  requestId=String(accepted.request_id||accepted.id||accepted.job_id||"");
  if(!requestId)throw new Error("Higgsfield response has no request_id");
  statusUrl=accepted.status_url||null;
  await supabase.from("generation_segments").update({external_job_id:requestId,updated_at:new Date().toISOString()}).eq("id",segment.id);
 }
 const result=await waitForHiggsfield({request_id:requestId,status_url:statusUrl},segment.id);
 const videoUrl=findVideoUrl(result.video||result.output||result.result||result);
 if(!videoUrl)throw new Error("Higgsfield completed but returned no video URL");
 const download=await fetch(videoUrl);
 if(!download.ok)throw new Error("Unable to download generated segment");
 const bytes=new Uint8Array(await download.arrayBuffer());
 if(bytes.byteLength>300*1024*1024)throw new Error("Generated segment exceeds 300 MB");
 const objectPath=job.user_id+"/"+job.id+"/segments/"+String(segment.segment_index).padStart(3,"0")+".mp4";
 const {error:uploadError}=await supabase.storage.from("winner-creations").upload(objectPath,bytes,{contentType:"video/mp4",upsert:true});
 if(uploadError)throw uploadError;
 const {error:updateError}=await supabase.from("generation_segments").update({
  status:"succeeded",output_url:videoUrl,bucket_id:"winner-creations",object_path:objectPath,updated_at:new Date().toISOString()
 }).eq("id",segment.id);
 if(updateError)throw updateError;
 await finalizeIfReady(job.id);
}
async function finalizeIfReady(jobId){
 const {data:segments}=await supabase.from("generation_segments").select("id,status,segment_index,bucket_id,object_path").eq("generation_job_id",jobId).order("segment_index");
 if(!segments?.length||segments.some(s=>s.status!=="succeeded"))return;
 const {data:job}=await supabase.from("generation_jobs").select("id,user_id,status,parameters").eq("id",jobId).single();
 if(!job||["succeeded","refunded"].includes(job.status))return;
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),"winner-video-"));
 try{
  const list=[];
  for(const seg of segments){
   const {data:file,error}=await supabase.storage.from(seg.bucket_id||"winner-creations").download(seg.object_path);
   if(error||!file)throw error||new Error("Segment storage file missing");
   const local=path.join(dir,"segment-"+seg.segment_index+".mp4");
   await fs.writeFile(local,new Uint8Array(await file.arrayBuffer()));
   list.push("file '"+local.replaceAll("'","'\\''")+"'");
  }
  const listPath=path.join(dir,"concat.txt");await fs.writeFile(listPath,list.join("\n")+"\n");
  const output=path.join(dir,"winner-final.mp4");
  await runFfmpeg(["-hide_banner","-y","-threads","1","-f","concat","-safe","0","-i",listPath,
   "-map","0:v:0","-map","0:a?","-c:v","libx264","-preset","ultrafast","-crf","24","-c:a","aac","-b:a","128k","-movflags","+faststart",output]);
  const finalBytes=new Uint8Array(await fs.readFile(output));
  const objectPath=job.user_id+"/"+job.id+"/result.mp4";
  const {error:uploadError}=await supabase.storage.from("winner-creations").upload(objectPath,finalBytes,{contentType:"video/mp4",upsert:true});
  if(uploadError)throw uploadError;
  const {error:assetError}=await supabase.from("generation_assets").upsert({
   generation_job_id:job.id,user_id:job.user_id,asset_type:"video",bucket_id:"winner-creations",object_path:objectPath,
   mime_type:"video/mp4",size_bytes:finalBytes.byteLength,duration_seconds:Number(job.parameters?.duration_seconds||0)||null
  },{onConflict:"generation_job_id,asset_type"});
  if(assetError)throw assetError;
  const {error:settleError}=await supabase.rpc("settle_generation_credits",{p_job_id:job.id,p_success:true});
  if(settleError)throw settleError;
 }catch(error){await failJob(jobId,null,error);}
 finally{await fs.rm(dir,{recursive:true,force:true});}
}
async function loop(){
 console.log("WINNER video segment worker started");
 while(!shuttingDown){
  try{
   if(!apiKey){console.error("HIGGSFIELD_API_KEY missing; waiting for secret configuration");await sleep(30000);continue;}
   const staleBefore=new Date(Date.now()-15*60*1000).toISOString();
   const {data:segments,error}=await supabase.from("generation_segments").select("*").or("status.eq.queued,and(status.eq.processing,updated_at.lt."+staleBefore+")").order("created_at").limit(1);
   if(error)throw error;
   if(!segments?.length){
    const {data:pendingJobs}=await supabase.from("generation_jobs").select("id").eq("status","processing").limit(10);
    for(const pending of pendingJobs||[])await finalizeIfReady(pending.id);
    await sleep(5000);continue;
   }
   const segment=segments[0];
   const {data:claimed}=await supabase.from("generation_segments").update({status:"processing",updated_at:new Date().toISOString()}).eq("id",segment.id).eq("status",segment.status).select("*").maybeSingle();
   if(!claimed)continue;
   try{await processOne(claimed);}catch(error){console.error("Segment failed",claimed.id,error);await failJob(claimed.generation_job_id,claimed.id,error);}
  }catch(error){console.error("Worker loop error",error);await sleep(10000);}
 }
 console.log("WINNER video segment worker stopped cleanly");
}
loop().catch(error=>{console.error(error);process.exit(1);});
