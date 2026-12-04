import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version","Access-Control-Allow-Methods":"POST, OPTIONS"};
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
 if(!["higgsfield","fal","elevenlabs","deepgram","eroq"].includes(provider.code))return reply({error:"PROVIDER_ADAPTER_NOT_READY",provider:provider.name},501);
 const apiKey=provider.code==="higgsfield"?Deno.env.get("HIGGSFIELD_API_KEY"):provider.code==="elevenlabs"?Deno.env.get("ELEVENLABS_API_KEY"):provider.code==="deepgram"?Deno.env.get("DEEPGRAM_API_KEY"):provider.code==="eroq"?Deno.env.get("EROQ_API_KEY"):Deno.env.get("FAL_KEY");
 if(!apiKey)return reply({error:provider.code.toUpperCase()+"_API_KEY_MISSING"},503);
 const path=String(model.api_provider_model||"");
 if(!path||path.startsWith("/")||path.includes(".."))return reply({error:"MODEL_API_PATH_NOT_CONFIGURED",model:model.name},409);
 const duration=Number(body.duration_seconds||1),resolution=String(body.resolution||"any");
 const parameters=body.parameters&&typeof body.parameters==="object"?body.parameters:{};
 const maxClip=Number(model.capabilities?.max_duration_seconds||30);
 const requiresSegmentation=model.modality==="video"&&duration>maxClip;
 if(model.capabilities?.requires_video_reference&&!parameters.video_url)return reply({error:"VIDEO_REFERENCE_REQUIRED",message:"Ce modèle nécessite une vidéo de référence. Ajoutez une vidéo avant de lancer la création."},400);
 const {data:reservation,error:reserveError}=await userClient.rpc("reserve_generation_credits",{
  p_model_id:modelId,p_duration_seconds:duration,p_resolution:resolution,p_prompt:prompt,
  p_parameters:{...parameters,aspect_ratio:String(body.aspect_ratio||"9:16")},
  p_idempotency_key:idem
 });
 if(reserveError)return reply({error:"RESERVATION_REJECTED",message:reserveError.message},400);
 if(!reservation?.ok)return reply(reservation,402);
 if(reservation.duplicate)return reply(reservation);
 const jobId=String(reservation.job_id);
 if(provider.code==="deepgram"){
  const deepgramKey=Deno.env.get("DEEPGRAM_API_KEY");
  if(!deepgramKey){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"DEEPGRAM_API_KEY_MISSING",p_error_message:"Clé Deepgram manquante."});
   return reply({error:"DEEPGRAM_API_KEY_MISSING"},503);
  }
  if(model.modality!=="audio"||prompt.length>1000){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"DEEPGRAM_INPUT_INVALID",p_error_message:"Le modèle vocal accepte jusqu’à 1 000 caractères."});
   return reply({error:"DEEPGRAM_INPUT_INVALID",message:"Le modèle vocal accepte jusqu’à 1 000 caractères."},400);
  }
  const voice=path||"aura-2-agathe-fr";
  const voiceResponse=await fetch("https://api.deepgram.com/v1/speak?model="+encodeURIComponent(voice)+"&encoding=mp3",{
   method:"POST",headers:{"Authorization":"Token "+deepgramKey,"Content-Type":"application/json"},
   body:JSON.stringify({text:prompt})
  });
  if(!voiceResponse.ok){
   const detail=await voiceResponse.text().catch(()=>"");
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"DEEPGRAM_GENERATION_FAILED",p_error_message:detail.slice(0,450)||voiceResponse.statusText});
   return reply({error:"DEEPGRAM_GENERATION_FAILED",message:detail.slice(0,250)||"Deepgram a refusé la synthèse vocale."},502);
  }
  const audioBytes=new Uint8Array(await voiceResponse.arrayBuffer());
  if(!audioBytes.byteLength){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"DEEPGRAM_EMPTY_AUDIO",p_error_message:"Deepgram a retourné un fichier audio vide."});
   return reply({error:"DEEPGRAM_EMPTY_AUDIO"},502);
  }
  const contentType=voiceResponse.headers.get("content-type")||"audio/mpeg";
  const objectPath=user.id+"/"+jobId+"/result.mp3";
  const {error:uploadError}=await admin.storage.from("winner-creations").upload(objectPath,audioBytes,{contentType,upsert:true});
  if(uploadError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"STORAGE_UPLOAD_FAILED",p_error_message:uploadError.message});
   return reply({error:"STORAGE_UPLOAD_FAILED",message:uploadError.message},500);
  }
  const {error:assetError}=await admin.from("generation_assets").upsert({generation_job_id:jobId,user_id:user.id,asset_type:"audio",bucket_id:"winner-creations",object_path:objectPath,mime_type:contentType,size_bytes:audioBytes.byteLength},{onConflict:"generation_job_id,asset_type"});
  if(assetError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ASSET_RECORD_FAILED",p_error_message:assetError.message});
   return reply({error:"ASSET_RECORD_FAILED",message:assetError.message},500);
  }
  const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:true});
  if(settleError)return reply({error:"CREDIT_SETTLEMENT_FAILED",message:settleError.message},500);
  return reply({ok:true,job_id:jobId,status:"succeeded",credits:reservation.credits,balance:reservation.balance});
 }
 if(provider.code==="elevenlabs"){
  const musicKey=Deno.env.get("ELEVENLABS_API_KEY");
  if(!musicKey){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ELEVENLABS_API_KEY_MISSING",p_error_message:"Clé ElevenLabs manquante."});
   return reply({error:"ELEVENLABS_API_KEY_MISSING"},503);
  }
  if(model.modality!=="music"){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ELEVENLABS_MODEL_UNSUPPORTED",p_error_message:"Ce modèle ElevenLabs ne prend en charge que la musique."});
   return reply({error:"ELEVENLABS_MODEL_UNSUPPORTED"},400);
  }
  const musicResponse=await fetch("https://api.elevenlabs.io/v1/music?output_format=mp3_48000_192",{
   method:"POST",headers:{"xi-api-key":musicKey,"Content-Type":"application/json"},
   body:JSON.stringify({prompt,music_length_ms:Math.min(300000,Math.max(30000,duration*1000)),model_id:"music_v2_5"})
  });
  if(!musicResponse.ok){
   const detail=await musicResponse.text().catch(()=>"");
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ELEVENLABS_GENERATION_FAILED",p_error_message:detail.slice(0,450)||musicResponse.statusText});
   return reply({error:"ELEVENLABS_GENERATION_FAILED",message:detail.slice(0,250)||"ElevenLabs a refusé la génération."},502);
  }
  const audioBytes=new Uint8Array(await musicResponse.arrayBuffer());
  if(!audioBytes.byteLength){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ELEVENLABS_EMPTY_AUDIO",p_error_message:"ElevenLabs a retourné un fichier audio vide."});
   return reply({error:"ELEVENLABS_EMPTY_AUDIO"},502);
  }
  const contentType=musicResponse.headers.get("content-type")||"audio/mpeg";
  const objectPath=user.id+"/"+jobId+"/result.mp3";
  const {error:uploadError}=await admin.storage.from("winner-creations").upload(objectPath,audioBytes,{contentType,upsert:true});
  if(uploadError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"STORAGE_UPLOAD_FAILED",p_error_message:uploadError.message});
   return reply({error:"STORAGE_UPLOAD_FAILED",message:uploadError.message},500);
  }
  const {error:assetError}=await admin.from("generation_assets").upsert({generation_job_id:jobId,user_id:user.id,asset_type:"audio",bucket_id:"winner-creations",object_path:objectPath,mime_type:contentType,size_bytes:audioBytes.byteLength,duration_seconds:duration},{onConflict:"generation_job_id,asset_type"});
  if(assetError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ASSET_RECORD_FAILED",p_error_message:assetError.message});
   return reply({error:"ASSET_RECORD_FAILED",message:assetError.message},500);
  }
  const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:true});
  if(settleError)return reply({error:"CREDIT_SETTLEMENT_FAILED",message:settleError.message},500);
  return reply({ok:true,job_id:jobId,status:"succeeded",credits:reservation.credits,balance:reservation.balance});
 }
 if(provider.code==="eroq"&&model.modality==="audio"){
  const voiceResponse=await fetch("https://eroq.ai/v1/audio/speech",{
   method:"POST",headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},
   body:JSON.stringify({model:path,input:prompt,voice:String(parameters.voice||"aria"),speed:Number(parameters.speed||1),expressiveness:Number(parameters.expressiveness??0.5)})
  });
  if(!voiceResponse.ok){
   const detail=await voiceResponse.text().catch(()=> "");
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"EROQ_SPEECH_FAILED",p_error_message:detail.slice(0,450)||voiceResponse.statusText});
   return reply({error:"EROQ_SPEECH_FAILED",message:detail.slice(0,250)||"Eroq n’a pas accepté la synthèse vocale."},502);
  }
  const audioBytes=new Uint8Array(await voiceResponse.arrayBuffer());
  if(!audioBytes.byteLength){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"EROQ_EMPTY_AUDIO",p_error_message:"Eroq a retourné un fichier audio vide."});
   return reply({error:"EROQ_EMPTY_AUDIO"},502);
  }
  const contentType=voiceResponse.headers.get("content-type")||"audio/mpeg";
  const objectPath=user.id+"/"+jobId+"/result.mp3";
  const {error:uploadError}=await admin.storage.from("winner-creations").upload(objectPath,audioBytes,{contentType,upsert:true});
  if(uploadError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"STORAGE_UPLOAD_FAILED",p_error_message:uploadError.message});
   return reply({error:"STORAGE_UPLOAD_FAILED",message:uploadError.message},500);
  }
  const {error:assetError}=await admin.from("generation_assets").upsert({generation_job_id:jobId,user_id:user.id,asset_type:"audio",bucket_id:"winner-creations",object_path:objectPath,mime_type:contentType,size_bytes:audioBytes.byteLength},{onConflict:"generation_job_id,asset_type"});
  if(assetError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ASSET_RECORD_FAILED",p_error_message:assetError.message});
   return reply({error:"ASSET_RECORD_FAILED",message:assetError.message},500);
  }
  const {error:settleError}=await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:true});
  if(settleError)return reply({error:"CREDIT_SETTLEMENT_FAILED",message:settleError.message},500);
  return reply({ok:true,job_id:jobId,status:"succeeded",credits:reservation.credits,balance:reservation.balance});
 }
 if(requiresSegmentation){
  const {data:segmentsCount,error:segmentError}=await admin.rpc("plan_video_segments",{p_job_id:jobId,p_max_clip_seconds:maxClip});
  if(segmentError){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"SEGMENT_PLANNING_FAILED",p_error_message:segmentError.message});
   return reply({error:"SEGMENT_PLANNING_FAILED",message:segmentError.message},500);
  }
  return reply({ok:true,job_id:jobId,status:"processing",segments_count:segmentsCount,credits:reservation.credits,balance:reservation.balance,
   message:"Projet vidéo découpé en "+segmentsCount+" séquences. Le worker va les générer puis assembler le fichier final."});
 }
 const eroqEndpoint=model.modality==="image"?"/v1/images/generations":model.modality==="music"?"/v1/music/generations":"/v1/videos/generations";
 const providerUrl=provider.code==="higgsfield"?"https://api.higgsfield.ai/"+path:provider.code==="eroq"?"https://eroq.ai"+eroqEndpoint:"https://queue.fal.run/"+path;
 let providerBody:any;
 if(provider.code==="higgsfield"&&model.code==="higgsfield_ai_influencer"){
  const tier=String(parameters.tier||"normal");
  if(!["normal","freak","total"].includes(tier)){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"INFLUENCER_TIER_INVALID",p_error_message:"Style de personnage invalide."});
   return reply({error:"INFLUENCER_TIER_INVALID"},400);
  }
  providerBody={tier,selection:parameters.selection&&typeof parameters.selection==="object"?parameters.selection:{gender:["female"]},brief:prompt};
  if(typeof parameters.image_url==="string"&&parameters.image_url.startsWith("https://"))providerBody.image_url=parameters.image_url;
  if(Array.isArray(parameters.item_image_urls))providerBody.item_image_urls=parameters.item_image_urls.slice(0,3);
 }else if(provider.code==="higgsfield"&&model.code==="higgsfield_marketing_image"){
  providerBody={prompt,quality:"low",resolution:"1k",aspect_ratio:String(body.aspect_ratio||"9:16"),enhance_prompt:false};
  if(Array.isArray(parameters.image_urls)&&parameters.image_urls.length)providerBody.image_urls=parameters.image_urls.slice(0,16);
 }else if(provider.code==="higgsfield"&&model.modality==="image"){
  providerBody={prompt,batch_size:1,resolution:String(parameters.resolution||"720p"),aspect_ratio:String(body.aspect_ratio||"4:3"),enhance_prompt:true};
 }else if(provider.code==="higgsfield"&&model.code==="genjutsu_motion_transfer"){
  if(!parameters.video_url||!Array.isArray(parameters.image_urls)||!parameters.image_urls.length){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"GENJUTSU_REFERENCES_REQUIRED",p_error_message:"La vidéo source et au moins une image de personnage sont requises."});
   return reply({error:"GENJUTSU_REFERENCES_REQUIRED",message:"Ajoutez la vidéo de référence et la photo du personnage."},400);
  }
  providerBody={prompt,video_url:String(parameters.video_url),image_urls:parameters.image_urls,resolution};
 }else if(provider.code==="higgsfield"&&model.code==="genjutsu_restyle"){
  let presetId=String(parameters.preset_id||"");
  if(!presetId){
   const presetsResponse=await fetch("https://api.higgsfield.ai/models/higgsfield/genjutsu/restyle/v1.0/presets",{headers:{"Authorization":"Key "+apiKey}});
   const presetsData=await presetsResponse.json().catch(()=>({}));
   const presetList=Array.isArray(presetsData)?presetsData:(presetsData.presets||presetsData.items||presetsData.data||presetsData.results||[]);
   const first=Array.isArray(presetList)?presetList[0]:null;
   presetId=String(first?.id||first?.preset_id||"");
  }
  if(!presetId){
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"GENJUTSU_PRESET_NOT_FOUND",p_error_message:"Aucun preset Genjutsu disponible."});
   return reply({error:"GENJUTSU_PRESET_NOT_FOUND",message:"Impossible de récupérer les styles Genjutsu pour le moment."},502);
  }
  providerBody={video_url:String(parameters.video_url),preset_id:presetId,image_urls:Array.isArray(parameters.image_urls)?parameters.image_urls:[],prompt,resolution};
 }else{
  providerBody=provider.code==="higgsfield"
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
 }
 if(provider.code==="eroq")providerBody=model.modality==="image"?{model:path,prompt,n:1,response_format:"url",...parameters}:model.modality==="music"?{model:path,prompt,seconds:Math.min(240,Math.max(30,duration)),n:1,...parameters}:{model:path,prompt,seconds:duration,resolution,aspect:String(body.aspect_ratio||"9:16"),...parameters};
 const apiResponse=await fetch(providerUrl,{
  method:"POST",headers:{"Authorization":(provider.code==="eroq"?"Bearer ":"Key ")+apiKey,"Content-Type":"application/json"},
  body:JSON.stringify(providerBody)
 });
 const providerData=await apiResponse.json().catch(()=>({}));
 if(!apiResponse.ok){
  const providerDetail=String(providerData?.message||providerData?.error||providerData?.detail||apiResponse.statusText);
  const providerBalanceLow=/insufficient|not enough|low balance|balance too low|credits? exhausted|no credits|funds required|payment required/i.test(providerDetail);
  const failureCode=providerBalanceLow?"PROVIDER_INSUFFICIENT_BALANCE":"PROVIDER_SUBMIT_FAILED";
  const userMessage=providerBalanceLow
   ?"Le solde API de ce fournisseur est insuffisant. Aucun crédit utilisateur ne sera consommé ; réessayez plus tard."
   :providerDetail.slice(0,250)||"Le fournisseur n’a pas accepté la demande.";
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:failureCode,p_error_message:userMessage});
  await admin.from("generation_jobs").update({error_code:failureCode,error_message:userMessage}).eq("id",jobId);
  return providerBalanceLow?reply({error:failureCode,message:userMessage,refunded:true,status:"refunded"},200):reply({error:failureCode,message:userMessage},502);
 }
 const requestId=String(providerData.request_id||providerData.id||providerData.job_id||providerData.request?.id||providerData.data?.id||providerData.jobs?.[0]?.id||"");
 if(!requestId){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_REQUEST_ID_MISSING",p_error_message:"Réponse du fournisseur sans identifiant de tâche."});
  return reply({error:"PROVIDER_REQUEST_ID_MISSING"},502);
 }
 const {error:providerJobError}=await admin.from("provider_jobs").insert({
  generation_job_id:jobId,provider_id:model.provider_id,external_job_id:requestId,status:"submitted",
  request_metadata:{model_path:path,modality:model.modality,duration,resolution,status_url:provider.code==="eroq"?"https://eroq.ai/v1"+(model.modality==="image"?"/images/generations/":model.modality==="music"?"/music/generations/":"/videos/generations/")+encodeURIComponent(requestId):(providerData.status_url||null),response_url:providerData.response_url||null},
  response_metadata:providerData
 });
 if(providerJobError){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_JOB_SAVE_FAILED",p_error_message:"Impossible d’enregistrer la tâche fournisseur."});
  return reply({error:"PROVIDER_JOB_SAVE_FAILED"},500);
 }
 await admin.from("generation_jobs").update({status:"processing"}).eq("id",jobId);
 return reply({ok:true,job_id:jobId,status:"processing",credits:reservation.credits,balance:reservation.balance,provider_request_id:requestId});
});