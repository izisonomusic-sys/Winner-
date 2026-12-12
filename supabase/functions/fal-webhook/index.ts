import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"content-type,x-fal-webhook-request-id,x-fal-webhook-user-id,x-fal-webhook-timestamp,x-fal-webhook-signature","Access-Control-Allow-Methods":"POST,OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
let jwksCache:any[]=[];let jwksFetchedAt=0;
const hex=(b:Uint8Array)=>Array.from(b).map(x=>x.toString(16).padStart(2,"0")).join("");
function fromB64Url(s:string){const n=s.replace(/-/g,"+").replace(/_/g,"/");const r=atob(n+"=".repeat((4-n.length%4)%4));return Uint8Array.from(r,c=>c.charCodeAt(0));}
async function getJwks(){if(!jwksCache.length||Date.now()-jwksFetchedAt>86400000){const r=await fetch("https://rest.fal.ai/.well-known/jwks.json");if(!r.ok)throw new Error("FAL_JWKS_FETCH_FAILED");const j=await r.json();jwksCache=Array.isArray(j.keys)?j.keys:[];jwksFetchedAt=Date.now();}return jwksCache;}
async function verify(req:Request,raw:Uint8Array){
 const rid=req.headers.get("x-fal-webhook-request-id")||"",uid=req.headers.get("x-fal-webhook-user-id")||"",ts=req.headers.get("x-fal-webhook-timestamp")||"",sig=req.headers.get("x-fal-webhook-signature")||"";
 if(!rid||!uid||!ts||!sig)return false;const t=Number(ts);if(!Number.isFinite(t)||Math.abs(Date.now()/1000-t)>300)return false;
 const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",raw)));
 const msg=new TextEncoder().encode([rid,uid,ts,digest].join("\n"));
 let signature:Uint8Array;try{if(!/^[0-9a-f]+$/i.test(sig)||sig.length%2)return false;signature=Uint8Array.from(sig.match(/.{2}/g)||[],x=>parseInt(x,16));}catch{return false;}
 for(const jwk of await getJwks()){try{if(!jwk?.x)continue;const key=await crypto.subtle.importKey("raw",fromB64Url(jwk.x),{name:"Ed25519"},false,["verify"]);if(await crypto.subtle.verify({name:"Ed25519"},key,signature,msg))return true;}catch{}}
 return false;
}
function findUrl(v:any,d=0):string|null{if(d>9||v==null)return null;if(typeof v==="string")return /^https:\/\//i.test(v)?v:null;if(Array.isArray(v)){for(const x of v){const u=findUrl(x,d+1);if(u)return u;}return null;}if(typeof v!=="object")return null;const keys=["video_url","image_url","audio_url","output_url","result_url","file_url","download_url","url","images","videos","audio","video","image","files","artifacts","media","output","result","data"];for(const k of keys){if(v[k]!==undefined){const u=findUrl(v[k],d+1);if(u)return u;}}for(const [k,x] of Object.entries(v)){if(!keys.includes(k)){const u=findUrl(x,d+1);if(u)return u;}}return null;}
function safeUrl(raw:string){try{const u=new URL(raw);if(u.protocol!=="https:"||["localhost","127.0.0.1","0.0.0.0","169.254.169.254"].includes(u.hostname))return null;return u;}catch{return null;}}
async function processEvent(event:any,admin:any,apiKey:string){
 const rid=String(event?.request_id||event?.gateway_request_id||"");if(!rid)throw new Error("FAL_WEBHOOK_REQUEST_ID_MISSING");
 const {data:pj,error:pe}=await admin.from("provider_jobs").select("id,generation_job_id,provider_id,external_job_id,status,request_metadata").eq("external_job_id",rid).maybeSingle();
 if(pe)throw pe;if(!pj)throw new Error("FAL_PROVIDER_JOB_NOT_FOUND_RETRY");
 const {data:provider}=await admin.from("ai_providers").select("code").eq("id",pj.provider_id).maybeSingle();if(provider?.code!=="fal")return {ignored:true,reason:"not_fal"};
 const {data:job,error:je}=await admin.from("generation_jobs").select("id,user_id,model_id,status,parameters").eq("id",pj.generation_job_id).maybeSingle();
 if(je)throw je;if(!job)throw new Error("WINNER_GENERATION_NOT_FOUND_RETRY");
 if(["succeeded","refunded","failed"].includes(job.status))return {duplicate:true,status:job.status};
 const failed=String(event?.status||"").toUpperCase()==="ERROR"||Boolean(event?.error);
 if(failed){const message=String(event?.error||event?.payload?.detail?.[0]?.msg||"La génération fal.ai a échoué.");const {error}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:false,p_error_code:"FAL_GENERATION_FAILED",p_error_message:message.slice(0,450)});if(error)throw error;await admin.from("provider_jobs").update({status:"failed",response_metadata:event,last_polled_at:new Date().toISOString()}).eq("id",pj.id);return {ok:true,status:"refunded"};}
 const {data:model,error:me}=await admin.from("ai_models").select("modality").eq("id",job.model_id).maybeSingle();if(me)throw me;
 let result=event?.payload||{};
 if(!findUrl(result)&&pj.request_metadata?.response_url){const r=await fetch(String(pj.request_metadata.response_url),{headers:{Authorization:"Key "+apiKey}});result=await r.json().catch(()=>({}));if(!r.ok)throw new Error("FAL_RESULT_FETCH_FAILED_"+r.status);}
 const rawUrl=findUrl(result),media=rawUrl?safeUrl(rawUrl):null;if(!media)throw new Error("FAL_COMPLETED_WITHOUT_MEDIA_URL");
 const download=await fetch(media.toString());if(!download.ok)throw new Error("FAL_MEDIA_DOWNLOAD_FAILED_"+download.status);
 const bytes=new Uint8Array(await download.arrayBuffer());if(!bytes.byteLength||bytes.byteLength>500*1024*1024)throw new Error("FAL_MEDIA_SIZE_INVALID");
 const contentType=download.headers.get("content-type")||String(result?.content_type||"")||(model?.modality==="video"?"video/mp4":model?.modality==="image"?"image/png":"audio/mpeg");
 const ext=contentType.includes("video")?"mp4":contentType.includes("webp")?"webp":contentType.includes("image")?(contentType.includes("jpeg")?"jpg":"png"):contentType.includes("wav")?"wav":"mp3";
 const assetType=model?.modality==="video"?"video":model?.modality==="image"?"image":"audio",path=job.user_id+"/"+job.id+"/result."+ext;
 const {error:ue}=await admin.storage.from("winner-creations").upload(path,bytes,{contentType,upsert:true});if(ue)throw ue;
 const {error:ae}=await admin.from("generation_assets").upsert({generation_job_id:job.id,user_id:job.user_id,asset_type:assetType,bucket_id:"winner-creations",object_path:path,mime_type:contentType,size_bytes:bytes.byteLength,duration_seconds:Number(job.parameters?.duration_seconds||0)||null},{onConflict:"generation_job_id,asset_type"});if(ae)throw ae;
 await admin.from("provider_jobs").update({status:"succeeded",response_metadata:event,last_polled_at:new Date().toISOString()}).eq("id",pj.id);
 const {error:se}=await admin.rpc("settle_generation_credits",{p_job_id:job.id,p_success:true});if(se)throw se;
 return {ok:true,status:"succeeded",asset_type:assetType};
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const raw=new Uint8Array(await req.arrayBuffer());let valid=false;try{valid=await verify(req,raw);}catch(e){console.error("Fal webhook signature verification unavailable",e);}
 if(!valid)return reply({error:"INVALID_FAL_WEBHOOK_SIGNATURE"},401);
 let event:any;try{event=JSON.parse(new TextDecoder().decode(raw));}catch{return reply({error:"INVALID_JSON"},400);}
 const url=Deno.env.get("SUPABASE_URL")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",apiKey=Deno.env.get("FAL_KEY")||"";
 if(!url||!service||!apiKey)return reply({error:"FAL_WEBHOOK_CONFIGURATION_MISSING"},503);
 const admin=createClient(url,service,{auth:{persistSession:false}});
 try{return reply({ok:true,received:true,result:await processEvent(event,admin,apiKey)},200);}catch(e){console.error("Fal webhook processing failed",e);return reply({error:"FAL_WEBHOOK_PROCESSING_FAILED",message:e instanceof Error?e.message:"Unknown error"},503);}
});