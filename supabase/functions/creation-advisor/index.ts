import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-supabase-api-version","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:Record<string,unknown>,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({ok:false,message:"Méthode non autorisée."},405);
 const authorization=req.headers.get("Authorization")||"";
 if(!authorization.startsWith("Bearer "))return reply({ok:false,message:"Connexion requise."},401);
 const url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!url||!anon||!service)return reply({ok:false,message:"Service IA non configuré côté serveur."},503);
 const auth=createClient(url,anon,{global:{headers:{Authorization:authorization}}});
 const {data:{user},error:authError}=await auth.auth.getUser();
 if(authError||!user)return reply({ok:false,message:"Session invalide. Reconnectez-vous."},401);
 const body=await req.json().catch(()=>null);
 const messages=Array.isArray(body?.messages)?body.messages.filter((m:any)=>(m?.role==="user"||m?.role==="assistant")&&typeof m?.content==="string").slice(-12).map((m:any)=>({role:m.role,content:String(m.content).slice(0,1500)})):[];
 if(!messages.length||!messages.some((m:any)=>m.role==="user"))return reply({ok:false,message:"Écrivez votre question."},400);
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 const [{data:models,error:modelError},{data:providers,error:providerError},{data:prices}]=await Promise.all([
  admin.from("ai_models").select("id,provider_id,code,name,modality,capabilities,minimum_plan,status").eq("status","active"),
  admin.from("ai_providers").select("id,code,name,status").eq("status","active"),
  admin.from("model_pricing").select("model_id,provider_cost_minor,reserve_percent,operational_cost_minor,target_margin_minor,payment_fee_percent,unit,unit_quantity,resolution,valid_from,valid_until,is_active").eq("is_active",true).order("valid_from",{ascending:false})
 ]);
 if(modelError||providerError)return reply({ok:false,message:"Impossible de lire le catalogue IA."},500);
 const last=String([...messages].reverse().find((m:any)=>m.role==="user")?.content||"").toLowerCase();
 const ad=/publicit|annonce|marketing|promotion/.test(last);
 const modality=/vidéo|video|film|clip|publicit|annonce/.test(last)?"video":/musique|chanson|song|beat/.test(last)?"music":/image|photo|affiche|visuel/.test(last)?"image":/voix|vocal|audio|parler/.test(last)?"audio":null;
 const providerMap=new Map((providers||[]).map((p:any)=>[p.id,p]));
 const now=Date.now(),byModel=new Map<string,any[]>();
 for(const price of prices||[]){if(new Date(price.valid_from).getTime()>now||(price.valid_until&&new Date(price.valid_until).getTime()<=now))continue;const rows=byModel.get(price.model_id)||[];rows.push(price);byModel.set(price.model_id,rows);}
 const selected=(models||[]).filter((m:any)=>!modality||m.modality===modality).slice(0,12);
 const catalog=selected.flatMap((m:any)=>{
  const provider:any=providerMap.get(m.provider_id);if(!provider)return[];
  const max=Number(m.capabilities?.max_duration_seconds||(m.modality==="music"?300:30));
  const durations=m.modality==="video"?[5,10,15,20,30].filter(d=>d<=max):m.modality==="music"?[60,120,180,240,300].filter(d=>d<=max):m.modality==="audio"?[100,500,1000]:[1];
  const pricing=(byModel.get(m.id)||[]).slice(0,3).map((p:any)=>{
   const estimates=durations.map(duration=>{
    let base=Number(p.provider_cost_minor||0),q=Math.max(.0001,Number(p.unit_quantity||1));
    if(p.unit==="second")base=base*duration/q;else if(p.unit==="30_seconds")base=base*Math.ceil(Math.max(1,duration)/30)/q;else if(p.unit==="100_characters")base=base*Math.ceil(Math.max(1,duration)/100)/q;else base=base/q;
    let total:number;
    if(m.modality==="video")total=base+duration*(ad?100:60)+(["720p","1080p"].includes(p.resolution)?duration*(ad?40:30):0);
    else if(m.modality==="music")total=base+Math.ceil(duration/60)*400;
    else{const reserve=Number(p.reserve_percent||0),op=Number(p.operational_cost_minor||0),margin=Number(p.target_margin_minor||0),fee=Number(p.payment_fee_percent||0);total=(base*(1+reserve/100)+op+margin)/Math.max(.01,1-fee/100);if(m.modality==="image")total=Math.max(total,p.resolution==="1080p"?1000:p.resolution==="720p"?750:500);}
    const amount=Math.ceil(total/50)*50;return{duration_seconds:duration,price_xof:amount,credits:Math.ceil(amount/50)};
   });
   return[{unit:p.unit,unit_quantity:p.unit_quantity,resolution:p.resolution,estimates}];
  });
  return[{model:m.name,code:m.code,provider:provider.name,modality:m.modality,capabilities:m.capabilities,minimum_plan:m.minimum_plan||"free",pricing}];
 });
 const system=`Tu es l'assistant conversationnel officiel de WINNER IA. Tu réponds en français, clairement, utilement et sans inventer. Tu aides les clients à discuter naturellement, choisir les outils, comprendre les modèles, tarifs, durées, résolutions et étapes de création. Pour les recommandations de génération, utilise exclusivement ce catalogue actif. Ne fabrique jamais un tarif, une capacité, un fournisseur ou un modèle. Les prix sont en FCFA et crédits (1 crédit = 50 FCFA). Ne révèle jamais les coûts fournisseur, marges, réserves ou frais internes. Si une donnée manque, dis-le et pose une seule question ciblée. Ne prétends jamais avoir lancé une génération ou effectué un paiement. Catalogue WINNER : ${JSON.stringify(catalog)}`;
 const openaiKey=Deno.env.get("OPENAI_API_KEY")||"",eroqKey=Deno.env.get("EROQ_API_KEY")||"";
 if(openaiKey){
  const response=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{"Authorization":"Bearer "+openaiKey,"Content-Type":"application/json"},signal:AbortSignal.timeout(45000),body:JSON.stringify({model:Deno.env.get("OPENAI_MODEL")||"gpt-5.4-mini",instructions:system,input:messages,max_output_tokens:900,store:false})}).catch(()=>null);
  if(!response)return reply({ok:false,message:"Impossible de joindre OpenAI. Réessayez."},502);
  const result=await response.json().catch(()=>({}));
  if(!response.ok){console.error("[creation-advisor] OpenAI error",{status:response.status,detail:String(result?.error?.message||"").slice(0,200)});return reply({ok:false,message:response.status===401?"La clé API OpenAI est refusée. Vérifiez OPENAI_API_KEY dans les secrets Supabase.":response.status===429?"Limite ou quota OpenAI atteint. Vérifiez la facturation API.":"OpenAI est momentanément indisponible ("+response.status+")."},502);}
  const answer=typeof result.output_text==="string"?result.output_text:(result.output||[]).flatMap((item:any)=>item.content||[]).filter((part:any)=>part.type==="output_text").map((part:any)=>part.text||"").join("\n");
  if(!answer.trim())return reply({ok:false,message:"OpenAI n'a pas retourné de réponse exploitable."},502);
  return reply({ok:true,reply:answer.trim(),provider:"openai",model:Deno.env.get("OPENAI_MODEL")||"gpt-5.4-mini"});
 }
 if(eroqKey){
  const response=await fetch("https://eroq.ai/v1/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+eroqKey,"Content-Type":"application/json"},signal:AbortSignal.timeout(45000),body:JSON.stringify({model:"claude-fable-5-2",messages:[{role:"system",content:system},...messages],max_tokens:900,private:true,user:user.id})}).catch(()=>null);
  if(!response)return reply({ok:false,message:"Le fournisseur de l'assistant est momentanément indisponible."},502);
  const result=await response.json().catch(()=>({}));
  if(!response.ok)return reply({ok:false,message:response.status===402?"Le solde Eroq est insuffisant.":response.status===401?"La clé Eroq est refusée.":"Eroq a refusé la requête ("+response.status+")."},502);
  const answer=result?.choices?.[0]?.message?.content;
  if(typeof answer!=="string"||!answer.trim())return reply({ok:false,message:"Le fournisseur n'a pas retourné de réponse exploitable."},502);
  return reply({ok:true,reply:answer.trim(),provider:"eroq"});
 }
 return reply({ok:false,message:"Assistant IA non configuré : ajoutez OPENAI_API_KEY dans les secrets Edge Functions Supabase."},503);
});
