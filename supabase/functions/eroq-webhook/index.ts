import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json","Connection":"keep-alive"}});
const encoder=new TextEncoder();
function hex(bytes:ArrayBuffer){return [...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,"0")).join("");}
async function verifySignature(raw:string,header:string,secret:string){
 const parts=Object.fromEntries(header.split(",").map(part=>{const i=part.indexOf("=");return i<0?[part,""]:[part.slice(0,i).trim(),part.slice(i+1).trim()];}));
 const timestamp=Number(parts.t),signature=String(parts.v1||"");
 if(!Number.isFinite(timestamp)||!signature||Math.abs(Date.now()/1000-timestamp)>300)return false;
 const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const digest=hex(await crypto.subtle.sign("HMAC",key,encoder.encode(timestamp+"."+raw)));
 if(digest.length!==signature.length)return false;
 let mismatch=0;for(let i=0;i<digest.length;i++)mismatch|=digest.charCodeAt(i)^signature.toLowerCase().charCodeAt(i);
 return mismatch===0;
}
function findUrl(value:any,depth=0):string|null{
 if(depth>8||value==null)return null;
 if(typeof value==="string")return value.startsWith("https://")?value:null;
 if(Array.isArray(value)){for(const v of value){const found=findUrl(v,depth+1);if(found)return found;}return null;}
 if(typeof value!=="object")return null;
 for(const key of ["result_url","video_url","audio_url","image_url","output_url","url","data","output","result","files","artifacts"]){if(value[key]!==undefined){const found=findUrl(value[key],depth+1);if(found)return found;}}
 for(const [key,v] of Object.entries(value)){if(!["result_url","video_url","audio_url","image_url","output_url","url","data","output","result","files","artifacts"].includes(key)){const found=findUrl(v,depth+1);if(found)return found;}}
 return null;
}
function safeMediaUrl(raw:string){try{const u=new URL(raw);return u.protocol==="https:"?u:null;}catch{return null;}}
async function processEvent(event:any,admin:any,apiKey:string){
 const eventType=String(event?.type||"");
 const externalId=String(event?.data?.id||event?.data?.generation_id||"");
 if(!externalId)throw new Error("Webhook event is missing data.id");
 const {data:pj,error:pjError}=await admin.from("provider_jobs").select("id,generation_job_id,provider_id,external_job_id,status,request_metadata,response_metadata").eq("external_job_id",externalId).maybeSingle();
 if(pjError)throw pjError;
 if(!pj)return {ignored:true,reason:"generation_not_found"};
 const {data:provider}=await admin.from("ai_providers").select("code").eq("id",pj.provider_id).maybeSingle();
 if(provider?.code!=="eroq")return {ignored:true,reason:"not_eroq"};
 const {data:job,error:jobError}=await admin.from("generation_jobs").select("id,user_id,model_id,status,parameters").eq("id",pj.generation_job_id).maybeSingle();
 if(jobError)throw jobError;
 if(!job)return {ignored:true,reason:"winner_job_not_found"};
 if(["succeeded","refunded"].includes(job.status))return {duplicate:true,status:job.status};
 const {data:model,error:modelError}=await admin.from("ai_models").select("modality").eq("id",job.model_id).maybeSingle();
 if(modelError)throw modelError;
 const modality=String(model?.modality||pj.request_metadata?.modality||"video");
 const failed=eventType.endsWith(".failed")||String(event?.data?.status||"").toLowerCase()==="failed";
 if(failed){
  const message=String(event?.data?.error?.message||event?.data?.error_message||event?.data?.failure_reason||"La génération Eroq a échoué.");
  const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:false,p_error_code:"EROQ_GENERATION_FAILED",p_error_message:message.slice(0,450)});
  if(settleError)throw settleError;
  await admin.from("provider_jobs").update({status:"failed",response_metadata:event,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  return {ok:true,status:"refunded"};
 }
 const endpoint=modality==="music"?"music":modality==="image"?"images":"videos";
 const statusResponse=await fetch("https://eroq.ai/v1/"+endpoint+"/generations/"+encodeURIComponent(externalId),{headers:{"Authorization":"Bearer "+apiKey}});
 const statusData=await statusResponse.json().catch(()=>({}));
 if(!statusResponse.ok)throw new Error("EROQ_STATUS_FETCH_FAILED_"+statusResponse.status);
 const state=String(statusData.status||event?.data?.status||"").toLowerCase();
 if(state==="failed"){
  const message=String(statusData.error?.message||statusData.error||"La génération Eroq a échoué.");
  const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:false,p_error_code:"EROQ_GENERATION_FAILED",p_error_message:message.slice(0,450)});
  if(settleError)throw settleError;
  await admin.from("provider_jobs").update({status:"failed",response_metadata:statusData,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  return {ok:true,status:"refunded"};
 }
 const mediaUrl=findUrl(event?.data)||findUrl(statusData);
 const safeUrl=mediaUrl?safeMediaUrl(mediaUrl):null;
 if(!safeUrl)throw new Error("EROQ_COMPLETED_WITHOUT_MEDIA_URL");
 const download=await fetch(safeUrl.toString());
 if(!download.ok)throw new Error("EROQ_MEDIA_DOWNLOAD_FAILED_"+download.status);
 const bytes=new Uint8Array(await download.arrayBuffer());
 if(!bytes.byteLength||bytes.byteLength>500*1024*1024)throw new Error("EROQ_MEDIA_SIZE_INVALID");
 const contentType=download.headers.get("content-type")||String(event?.data?.content_type||statusData?.data?.[0]?.content_type|| (modality==="video"?"video/mp4":modality==="image"?"image/png":"audio/mpeg"));
 const ext=contentType.includes("video")?"mp4":contentType.includes("webp")?"webp":contentType.includes("image")?(contentType.includes("jpeg")?"jpg":"png"):contentType.includes("wav")?"wav":"mp3";
 const assetType=modality==="video"?"video":modality==="image"?"image":"audio";
 const objectPath=job.user_id+"/"+job.id+"/result."+ext;
 const {error:uploadError}=await admin.storage.from("winner-creations").upload(objectPath,bytes,{contentType,upsert:true});
 if(uploadError)throw uploadError;
 const {error:assetError}=await admin.from("generation_assets").upsert({generation_job_id:job.id,user_id:job.user_id,asset_type:assetType,bucket_id:"winner-creations",object_path:objectPath,mime_type:contentType,size_bytes:bytes.byteLength,duration_seconds:Number(job.parameters?.duration_seconds||pj.request_metadata?.duration||0)||null},{onConflict:"generation_job_id,asset_type"});
 if(assetError)throw assetError;
 await admin.from("provider_jobs").update({status:"succeeded",response_metadata:{webhook:event,provider_result:statusData},last_polled_at:new Date().toISOString()}).eq("id",pj.id);
 const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:true});
 if(settleError)throw settleError;
 return {ok:true,status:"succeeded",asset_type:assetType};
}
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const secret=Deno.env.get("EROQ_WEBHOOK_SECRET")||"";
 const apiKey=Deno.env.get("EROQ_API_KEY")||"";
 if(!secret)return reply({error:"WEBHOOK_SECRET_NOT_CONFIGURED"},503);
 if(!apiKey)return reply({error:"EROQ_API_KEY_NOT_CONFIGURED"},503);
 const raw=await req.text();
 const signature=req.headers.get("eroq-signature")||"";
 if(!await verifySignature(raw,signature,secret))return reply({error:"INVALID_WEBHOOK_SIGNATURE"},401);
 let event:any;try{event=JSON.parse(raw);}catch{return reply({error:"INVALID_JSON"},400);}
 const supported=["video.generation.succeeded","video.generation.failed","music.generation.succeeded","music.generation.failed","image.generation.succeeded","image.generation.failed"];
 if(!supported.includes(String(event?.type||"")))return reply({ok:true,ignored:true});
 const supabaseUrl=Deno.env.get("SUPABASE_URL")||"";
 const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!supabaseUrl||!serviceKey)return reply({error:"SUPABASE_CONFIGURATION_MISSING"},503);
 const admin=createClient(supabaseUrl,serviceKey,{auth:{persistSession:false}});
 const task=processEvent(event,admin,apiKey).catch(error=>console.error("Eroq webhook processing failed",error));
 const runtime=(globalThis as any).EdgeRuntime;
 if(runtime?.waitUntil){runtime.waitUntil(task);return reply({ok:true,received:true},200);}
 try{const result=await task;return reply({ok:true,received:true,result},200);}catch{return reply({error:"WEBHOOK_PROCESSING_FAILED"},500);}
});
