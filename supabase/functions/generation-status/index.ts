import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
function findMediaUrl(value:any,depth=0):string|null{
 if(depth>8||value==null)return null;
 if(typeof value==="string")return value.startsWith("https://")?value:null;
 if(Array.isArray(value)){for(const item of value){const found=findMediaUrl(item,depth+1);if(found)return found;}return null;}
 if(typeof value!=="object")return null;
 const priority=["video_url","image_url","audio_url","output_url","result_url","file_url","download_url","video","image","audio","images","videos","files","artifacts","media","output","result","data"];
 for(const key of priority){if(value[key]!==undefined){const found=findMediaUrl(value[key],depth+1);if(found)return found;}}
 if(typeof value.url==="string"&&value.url.startsWith("https://"))return value.url;
 for(const [key,v] of Object.entries(value)){if(!priority.includes(key)&&key!=="url"){const found=findMediaUrl(v,depth+1);if(found)return found;}}
 return null;
}
function safeHttps(raw:string){try{const u=new URL(raw);if(u.protocol!=="https:"||["localhost","127.0.0.1","0.0.0.0","169.254.169.254"].includes(u.hostname))return null;return u;}catch{return null;}}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const auth=req.headers.get("Authorization")||"";
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();
 if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null),jobId=String(body?.job_id||"");
 if(!jobId)return reply({error:"JOB_ID_REQUIRED"},400);
 const admin=createClient(url,service);
 const {data:job}=await admin.from("generation_jobs").select("id,user_id,model_id,status,parameters,error_code,error_message,started_at,created_at,updated_at").eq("id",jobId).eq("user_id",user.id).maybeSingle();
 if(!job)return reply({error:"JOB_NOT_FOUND"},404);
 const {data:existingAssets}=await admin.from("generation_assets").select("id,asset_type,bucket_id,object_path,mime_type,created_at").eq("generation_job_id",jobId);
 if(existingAssets?.length){
  let stored=false;
  for(const asset of existingAssets){
   const {data:file,error:fileError}=await admin.storage.from(asset.bucket_id||"winner-creations").download(asset.object_path);
   if(!fileError&&file){stored=true;break;}
  }
  if(stored){
   const {data:settled,error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:true});
   if(settleError)return reply({error:"CREDIT_SETTLEMENT_FAILED",message:settleError.message},500);
   return reply({ok:true,status:"succeeded",assets:existingAssets,settlement:settled});
  }
 }
 if(["succeeded","refunded"].includes(job.status)){
  const {data:assets}=await admin.from("generation_assets").select("id,asset_type,bucket_id,object_path,mime_type,created_at").eq("generation_job_id",jobId);
  return reply({ok:true,status:job.status,error_code:job.error_code,error_message:job.error_message,assets:assets||[]});
 }
 const {data:segments}=await admin.from("generation_segments").select("id,segment_index,status,error_code").eq("generation_job_id",jobId).order("segment_index");
 if(segments&&segments.length){
  const completed=segments.filter((s:any)=>s.status==="succeeded").length;
  const failed=segments.filter((s:any)=>s.status==="failed").length;
  return reply({ok:true,status:job.status,error_code:job.error_code,error_message:job.error_message,segments_total:segments.length,segments_completed:completed,segments_failed:failed});
 }
 const {data:musicModel}=await admin.from("ai_models").select("provider_id").eq("id",job.model_id).maybeSingle();
 if(musicModel?.provider_id){
  const {data:musicProvider}=await admin.from("ai_providers").select("code").eq("id",musicModel.provider_id).maybeSingle();
  if(musicProvider?.code==="elevenlabs"){
   const started=Date.parse(job.started_at||job.created_at||job.updated_at||"");
   if(["reserved","processing"].includes(job.status)&&Number.isFinite(started)&&Date.now()-started>10*60*1000){
    const {data:settled,error:settleError}=await admin.rpc("settle_generation_credits",{
     p_job_id:jobId,p_success:false,p_error_code:"ELEVENLABS_TIMEOUT",
     p_error_message:"La génération musicale n’a pas abouti dans le délai prévu. Les crédits réservés ont été libérés."
    });
    if(settleError)return reply({error:"CREDIT_RELEASE_FAILED",message:settleError.message},500);
    return reply({ok:true,status:"refunded",error_code:"ELEVENLABS_TIMEOUT",
     message:"La génération a dépassé le délai prévu. Les crédits ont été libérés.",settlement:settled});
   }
   return reply({ok:true,status:job.status==="reserved"?"processing":job.status,
    error_code:job.error_code,error_message:job.error_message,assets:[]},202);
  }
 }
 const jobAgeMs=Date.now()-Date.parse(job.started_at||job.created_at||job.updated_at||"");
 if(["reserved","processing"].includes(job.status)&&Number.isFinite(jobAgeMs)&&jobAgeMs>45*60*1000){
  const {data:settled,error:settleError}=await admin.rpc("settle_generation_credits",{
   p_job_id:jobId,p_success:false,p_error_code:"GENERATION_STALE_TIMEOUT",
   p_error_message:"La génération n’a pas abouti dans le délai maximal. Les crédits réservés ont été libérés."
  });
  if(settleError)return reply({error:"CREDIT_RELEASE_FAILED",message:settleError.message},500);
  return reply({ok:true,status:"refunded",error_code:"GENERATION_STALE_TIMEOUT",
   message:"La génération a dépassé le délai maximal. Les crédits réservés ont été libérés.",settlement:settled});
 }
 const {data:pj}=await admin.from("provider_jobs").select("id,external_job_id,provider_id,status,request_metadata").eq("generation_job_id",jobId).maybeSingle();
 if(!pj?.external_job_id)return reply({error:"PROVIDER_JOB_NOT_FOUND"},404);
 const {data:model}=await admin.from("ai_models").select("modality,provider_id").eq("id",job.model_id).single();
 const {data:provider}=await admin.from("ai_providers").select("code").eq("id",pj.provider_id).single();
 if(!["higgsfield","fal","eroq","alexya"].includes(provider?.code||""))return reply({error:"PROVIDER_ADAPTER_NOT_READY"},501);
 const apiKey=provider.code==="higgsfield"?Deno.env.get("HIGGSFIELD_API_KEY"):provider.code==="eroq"?Deno.env.get("EROQ_API_KEY"):provider.code==="alexya"?(Deno.env.get("ALEXYA_API_KEY")||Deno.env.get("ALIXYA_API_KEY")):Deno.env.get("FAL_KEY");if(!apiKey)return reply({error:provider.code.toUpperCase()+"_API_KEY_MISSING"},503);
 let result:any={},state="processing";
 if(provider.code==="higgsfield"){
  const poll=await fetch("https://api.higgsfield.ai/requests/"+encodeURIComponent(pj.external_job_id)+"/status",{headers:{"Authorization":"Key "+apiKey}});
  result=await poll.json().catch(()=>({}));
  if(!poll.ok)return reply({error:"PROVIDER_STATUS_FAILED",provider_status:poll.status},502);
  state=String(result.status||result.state||"processing").toLowerCase();
 }else if(provider.code==="alexya"){
   const statusUrl=String(pj.request_metadata?.status_url||("https://alexya.ai/api/v1/generations/"+encodeURIComponent(pj.external_job_id)));
   const poll=await fetch(statusUrl,{headers:{"Authorization":"Bearer "+apiKey}});
   result=await poll.json().catch(()=>({}));
   if(!poll.ok)return reply({error:"PROVIDER_STATUS_FAILED",provider_status:poll.status,details:result},502);
   state=String(result.status||"processing").toLowerCase();
 }else if(provider.code==="eroq"){
  const statusUrl=String(pj.request_metadata?.status_url||("https://eroq.ai/v1/"+(model?.modality==="image"?"images/generations/":model?.modality==="music"?"music/generations/":"videos/generations/")+encodeURIComponent(pj.external_job_id)));
  const poll=await fetch(statusUrl,{headers:{"Authorization":"Bearer "+apiKey}});
  result=await poll.json().catch(()=>({}));
  if(!poll.ok)return reply({error:"PROVIDER_STATUS_FAILED",provider_status:poll.status,details:result},502);
  state=String(result.status||result.state||result.data?.status||"processing").toLowerCase();
}else{
  const statusUrl=String(pj.request_metadata?.status_url||"");
  const responseUrl=String(pj.request_metadata?.response_url||"");
  if(!statusUrl||!responseUrl)return reply({error:"FAL_QUEUE_URLS_MISSING"},502);
  const statusResponse=await fetch(statusUrl,{headers:{"Authorization":"Key "+apiKey}});
  const statusData=await statusResponse.json().catch(()=>({}));
  if(!statusResponse.ok)return reply({error:"PROVIDER_STATUS_FAILED",provider_status:statusResponse.status},502);
  state=String(statusData.status||"in_progress").toLowerCase();
  result=statusData;
  if(statusData.error||statusData.error_type)state="failed";
  if(state==="completed"){
   const outputResponse=await fetch(responseUrl,{headers:{"Authorization":"Key "+apiKey}});
   result=await outputResponse.json().catch(()=>({}));
   if(!outputResponse.ok)return reply({error:"PROVIDER_RESULT_FAILED",provider_status:outputResponse.status},502);
  }
 }
 if(["failed","error","cancelled","canceled","nsfw"].includes(state)){
  await admin.from("provider_jobs").update({status:"failed",response_metadata:result,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  const {data:settled}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_GENERATION_FAILED",p_error_message:String(result.error||result.message||"La génération a échoué.")});
  return reply({ok:true,status:"refunded",settlement:settled});
 }
 if(!["completed","complete","succeeded","success","finished"].includes(state)){
  await admin.from("provider_jobs").update({status:"processing",response_metadata:result,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  return reply({ok:true,status:"processing",provider_status:state});
 }
 const mediaUrl=findMediaUrl(result.output||result.result||result.data||result);
 const safeUrl=mediaUrl?safeHttps(mediaUrl):null;
 if(!safeUrl){
  await admin.from("provider_jobs").update({status:"completed_upload_pending",response_metadata:result,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  await admin.from("generation_jobs").update({error_code:"RESULT_URL_NOT_FOUND",error_message:"Le fournisseur a terminé, mais le lien du média est introuvable. Nouvelle vérification possible."}).eq("id",jobId);
  return reply({ok:true,status:"completed_provider_upload_pending",message:"Le fournisseur a terminé, mais le média n’a pas encore pu être récupéré. Réessayez dans quelques instants."},202);
 }
 const download=await fetch(safeUrl.toString());
 if(!download.ok){
  await admin.from("provider_jobs").update({status:"completed_upload_pending",response_metadata:result,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  return reply({error:"OUTPUT_DOWNLOAD_FAILED",retryable:true},502);
 }
 const contentType=download.headers.get("content-type")|| (model?.modality==="video"?"video/mp4":model?.modality==="image"?"image/png":"audio/mpeg");
 const bytes=new Uint8Array(await download.arrayBuffer());
 if(bytes.byteLength>500*1024*1024)return reply({error:"OUTPUT_TOO_LARGE"},413);
 const ext=contentType.includes("video")?"mp4":contentType.includes("image")?(contentType.includes("webp")?"webp":contentType.includes("jpeg")?"jpg":"png"):(contentType.includes("wav")?"wav":"mp3");
 const assetType=model?.modality==="video"?"video":model?.modality==="image"?"image":"audio";
 const path=user.id+"/"+jobId+"/result."+ext;
 const {error:uploadError}=await admin.storage.from("winner-creations").upload(path,bytes,{contentType,upsert:true});
 if(uploadError)return reply({error:"STORAGE_UPLOAD_FAILED",message:uploadError.message},500);
 const {error:assetError}=await admin.from("generation_assets").upsert({
  generation_job_id:jobId,user_id:user.id,asset_type:assetType,bucket_id:"winner-creations",object_path:path,
  mime_type:contentType,size_bytes:bytes.byteLength,duration_seconds:Number(job.parameters?.duration_seconds||0)||null
 },{onConflict:"generation_job_id,asset_type"});
 if(assetError)return reply({error:"ASSET_RECORD_FAILED",message:assetError.message},500);
 await admin.from("provider_jobs").update({status:"succeeded",response_metadata:result,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
 const {data:settled,error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:true});
 if(settleError)return reply({error:"CREDIT_SETTLEMENT_FAILED",message:settleError.message},500);
 const {data:assets}=await admin.from("generation_assets").select("id,asset_type,bucket_id,object_path,mime_type,created_at").eq("generation_job_id",jobId);
 return reply({ok:true,status:"succeeded",assets:assets||[],settlement:settled});
});