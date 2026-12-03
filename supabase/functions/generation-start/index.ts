import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const auth=req.headers.get("Authorization")||"";
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();
 if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null);if(!body)return reply({error:"INVALID_JSON"},400);
 const modelId=String(body.model_id||""),prompt=String(body.prompt||"").trim(),idem=String(body.idempotency_key||"");
 if(!modelId||prompt.length<3||idem.length<12)return reply({error:"INVALID_GENERATION_REQUEST"},400);
 const admin=createClient(url,service);
 const {data:model,error:modelError}=await admin.from("ai_models").select("id,code,name,modality,status,api_provider_model,capabilities,provider_id,ai_providers(id,code,name,status)").eq("id",modelId).maybeSingle();
 if(modelError||!model)return reply({error:"MODEL_NOT_FOUND"},404);
 const provider=(model as any).ai_providers;
 if(model.status!=="active"||provider?.status!=="active")return reply({error:"MODEL_NOT_READY"},409);
 if(!["higgsfield","fal"].includes(provider.code))return reply({error:"PROVIDER_ADAPTER_NOT_READY",provider:provider.name},501);
 const apiKey=provider.code==="higgsfield"?Deno.env.get("HIGGSFIELD_API_KEY"):Deno.env.get("FAL_KEY");
 if(!apiKey)return reply({error:provider.code.toUpperCase()+"_API_KEY_MISSING"},503);
 const path=String(model.api_provider_model||"");
 if(!path||path.startsWith("/")||path.includes(".."))return reply({error:"MODEL_API_PATH_NOT_CONFIGURED",model:model.name},409);
 const duration=Number(body.duration_seconds||1),resolution=String(body.resolution||"any");
 const parameters=body.parameters&&typeof body.parameters==="object"?body.parameters:{};
 const maxClip=Number(model.capabilities?.max_duration_seconds||30);
 const requiresSegmentation=model.modality==="video"&&duration>maxClip;
 if(model.capabilities?.requires_video_reference&&!parameters.video_url)return reply({error:"VIDEO_REFERENCE_REQUIRED",message:"Ce modèle nécessite une vidéo de référence."},400);
 const {data:reservation,error:reserveError}=await userClient.rpc("reserve_generation_credits",{
  p_model_id:modelId,p_duration_seconds:duration,p_resolution:resolution,p_prompt:prompt,
  p_parameters:{...parameters,aspect_ratio:String(body.aspect_ratio||"9:16")},
  p_idempotency_key:idem
 });
 if(reserveError)return reply({error:"RESERVATION_REJECTED",message:reserveError.message},400);
 if(!reservation?.ok)return reply(reservation,402);
 if(reservation.duplicate)return reply(reservation);
 const jobId=String(reservation.job_id);
 if(requiresSegmentation){
  const {data:segmentsCount,error:segmentError}=await admin.rpc("plan_video_segments",{p_job_id:jobId,p_max_clip_seconds:maxClip});
  if(segmentError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"SEGMENT_PLANNING_FAILED",p_error_message:segmentError.message});
   return reply({error:"SEGMENT_PLANNING_FAILED",message:segmentError.message},500);
  }
  return reply({ok:true,job_id:jobId,status:"processing",segments_count:segmentsCount,credits:reservation.credits,balance:reservation.balance,
   message:"Projet vidéo découpé en "+segmentsCount+" séquences. Le worker va les générer puis assembler le fichier final."});
 }
 const providerUrl=provider.code==="higgsfield"?"https://api.higgsfield.ai/"+path:"https://queue.fal.run/"+path;
 const providerBody=provider.code==="higgsfield"
  ?{prompt,duration,resolution,aspect_ratio:String(body.aspect_ratio||"9:16"),...parameters}
  :model.modality==="music"
    ?(path.includes("ace-step")
      ?{tags:String(parameters.tags||prompt),lyrics:String(parameters.lyrics||""),duration,...parameters}
      :path.includes("minimax-music/v2.6")
        ?{prompt,lyrics:String(parameters.lyrics||""),lyrics_optimizer:true,is_instrumental:false,...parameters}
        :path.includes("minimax-music")
          ?{prompt,lyrics_prompt:String(parameters.lyrics_prompt||parameters.lyrics||""),...parameters}
          :{prompt,duration,...parameters})
    :model.modality==="video"
      ?{prompt,duration,resolution,aspect_ratio:String(body.aspect_ratio||"9:16"),...parameters}
      :{prompt,...parameters};
 const apiResponse=await fetch(providerUrl,{
  method:"POST",headers:{"Authorization":"Key "+apiKey,"Content-Type":"application/json"},
  body:JSON.stringify(providerBody)
 });
 const providerData=await apiResponse.json().catch(()=>({}));
 if(!apiResponse.ok){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_SUBMIT_FAILED",p_error_message:String(providerData?.message||apiResponse.statusText).slice(0,400)});
  await admin.from("generation_jobs").update({error_code:"PROVIDER_SUBMIT_FAILED",error_message:"Le fournisseur n’a pas accepté la demande."}).eq("id",jobId);
  return reply({error:"PROVIDER_SUBMIT_FAILED",message:providerData?.message||"Provider rejected request."},502);
 }
 const requestId=String(providerData.request_id||providerData.id||providerData.job_id||providerData.request?.id||"");
 if(!requestId){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_REQUEST_ID_MISSING",p_error_message:"Réponse du fournisseur sans identifiant de tâche."});
  return reply({error:"PROVIDER_REQUEST_ID_MISSING"},502);
 }
 const {error:providerJobError}=await admin.from("provider_jobs").insert({
  generation_job_id:jobId,provider_id:model.provider_id,external_job_id:requestId,status:"submitted",
  request_metadata:{model_path:path,modality:model.modality,duration,resolution,status_url:providerData.status_url||null,response_url:providerData.response_url||null},
  response_metadata:providerData
 });
 if(providerJobError){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_JOB_SAVE_FAILED",p_error_message:"Impossible d’enregistrer la tâche fournisseur."});
  return reply({error:"PROVIDER_JOB_SAVE_FAILED"},500);
 }
 await admin.from("generation_jobs").update({status:"processing"}).eq("id",jobId);
 return reply({ok:true,job_id:jobId,status:"processing",credits:reservation.credits,balance:reservation.balance,provider_request_id:requestId});
});