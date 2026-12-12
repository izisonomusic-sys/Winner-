import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
const encoder=new TextEncoder();
const hex=(b:Uint8Array)=>Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");
async function expectedToken(secret:string){const key=await crypto.subtle.importKey("raw",encoder.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,encoder.encode("winner:higgsfield:webhook:v1"))));}
function safeUrl(raw:string){try{const u=new URL(raw);if(u.protocol!=="https:"||["localhost","127.0.0.1","0.0.0.0","169.254.169.254"].includes(u.hostname))return null;return u;}catch{return null;}}
function findUrl(v:any,d=0):string|null{if(d>9||v==null)return null;if(typeof v==="string")return /^https:\/\//i.test(v)?v:null;if(Array.isArray(v)){for(const x of v){const u=findUrl(x,d+1);if(u)return u;}return null;}if(typeof v!=="object")return null;const keys=["video_url","image_url","audio_url","output_url","result_url","file_url","download_url","url","images","videos","audio","video","image","files","artifacts","media","output","result","data"];for(const k of keys){if(v[k]!==undefined){const u=findUrl(v[k],d+1);if(u)return u;}}for(const [k,x] of Object.entries(v)){if(!keys.includes(k)){const u=findUrl(x,d+1);if(u)return u;}}return null;}
async function processEvent(event:any,admin:any,apiKey:string){
 const rid=String(event?.request_id||event?.id||"");if(!rid)throw new Error("HIGGSFIELD_REQUEST_ID_MISSING");
 const {data:pj,error:pe}=await admin.from("provider_jobs").select("id,generation_job_id,provider_id,external_job_id,status").eq("external_job_id",rid).maybeSingle();if(pe)throw pe;if(!pj)throw new Error("HIGGSFIELD_PROVIDER_JOB_NOT_FOUND_RETRY");
 const {data:provider}=await admin.from("ai_providers").select("code").eq("id",pj.provider_id).maybeSingle();if(provider?.code!=="higgsfield")return {ignored:true,reason:"not_higgsfield"};
 const {data:job,error:je}=await admin.from("generation_jobs").select("id,user_id,model_id,status,parameters").eq("id",pj.generation_job_id).maybeSingle();if(je)throw je;if(!job)throw new Error("WINNER_GENERATION_NOT_FOUND_RETRY");
 if(["succeeded","refunded","failed"].includes(job.status))return {duplicate:true,status:job.status};
 // Confirm the callback against Higgsfield's authenticated status API before trusting its outcome.
 const check=await fetch("https://api.higgsfield.ai/requests/"+encodeURIComponent(rid)+"/status",{headers:{Authorization:"Key "+apiKey}});
 const statusData=await check.json().catch(()=>({}));if(!check.ok)throw new Error("HIGGSFIELD_STATUS_FETCH_FAILED_"+check.status);
 const state=String(statusData.status||event?.status||"").toLowerCase();
 if(["failed","error","nsfw","canceled","cancelled"].includes(state)){
  const message=String(statusData.error||event?.error||"La génération Higgsfield a échoué.");
  const {error}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:false,p_error_code:"HIGGSFIELD_GENERATION_FAILED",p_error_message:message.slice(0,450)});if(error)throw error;
  await admin.from("provider_jobs").update({status:"failed",response_metadata:{webhook:event,provider_result:statusData},last_polled_at:new Date().toISOString()}).eq("id",pj.id);
  return {ok:true,status:"refunded"};
 }
 if(!["completed","complete","succeeded","success","finished"].includes(state))throw new Error("HIGGSFIELD_NOT_TERMINAL_RETRY");
 const {data:model,error:me}=await admin.from("ai_models").select("modality").eq("id",job.model_id).maybeSingle();if(me)throw me;
 const rawUrl=findUrl(statusData)||findUrl(event?.payload),media=rawUrl?safeUrl(rawUrl):null;if(!media)throw new Error("HIGGSFIELD_COMPLETED_WITHOUT_MEDIA_URL");
 const download=await fetch(media.toString());if(!download.ok)throw new Error("HIGGSFIELD_MEDIA_DOWNLOAD_FAILED_"+download.status);
 const bytes=new Uint8Array(await download.arrayBuffer());if(!bytes.byteLength||bytes.byteLength>500*1024*1024)throw new Error("HIGGSFIELD_MEDIA_SIZE_INVALID");
 const contentType=download.headers.get("content-type")||String(statusData?.content_type||"")||(model?.modality==="video"?"video/mp4":"image/png");
 const ext=contentType.includes("video")?"mp4":contentType.includes("webp")?"webp":contentType.includes("jpeg")?"jpg":"png";
 const assetType=model?.modality==="video"?"video":"image",path=job.user_id+"/"+job.id+"/result."+ext;
 const {error:ue}=await admin.storage.from("winner-creations").upload(path,bytes,{contentType,upsert:true});if(ue)throw ue;
 const {error:ae}=await admin.from("generation_assets").upsert({generation_job_id:job.id,user_id:job.user_id,asset_type:assetType,bucket_id:"winner-creations",object_path:path,mime_type:contentType,size_bytes:bytes.byteLength,duration_seconds:Number(job.parameters?.duration_seconds||0)||null},{onConflict:"generation_job_id,asset_type"});if(ae)throw ae;
 await admin.from("provider_jobs").update({status:"succeeded",response_metadata:{webhook:event,provider_result:statusData},last_polled_at:new Date().toISOString()}).eq("id",pj.id);
 const {error:se}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:true});if(se)throw se;
 return {ok:true,status:"succeeded",asset_type:assetType};
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",apiKey=Deno.env.get("HIGGSFIELD_API_KEY")||"";
 if(!service||!apiKey)return reply({error:"HIGGSFIELD_WEBHOOK_CONFIGURATION_MISSING"},503);
 const supplied=new URL(req.url).searchParams.get("token")||"",expected=await expectedToken(service);
 if(supplied.length!==expected.length)return reply({error:"INVALID_WEBHOOK_TOKEN"},401);
 let mismatch=0;for(let i=0;i<expected.length;i++)mismatch|=expected.charCodeAt(i)^supplied.charCodeAt(i);if(mismatch!==0)return reply({error:"INVALID_WEBHOOK_TOKEN"},401);
 const event=await req.json().catch(()=>null);if(!event)return reply({error:"INVALID_JSON"},400);
 const url=Deno.env.get("SUPABASE_URL")||"";if(!url)return reply({error:"SUPABASE_CONFIGURATION_MISSING"},503);
 const admin=createClient(url,service,{auth:{persistSession:false}});
 try{return reply({ok:true,received:true,result:await processEvent(event,admin,apiKey)},200);}catch(e){console.error("Higgsfield webhook processing failed",e);return reply({error:"HIGGSFIELD_WEBHOOK_PROCESSING_FAILED",message:e instanceof Error?e.message:"Unknown error"},503);}
});