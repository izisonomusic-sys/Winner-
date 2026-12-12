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
 if(!["higgsfield","fal","elevenlabs","deepgram","eroq","alexya"].includes(provider.code))return reply({error:"PROVIDER_ADAPTER_NOT_READY",provider:provider.name},501);
 const apiKey=provider.code==="higgsfield"?Deno.env.get("HIGGSFIELD_API_KEY"):provider.code==="elevenlabs"?Deno.env.get("ELEVENLABS_API_KEY"):provider.code==="deepgram"?Deno.env.get("DEEPGRAM_API_KEY"):provider.code==="eroq"?Deno.env.get("EROQ_API_KEY"):provider.code==="alexya"?(Deno.env.get("ALEXYA_API_KEY")||Deno.env.get("ALIXYA_API_KEY")):Deno.env.get("FAL_KEY");
 if(!apiKey)return reply({error:provider.code.toUpperCase()+"_API_KEY_MISSING"},503);
 const path=String(model.api_provider_model||"");
 if(!path||path.startsWith("/")||path.includes(".."))return reply({error:"MODEL_API_PATH_NOT_CONFIGURED",model:model.name},409);
 const duration=Number(body.duration_seconds||1),resolution=String(body.resolution||"any");
 const declaredResolutions=Array.isArray(model.capabilities?.resolutions)?model.capabilities.resolutions.filter((value:any)=>typeof value==="string"&&value.trim()):[];
 if(model.modality==="video"&&declaredResolutions.length&&(!declaredResolutions.includes(resolution)||resolution==="any"))return reply({error:"MODEL_RESOLUTION_UNSUPPORTED",message:"La résolution sélectionnée n’est pas disponible pour ce modèle."},400);
 const generationType=String(body.generation_type||model.modality);
 if(generationType==="ad"&&(model.modality!=="video"||!(model.capabilities?.supports_image_reference||model.capabilities?.supports_reference_media)))return reply({error:"AD_MODEL_NOT_SUPPORTED",message:"Ce modèle ne prend pas en charge la création publicitaire."},400);
 const parameters=body.parameters&&typeof body.parameters==="object"?body.parameters:{};
 const maxClip=Number(model.capabilities?.max_duration_seconds||30);
 const requiresSegmentation=model.modality==="video"&&duration>maxClip;
 if(model.capabilities?.requires_video_reference&&!parameters.video_url)return reply({error:"VIDEO_REFERENCE_REQUIRED",message:"Ce modèle nécessite une vidéo de référence. Ajoutez une vidéo avant de lancer la création."},400);
 const {data:reservation,error:reserveError}=await userClient.rpc("reserve_generation_credits",{
  p_model_id:modelId,p_duration_seconds:duration,p_resolution:model.modality==="image"?"any":resolution,p_prompt:prompt,
  p_parameters:{...parameters,...(body.pricing_context==="influencer_studio"?{influencer_studio:true}:{}),aspect_ratio:String(body.aspect_ratio||"9:16"),generation_type:generationType},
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
   body:JSON.stringify({prompt,music_length_ms:Math.min(300000,Math.max(30000,duration*1000)),model_id:String(model.api_provider_model||"music_v2_5")})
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
 const alexyaRoute=path.startsWith("image/")?"image/generate":path==="video/generate"?"video/generate":path==="video/seedance"?"video/seedance":path==="video/seedance-2-5"?"video/seedance-2-5":path==="video/omni"?"video/omni":path==="video/nova"?"video/nova":path==="video/replace"?"video/replace":null;
 if(provider.code==="alexya"&&!alexyaRoute){await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ALEXYA_ROUTE_UNSUPPORTED",p_error_message:"Route Alexya non prise en charge."});return reply({error:"ALEXYA_ROUTE_UNSUPPORTED",refunded:true},400);}
 const providerUrl=provider.code==="higgsfield"?"https://api.higgsfield.ai/"+path:provider.code==="eroq"?"https://eroq.ai"+eroqEndpoint:provider.code==="alexya"?"https://alexya.ai/api/v1/"+alexyaRoute:"https://queue.fal.run/"+path;
  const submittedProviderUrl=provider.code==="fal"?(()=>{const u=new URL(providerUrl);u.searchParams.set("fal_webhook","https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/fal-webhook");return u.toString();})():provider.code==="higgsfield"?await (async()=>{const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(service),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const digest=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode("winner:higgsfield:webhook:v1")));const token=Array.from(digest).map(x=>x.toString(16).padStart(2,"0")).join("");const callback=new URL("https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/higgsfield-webhook");callback.searchParams.set("token",token);const u=new URL(providerUrl);u.searchParams.set("hf_webhook",callback.toString());return u.toString();})():providerUrl;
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
  ?{prompt,duration,...(resolution!=="any"?{resolution}:{}),aspect_ratio:String(body.aspect_ratio||"9:16"),...parameters}
  :model.modality==="music"
    ?(path.includes("ace-step")
      ?{tags:String(parameters.tags||prompt),lyrics:String(parameters.lyrics||""),duration,...parameters}
      :path.includes("minimax-music/v2.6")
        ?{prompt,lyrics:String(parameters.lyrics||""),lyrics_optimizer:true,is_instrumental:false,...parameters}
        :path.includes("minimax-music")
          ?{prompt,lyrics_prompt:String(parameters.lyrics_prompt||parameters.lyrics||""),...parameters}
          :{prompt,duration,...parameters})
    :model.modality==="video"
      ?{prompt,duration,...(resolution!=="any"?{resolution}:{}),aspect_ratio:String(body.aspect_ratio||"9:16"),...parameters}
      :{prompt,...parameters};
 }
 if(provider.code==="eroq")providerBody=model.modality==="image"?{model:path,prompt,n:1,response_format:"url",...parameters}:model.modality==="music"?{model:path,prompt,seconds:Math.min(240,Math.max(30,duration)),n:1,...parameters}:{model:path,prompt,seconds:duration,...(resolution!=="any"?{resolution}:{}),aspect:String(body.aspect_ratio||"9:16"),...parameters};
 if(provider.code==="alexya"){
  try{
   const uploadInput=async(raw:string,kind:string):Promise<string>=>{
    const u=new URL(raw);if(u.protocol!=="https:")throw new Error("Référence Alexya invalide.");
    const source=await fetch(u.toString());if(!source.ok)throw new Error("Téléchargement de la référence impossible.");
    let contentType=(source.headers.get("content-type")||"").split(";")[0];
    if(!contentType||contentType==="application/octet-stream")contentType=kind.includes("video")?"video/mp4":kind.includes("audio")?"audio/mpeg":"image/jpeg";
    const bytes=new Uint8Array(await source.arrayBuffer());
    if(bytes.byteLength>100*1024*1024)throw new Error("Le fichier de référence dépasse 100 Mo.");
    const presign=await fetch("https://alexya.ai/api/v1/uploads/presign",{method:"POST",headers:{"Authorization":"Bearer "+apiKey,"Content-Type":"application/json"},body:JSON.stringify({kind,content_type:contentType,file_name:"winner-reference"})});
    const signed=await presign.json().catch(()=>({}));
    if(!presign.ok||!signed.upload_url||!signed.public_url)throw new Error(String(signed.message||signed.error?.message||"Alexya n'a pas accepté le téléversement."));
    const put=await fetch(String(signed.upload_url),{method:"PUT",headers:{"Content-Type":contentType},body:bytes});
    if(!put.ok)throw new Error("Échec du téléversement de la référence vers Alexya.");
    return String(signed.public_url);
   };
   const imageInputs=Array.isArray(parameters.image_urls)?parameters.image_urls.filter((x:any)=>typeof x==="string"&&x.startsWith("https://")).slice(0,30):[];
   const videoInputs=Array.isArray(parameters.video_urls)?parameters.video_urls.filter((x:any)=>typeof x==="string"&&x.startsWith("https://")).slice(0,10):[];
   if(typeof parameters.video_url==="string"&&parameters.video_url.startsWith("https://")&&!videoInputs.includes(parameters.video_url))videoInputs.unshift(parameters.video_url);
   const audioInputs=Array.isArray(parameters.audio_urls)?parameters.audio_urls.filter((x:any)=>typeof x==="string"&&x.startsWith("https://")).slice(0,10):[];
   if(path==="image/fast"||path==="image/high_quality"||path==="image/gpt2"){
    const uploaded:string[]=[];for(const raw of imageInputs)uploaded.push(await uploadInput(raw,"image_input"));
    providerBody={prompt,mode:path==="image/fast"?"fast":path==="image/high_quality"?"high_quality":"gpt2",aspect_ratio:String(body.aspect_ratio||"1:1")};
    if(path==="image/gpt2"){providerBody.quality=String(parameters.quality||"medium");providerBody.size=String(parameters.size||"1K");}
    if(uploaded.length)providerBody.image_urls=uploaded;
   }else if(path==="video/generate"){
    const startRaw=String(parameters.start_image_url||imageInputs[0]||"");
    if(!startRaw)throw new Error("Alexya Cinematic exige une image de départ.");
    const startImage=await uploadInput(startRaw,"video_start_frame");
    const endRaw=String(parameters.end_image_url||imageInputs[1]||"");
    const endImage=endRaw?await uploadInput(endRaw,"video_end_frame"):undefined;
    providerBody={prompt,mode:"cinematic",duration:Math.min(15,Math.max(3,duration)),sound_enabled:Boolean(parameters.sound_enabled),start_image_url:startImage,...(endImage?{end_image_url:endImage}:{})};
   }else if(path==="video/seedance"||path==="video/seedance-2-5"){
    const images:string[]=[];for(const raw of imageInputs)images.push(await uploadInput(raw,"seedance_image"));
    const videos:string[]=[];for(const raw of videoInputs)videos.push(await uploadInput(raw,"seedance_video"));
    const audios:string[]=[];for(const raw of audioInputs)audios.push(await uploadInput(raw,"seedance_audio"));
    providerBody={prompt,duration,...(resolution!=="any"?{resolution}:{}),aspect_ratio:String(body.aspect_ratio||"9:16"),generate_audio:parameters.generate_audio!==false,...(images.length?{reference_image_urls:images}:{}),...(videos.length?{reference_video_urls:videos}:{}),...(audios.length?{reference_audio_urls:audios}:{})};
   }else if(path==="video/omni"){
    const images:string[]=[];for(const raw of imageInputs)images.push(await uploadInput(raw,"omni_image"));
    const videos:string[]=[];for(const raw of videoInputs)videos.push(await uploadInput(raw,"omni_video"));
    if(videos.length)throw new Error("Alexya Omni nécessite un objet video_clip avec un intervalle de début et de fin. Cette option sera activée après adaptation du sélecteur de clip.");
    providerBody={prompt,duration:[4,6,8,10].includes(duration)?duration:8,...(resolution!=="any"?{resolution}:{}),aspect_ratio:String(body.aspect_ratio||"16:9"),...(images.length?{reference_image_urls:images}:{})};
   }else if(path==="video/nova"){
    const images:string[]=[];for(const raw of imageInputs)images.push(await uploadInput(raw,"nova_image"));
    const videos:string[]=[];for(const raw of videoInputs)videos.push(await uploadInput(raw,"nova_video"));
    providerBody={prompt,duration,...(resolution!=="any"?{resolution}:{}),aspect_ratio:String(body.aspect_ratio||"16:9"),...(images.length?{reference_image_urls:images}:{}),...(videos.length?{reference_video_urls:videos}:{})};
   }else if(path==="video/replace"){
    if(!videoInputs.length||!imageInputs.length)throw new Error("Alexya Replace exige une vidéo source et une photo du personnage.");
    const images:string[]=[];for(const raw of imageInputs.slice(0,4))images.push(await uploadInput(raw,"replace_image"));
    const sourceVideo=await uploadInput(videoInputs[0],"replace_video");
    providerBody={prompt,video_url:sourceVideo,image_urls:images};
   }else throw new Error("Route de modèle Alexya non prise en charge : "+path);
  }catch(alexyaErr){
   const detail=alexyaErr instanceof Error?alexyaErr.message:"Erreur de préparation des fichiers Alexya.";
   await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"ALEXYA_INPUT_PREPARATION_FAILED",p_error_message:detail});
   return reply({error:"ALEXYA_INPUT_PREPARATION_FAILED",message:detail,refunded:true},502);
  }
 }
 const apiResponse=await fetch(submittedProviderUrl,{
  method:"POST",headers:{"Authorization":(["eroq","alexya"].includes(provider.code)?"Bearer ":"Key ")+apiKey,"Content-Type":"application/json"},
  body:JSON.stringify(providerBody)
 });
 const providerData=await apiResponse.json().catch(()=>({}));
 if(!apiResponse.ok){
  const providerErrorCode=String(providerData?.error?.code||providerData?.code||"").toLowerCase();
  const providerDetail=String(providerData?.error?.message||providerData?.message||providerData?.detail||(typeof providerData?.error==="string"?providerData.error:"")||apiResponse.statusText);
  const providerPaymentRequired=/paid_account_required|paid_plan_required|plan required|subscription required|account must have paid/i.test(providerErrorCode+" "+providerDetail);
  const providerBalanceLow=/insufficient|not enough|low balance|balance too low|credits? exhausted|no credits|funds required|insufficient_credits/i.test(providerErrorCode+" "+providerDetail);
  const providerAccessOrBalanceBlocked=providerPaymentRequired||providerBalanceLow;
  const failureCode=providerPaymentRequired?"PROVIDER_ACCOUNT_PAYMENT_REQUIRED":providerBalanceLow?"PROVIDER_INSUFFICIENT_BALANCE":"PROVIDER_SUBMIT_FAILED";
  const userMessage=providerPaymentRequired
   ?"Le compte API de ce fournisseur doit être activé par un premier paiement ou un forfait. Aucun crédit WINNER n’a été consommé."
   :providerBalanceLow
    ?"Le solde API de ce fournisseur est insuffisant. Aucun crédit WINNER n’a été consommé ; rechargez le compte fournisseur puis réessayez."
    :providerDetail.slice(0,250)||"Le fournisseur n’a pas accepté la demande.";
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:failureCode,p_error_message:userMessage});
  await admin.from("generation_jobs").update({error_code:failureCode,error_message:userMessage}).eq("id",jobId);
  return providerAccessOrBalanceBlocked?reply({error:failureCode,message:userMessage,refunded:true,status:"refunded"},200):reply({error:failureCode,message:userMessage},502);
 }
 const requestId=String(providerData.request_id||providerData.id||providerData.job_id||providerData.request?.id||providerData.data?.id||providerData.jobs?.[0]?.id||"");
 if(!requestId){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_REQUEST_ID_MISSING",p_error_message:"Réponse du fournisseur sans identifiant de tâche."});
  return reply({error:"PROVIDER_REQUEST_ID_MISSING"},502);
 }
 const {error:providerJobError}=await admin.from("provider_jobs").insert({
  generation_job_id:jobId,provider_id:model.provider_id,external_job_id:requestId,status:"submitted",
  request_metadata:{model_path:path,modality:model.modality,duration,resolution,status_url:provider.code==="eroq"?"https://eroq.ai/v1"+(model.modality==="image"?"/images/generations/":model.modality==="music"?"/music/generations/":"/videos/generations/")+encodeURIComponent(requestId):provider.code==="alexya"?(providerData.poll_url||("https://alexya.ai/api/v1/generations/"+encodeURIComponent(requestId))):(providerData.status_url||null),response_url:providerData.response_url||null},
  response_metadata:providerData
 });
 if(providerJobError){
  await admin.rpc("settle_generation_credits",{p_job_id:jobId,p_success:false,p_error_code:"PROVIDER_JOB_SAVE_FAILED",p_error_message:"Impossible d’enregistrer la tâche fournisseur."});
  return reply({error:"PROVIDER_JOB_SAVE_FAILED"},500);
 }
 await admin.from("generation_jobs").update({status:"processing"}).eq("id",jobId);
 return reply({ok:true,job_id:jobId,status:"processing",credits:reservation.credits,balance:reservation.balance,provider_request_id:requestId});
});