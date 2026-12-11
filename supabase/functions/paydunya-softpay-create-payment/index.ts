import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
function config(){
 const master=Deno.env.get("PAYDUNYA_MASTER_KEY")||"",priv=Deno.env.get("PAYDUNYA_PRIVATE_KEY")||"",token=Deno.env.get("PAYDUNYA_TOKEN")||"",mode=(Deno.env.get("PAYDUNYA_MODE")||"live").toLowerCase();
 if(!master||!priv||!token)throw new Error("PAYDUNYA_NOT_CONFIGURED");
 if(!["live","test"].includes(mode))throw new Error("PAYDUNYA_MODE_INVALID");
 return{master,priv,token,mode,base:mode==="test"?"https://app.paydunya.com/sandbox-api/v1":"https://app.paydunya.com/api/v1"};
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 let cfg:any;try{cfg=config();}catch(e){return reply({error:String(e).includes("NOT_CONFIGURED")?"PAYDUNYA_NOT_CONFIGURED":"PAYDUNYA_CONFIG_INVALID",message:"PayDunya SoftPay n'est pas configuré dans les secrets Supabase."},503);}
 const url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!url||!anon||!service)return reply({error:"SERVER_NOT_CONFIGURED"},503);
 const auth=req.headers.get("Authorization")||"",userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null);if(!body)return reply({error:"INVALID_JSON"},400);
 if(!["credit_purchase","subscription"].includes(String(body.purpose||"")))return reply({error:"INVALID_PURPOSE"},400);
 if(String(body.country||"TG").toUpperCase()!=="TG")return reply({error:"COUNTRY_NOT_SUPPORTED",message:"PayDunya SoftPay est activé ici pour le Togo."},422);
 const network=String(body.network_alias||"");
 if(!["t_money_togo","moov_togo"].includes(network))return reply({error:"PAYMENT_METHOD_NOT_SUPPORTED",message:"Choisissez T-Money ou Moov Money Togo."},422);
 const rawPhone=String(body.phone||"").replace(/[\\s().-]/g,""),digits=rawPhone.replace(/\\D/g,""),phone=digits.startsWith("228")?digits.slice(3):digits;
 if(!/^\\d{8}$/.test(phone))return reply({error:"INVALID_PHONE",message:"Le numéro togolais doit contenir 8 chiffres."},400);
 const email=String(body.customer_email||user.email||"").trim().toLowerCase();if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email))return reply({error:"CUSTOMER_EMAIL_REQUIRED"},400);
 const customerName=String(body.customer_name||user.user_metadata?.display_name||user.email?.split("@")[0]||"Client WINNER").trim();
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 let amountMinor=0,metadata:Record<string,unknown>={},description="";
 if(body.purpose==="credit_purchase"){
  const credits=Number(body.credits);if(!Number.isSafeInteger(credits)||credits<10||credits>100000)return reply({error:"INVALID_CREDITS"},400);
  amountMinor=credits*5000;metadata={credits};description="Achat de "+credits+" crédits WINNER";
 }else{
  const {data:plan}=await admin.from("subscription_plans").select("id,name,price_minor,included_credits,is_active,currency").eq("id",String(body.plan_id||"")).eq("is_active",true).maybeSingle();
  if(!plan)return reply({error:"PLAN_NOT_AVAILABLE"},400);
  if(String(plan.currency||"XOF").toUpperCase()!=="XOF")return reply({error:"CURRENCY_NOT_SUPPORTED"},422);
  amountMinor=Number(plan.price_minor);metadata={plan_id:plan.id,included_credits:plan.included_credits};description="Abonnement "+plan.name+" WINNER";
 }
 if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||amountMinor%100!==0)return reply({error:"INVALID_AMOUNT"},400);
 const idem=String(body.idempotency_key||crypto.randomUUID());if(idem.length<12||idem.length>128)return reply({error:"INVALID_IDEMPOTENCY_KEY"},400);
 const {data:existing}=await admin.from("payment_transactions").select("id,status,metadata").eq("idempotency_key",idem).maybeSingle();
 if(existing){
  if(["pending","succeeded"].includes(existing.status))return reply({ok:true,payment_id:existing.id,status:existing.status,duplicate:true,message:"Cette demande de paiement existe déjà."});
  return reply({error:"IDEMPOTENCY_CONFLICT",message:"Cette demande existe déjà. Vérifiez son état avant de recommencer."},409);
 }
 const localId=crypto.randomUUID();
 const {error:insertError}=await admin.from("payment_transactions").insert({id:localId,user_id:user.id,provider:"paydunya_softpay",amount_minor:amountMinor,currency:"XOF",status:"initiated",purpose,idempotency_key:idem,metadata:{...metadata,softpay_network:network,country:"TG",phone_last4:phone.slice(-4),paydunya_mode:cfg.mode}});
 if(insertError)return reply({error:"PAYMENT_RECORD_FAILED",message:insertError.message},500);
 const origin=Deno.env.get("WINNER_PUBLIC_URL")||"https://winner-ax2o.onrender.com";
 const invoicePayload={invoice:{total_amount:amountMinor/100,description,customer:{name:customerName,email,phone}},store:{name:"WINNER IA",website_url:origin},custom_data:{winner_payment_id:localId,user_id:user.id,purpose,...metadata,softpay_network:network},actions:{cancel_url:origin+"/?payment=cancelled",return_url:origin+"/?payment_pending=1&payment_id="+localId,callback_url:url+"/functions/v1/paydunya-webhook"}};
 const headers={"Content-Type":"application/json","PAYDUNYA-MASTER-KEY":cfg.master,"PAYDUNYA-PRIVATE-KEY":cfg.priv,"PAYDUNYA-TOKEN":cfg.token};
 let invoiceResponse:Response;
 try{invoiceResponse=await fetch(cfg.base+"/checkout-invoice/create",{method:"POST",headers,body:JSON.stringify(invoicePayload)});}
 catch{await admin.from("payment_transactions").update({status:"failed"}).eq("id",localId);return reply({error:"PAYDUNYA_UNREACHABLE",message:"PayDunya ne répond pas pour le moment."},502);}
 const invoice=await invoiceResponse.json().catch(()=>({})),invoiceToken=String(invoice?.token||"");
 if(!invoiceResponse.ok||invoice?.response_code!=="00"||!invoiceToken){
  await admin.from("payment_transactions").update({status:"failed",metadata:{...metadata,softpay_network:network,paydunya_error_code:invoice?.response_code||invoiceResponse.status}}).eq("id",localId);
  return reply({error:"PAYDUNYA_INVOICE_FAILED",message:"PayDunya n'a pas pu créer la facture de paiement."},502);
 }
 let softPayload:any,endpoint="";
 if(network==="t_money_togo"){
  endpoint="/softpay/t-money-togo";
  softPayload={name_t_money:customerName,email_t_money:email,phone_t_money:phone,payment_token:invoiceToken};
 }else{
  endpoint="/softpay/moov-togo";
  softPayload={moov_togo_customer_fullname:customerName,moov_togo_email:email,moov_togo_customer_address:"Togo",moov_togo_phone_number:phone,payment_token:invoiceToken};
 }
 let softResponse:Response;
 try{softResponse=await fetch(cfg.base+endpoint,{method:"POST",headers,body:JSON.stringify(softPayload)});}
 catch{
  await admin.from("payment_transactions").update({status:"failed",provider_reference:invoiceToken,metadata:{...metadata,softpay_network:network,paydunya_mode:cfg.mode}}).eq("id",localId);
  return reply({error:"SOFTPAY_UNREACHABLE",message:"Le service Mobile Money PayDunya est momentanément inaccessible."},502);
 }
 const softResult=await softResponse.json().catch(()=>({}));
 if(!softResponse.ok||softResult?.success===false){
  await admin.from("payment_transactions").update({status:"failed",provider_reference:invoiceToken,metadata:{...metadata,softpay_network:network,paydunya_mode:cfg.mode,softpay_error:String(softResult?.message||softResult?.errors?.message||softResponse.status).slice(0,300)}}).eq("id",localId);
  return reply({error:"SOFTPAY_REQUEST_FAILED",message:String(softResult?.message||softResult?.errors?.message||"PayDunya a refusé la demande Mobile Money.")},502);
 }
 const {error:updateError}=await admin.from("payment_transactions").update({provider_reference:invoiceToken,status:"pending",metadata:{...metadata,softpay_network:network,paydunya_mode:cfg.mode,softpay_message:String(softResult?.message||"Demande envoyée au réseau Mobile Money.").slice(0,300),softpay_transaction_id:softResult?.data?.transactionid||softResult?.data?.transaction_id||null}}).eq("id",localId);
 if(updateError)return reply({error:"PAYMENT_SAVE_FAILED"},500);
 return reply({ok:true,payment_id:localId,status:"pending",message:network==="t_money_togo"?"Demande T-Money envoyée. Validez la notification sur votre téléphone ; WINNER confirmera le paiement automatiquement.":"Demande Moov Money envoyée. Validez la demande sur votre téléphone ; WINNER confirmera le paiement automatiquement."});
});