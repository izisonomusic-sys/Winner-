import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
const COUNTRY_NAMES:Record<string,string>={TG:"Togo",BJ:"Bénin",CI:"Côte d’Ivoire",BF:"Burkina Faso",ML:"Mali",SN:"Sénégal"};
const OPERATORS:Record<string,{country:string;endpoint:string}>={
 "t-money-togo":{country:"TG",endpoint:"t-money-togo"},"moov-togo":{country:"TG",endpoint:"moov-togo"},
 "mtn-benin":{country:"BJ",endpoint:"mtn-benin"},"moov-benin":{country:"BJ",endpoint:"moov-benin"},"celtiis-cash":{country:"BJ",endpoint:"celtiis-cash"},
 "orange-money-ci":{country:"CI",endpoint:"orange-money-ci"},"mtn-ci":{country:"CI",endpoint:"mtn-ci"},"moov-ci":{country:"CI",endpoint:"moov-ci"},"wave-ci":{country:"CI",endpoint:"wave-ci"},"djamo-ci":{country:"CI",endpoint:"djamo"},
 "orange-money-burkina":{country:"BF",endpoint:"orange-money-burkina"},"moov-burkina":{country:"BF",endpoint:"moov-burkina"},
 "orange-money-mali":{country:"ML",endpoint:"orange-money-mali"},"moov-mali":{country:"ML",endpoint:"moov-mali"},
 "orange-money-senegal":{country:"SN",endpoint:"new-orange-money-senegal"},"free-money-senegal":{country:"SN",endpoint:"free-money-senegal"},"expresso-senegal":{country:"SN",endpoint:"expresso-senegal"},"wave-senegal":{country:"SN",endpoint:"wave-senegal"},"wizall-money-senegal":{country:"SN",endpoint:"wizall-money-senegal"},"djamo-sn":{country:"SN",endpoint:"djamo"}
};
function cleanPhone(phone:string,country:string){const prefixes:Record<string,string>={TG:"228",BJ:"229",CI:"225",BF:"226",ML:"223",SN:"221"};const digits=phone.replace(/\\D/g,"");const prefix=prefixes[country];return digits.startsWith(prefix)&&digits.length>8?digits.slice(prefix.length):digits;}
function softPayPayload(operator:string,phone:string,country:string,name:string,email:string,token:string,otp:string){
 const common={payment_token:token};
 switch(operator){
  case "t-money-togo":return {endpoint:"t-money-togo",body:{name_t_money:name,email_t_money:email,phone_t_money:phone,...common}};
  case "moov-togo":return {endpoint:"moov-togo",body:{moov_togo_customer_fullname:name,moov_togo_email:email,moov_togo_customer_address:"Togo",moov_togo_phone_number:phone,...common}};
  case "mtn-benin":return {endpoint:"mtn-benin",body:{mtn_benin_customer_fullname:name,mtn_benin_email:email,mtn_benin_phone_number:phone,mtn_benin_wallet_provider:"MTNBENIN",...common}};
  case "moov-benin":return {endpoint:"moov-benin",body:{moov_benin_customer_fullname:name,moov_benin_email:email,moov_benin_phone_number:phone,...common}};
  case "celtiis-cash":return {endpoint:"celtiis-cash",body:{celtiis_cash_customer_fullname:name,celtiis_cash_customer_email:email,celtiis_cash_phone_number:phone,...common}};
  case "orange-money-ci":return {endpoint:"orange-money-ci",body:{orange_money_ci_customer_fullname:name,orange_money_ci_email:email,orange_money_ci_phone_number:phone,orange_money_ci_otp:otp,...common}};
  case "mtn-ci":return {endpoint:"mtn-ci",body:{mtn_ci_customer_fullname:name,mtn_ci_email:email,mtn_ci_phone_number:phone,mtn_ci_wallet_provider:"MTNCI",...common}};
  case "moov-ci":return {endpoint:"moov-ci",body:{moov_ci_customer_fullname:name,moov_ci_email:email,moov_ci_phone_number:phone,...common}};
  case "wave-ci":return {endpoint:"wave-ci",body:{wave_ci_fullName:name,wave_ci_email:email,wave_ci_phone:phone,wave_ci_payment_token:token}};
  case "djamo-ci":case "djamo-sn":return {endpoint:"djamo",body:{djamo_fullName:name,djamo_email:email,djamo_phone:phone,code_country:country.toLowerCase(),djamo_payment_token:token}};
  case "orange-money-burkina":return {endpoint:"orange-money-burkina",body:{name_bf:name,email_bf:email,phone_bf:phone,otp_code:otp,...common}};
  case "moov-burkina":return {endpoint:"moov-burkina",body:{moov_burkina_faso_fullName:name,moov_burkina_faso_email:email,moov_burkina_faso_phone_number:phone,moov_burkina_faso_payment_token:token}};
  case "orange-money-mali":return {endpoint:"orange-money-mali",body:{orange_money_mali_customer_fullname:name,orange_money_mali_email:email,orange_money_mali_phone_number:phone,orange_money_mali_customer_address:"Mali",...common}};
  case "moov-mali":return {endpoint:"moov-mali",body:{moov_ml_customer_fullname:name,moov_ml_email:email,moov_ml_phone_number:phone,moov_ml_customer_address:"Mali",...common}};
  case "orange-money-senegal":return {endpoint:"new-orange-money-senegal",body:{customer_name:name,customer_email:email,phone_number:phone,invoice_token:token}};
  case "free-money-senegal":return {endpoint:"free-money-senegal",body:{customer_name:name,customer_email:email,phone_number:phone,...common}};
  case "expresso-senegal":return {endpoint:"expresso-senegal",body:{expresso_sn_fullName:name,expresso_sn_email:email,expresso_sn_phone:phone,...common}};
  case "wave-senegal":return {endpoint:"wave-senegal",body:{wave_senegal_fullName:name,wave_senegal_email:email,wave_senegal_phone:phone,wave_senegal_payment_token:token}};
  case "wizall-money-senegal":return {endpoint:"wizall-money-senegal",body:{customer_name:name,customer_email:email,phone_number:phone,invoice_token:token}};
  default:throw new Error("OPERATOR_NOT_SUPPORTED");
 }
}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const master=Deno.env.get("PAYDUNYA_MASTER_KEY"),priv=Deno.env.get("PAYDUNYA_PRIVATE_KEY"),tokenKey=Deno.env.get("PAYDUNYA_TOKEN");
 if(!master||!priv||!tokenKey)return reply({error:"PAYDUNYA_NOT_CONFIGURED"},503);
 const auth=req.headers.get("Authorization")||"",userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();
 if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null);if(!body)return reply({error:"INVALID_JSON"},400);
 const purpose=body.purpose,operator=String(body.operator||""),country=String(body.country||""),phone=String(body.phone||"").replace(/[\\s.-]/g,""),otp=String(body.otp||"");
 const method=OPERATORS[operator];
 if(!["credit_purchase","subscription"].includes(purpose)||!method||method.country!==country||!COUNTRY_NAMES[country]||!/^\\+?[0-9]{8,15}$/.test(phone))return reply({error:"INVALID_PAYMENT_DETAILS",message:"Pays, opérateur ou numéro non pris en charge."},400);
 if(["orange-money-ci","orange-money-burkina"].includes(operator)&&!/^\\d{4,8}$/.test(otp))return reply({error:"OPERATOR_OTP_REQUIRED",message:"Le code OTP fourni par votre opérateur est requis."},400);
 const customerName=String(body.customer_name||user.user_metadata?.display_name||"Client WINNER").trim();
 const customerEmail=String(body.customer_email||user.email||"").trim().toLowerCase();
 if(purpose==="subscription"&&(!customerName||!customerEmail.includes("@")||customerEmail.lastIndexOf(".")<customerEmail.indexOf("@")))return reply({error:"CUSTOMER_DETAILS_REQUIRED",message:"Votre nom et une adresse email valide sont requis pour l’abonnement."},400);
 const localPhone=cleanPhone(phone,country),admin=createClient(url,service);
 let amountMinor=0,metadata:Record<string,unknown>={},description="";
 if(purpose==="credit_purchase"){
  const credits=Number(body.credits);if(!Number.isInteger(credits)||credits<10||credits>100000)return reply({error:"INVALID_CREDITS"},400);
  amountMinor=credits*5000;metadata={credits};description="Achat de "+credits+" crédits WINNER";
 }else{
  const {data:plan}=await admin.from("subscription_plans").select("id,name,price_minor,included_credits,is_active").eq("id",String(body.plan_id||"")).eq("is_active",true).maybeSingle();
  if(!plan)return reply({error:"PLAN_NOT_AVAILABLE"},400);
  amountMinor=Number(plan.price_minor);metadata={plan_id:plan.id,included_credits:plan.included_credits};description="Abonnement "+plan.name+" WINNER";
 }
 const paymentId=crypto.randomUUID(),idem=crypto.randomUUID();
 const {error:insertError}=await admin.from("payment_transactions").insert({id:paymentId,user_id:user.id,provider:"paydunya_softpay",amount_minor:amountMinor,currency:"XOF",status:"initiated",purpose,idempotency_key:idem,metadata:{...metadata,country,operator,phone_last4:localPhone.slice(-4)}});
 if(insertError)return reply({error:"PAYMENT_RECORD_FAILED"},500);
 const test=(Deno.env.get("PAYDUNYA_MODE")||"test").toLowerCase()!=="live";
 const base=test?"https://app.paydunya.com/sandbox-api/v1":"https://app.paydunya.com/api/v1";
 const headers={"Content-Type":"application/json","PAYDUNYA-MASTER-KEY":master,"PAYDUNYA-PRIVATE-KEY":priv,"PAYDUNYA-TOKEN":tokenKey};
 const appUrl="https://winner-ax2o.onrender.com";
 const inv=await fetch(base+"/checkout-invoice/create",{method:"POST",headers,body:JSON.stringify({invoice:{total_amount:amountMinor/100,description,customer:{name:customerName,email:customerEmail,phone:localPhone}},store:{name:"WINNER",website_url:appUrl},custom_data:{payment_id:paymentId,user_id:user.id,country,operator},actions:{callback_url:url+"/functions/v1/paydunya-webhook",return_url:appUrl+"/?payment=pending",cancel_url:appUrl+"/?payment=cancelled"}})});
 const invoice=await inv.json().catch(()=>({}));
 if(!inv.ok||invoice.response_code!=="00"||!invoice.token){await admin.from("payment_transactions").update({status:"failed"}).eq("id",paymentId);return reply({error:"PAYDUNYA_INVOICE_FAILED",message:invoice.response_text||"PayDunya n’a pas créé la facture."},502);}
 let softConfig:{endpoint:string;body:Record<string,unknown>};
 try{softConfig=softPayPayload(operator,localPhone,country,customerName,customerEmail,String(invoice.token),otp);}
 catch(e){await admin.from("payment_transactions").update({status:"failed"}).eq("id",paymentId);return reply({error:"OPERATOR_NOT_SUPPORTED"},400);}
 const softRes=await fetch(base+"/softpay/"+softConfig.endpoint,{method:"POST",headers,body:JSON.stringify(softConfig.body)});
 const soft=await softRes.json().catch(()=>({}));
 if(!softRes.ok||soft.success===false){await admin.from("payment_transactions").update({status:"failed"}).eq("id",paymentId);return reply({error:"SOFTPAY_INIT_FAILED",message:soft.message||"L’opérateur a refusé la demande."},502);}
 await admin.from("payment_transactions").update({provider_reference:String(invoice.token),status:"pending",metadata:{...metadata,country,operator,paydunya_mode:test?"test":"live",phone_last4:localPhone.slice(-4)}}).eq("id",paymentId);
 return reply({ok:true,payment_id:paymentId,status:"pending",url:soft.url||null,message:soft.message||"Demande envoyée. Validez le paiement dans votre application ou sur votre téléphone."});
});
