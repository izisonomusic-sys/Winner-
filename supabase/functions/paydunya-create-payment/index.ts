import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json"}});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const master=Deno.env.get("PAYDUNYA_MASTER_KEY"),priv=Deno.env.get("PAYDUNYA_PRIVATE_KEY"),tokenKey=Deno.env.get("PAYDUNYA_TOKEN");
 if(!master||!priv||!tokenKey)return reply({error:"PAYDUNYA_NOT_CONFIGURED"},503);
 const auth=req.headers.get("Authorization")||"";
 const userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();
 if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null);
 if(!body)return reply({error:"INVALID_JSON"},400);
 const purpose=body.purpose,operator=body.operator,phone=String(body.phone||"").replace(/[\s.-]/g,"");
 if(!["credit_purchase","subscription"].includes(purpose)||!["t_money_togo","moov_togo"].includes(operator)||!/^\+?[0-9]{8,15}$/.test(phone))return reply({error:"INVALID_PAYMENT_DETAILS"},400);
 const localPhone=phone.replace(/^\+?228/,"");
 const admin=createClient(url,service);
 let amountMinor=0,metadata:Record<string,unknown>={},description="";
 if(purpose==="credit_purchase"){
  const credits=Number(body.credits);
  if(!Number.isInteger(credits)||credits<10||credits>100000)return reply({error:"INVALID_CREDITS"},400);
  amountMinor=credits*5000;metadata={credits};description="Achat de "+credits+" crédits WINNER";
 }else{
  const {data:plan}=await admin.from("subscription_plans").select("id,name,price_minor,included_credits,is_active").eq("id",String(body.plan_id||"")).eq("is_active",true).maybeSingle();
  if(!plan)return reply({error:"PLAN_NOT_AVAILABLE"},400);
  amountMinor=Number(plan.price_minor);metadata={plan_id:plan.id,included_credits:plan.included_credits};description="Abonnement "+plan.name+" WINNER";
 }
 const paymentId=crypto.randomUUID(),idem=crypto.randomUUID();
 const {error:insertError}=await admin.from("payment_transactions").insert({id:paymentId,user_id:user.id,provider:"paydunya_softpay",amount_minor:amountMinor,currency:"XOF",status:"initiated",purpose,idempotency_key:idem,metadata});
 if(insertError)return reply({error:"PAYMENT_RECORD_FAILED"},500);
 const test=(Deno.env.get("PAYDUNYA_MODE")||"test").toLowerCase()!=="live";
 const base=test?"https://app.paydunya.com/sandbox-api/v1":"https://app.paydunya.com/api/v1";
 const headers={"Content-Type":"application/json","PAYDUNYA-MASTER-KEY":master,"PAYDUNYA-PRIVATE-KEY":priv,"PAYDUNYA-TOKEN":tokenKey};
 const inv=await fetch(base+"/checkout-invoice/create",{method:"POST",headers,body:JSON.stringify({invoice:{total_amount:amountMinor/100,description,customer:{name:user.user_metadata?.display_name||"Client WINNER",email:user.email,phone}},store:{name:"WINNER",website_url:"https://winner-ax2o.onrender.com"},custom_data:{payment_id:paymentId,user_id:user.id},actions:{callback_url:url+"/functions/v1/paydunya-webhook",return_url:"https://winner-ax2o.onrender.com/?payment=pending",cancel_url:"https://winner-ax2o.onrender.com/?payment=cancelled"}})});
 const invoice=await inv.json().catch(()=>({}));
 if(!inv.ok||invoice.response_code!=="00"||!invoice.token){await admin.from("payment_transactions").update({status:"failed"}).eq("id",paymentId);return reply({error:"PAYDUNYA_INVOICE_FAILED"},502);}
 await admin.from("payment_transactions").update({provider_reference:String(invoice.token),status:"pending",metadata:{...metadata,operator,paydunya_mode:test?"test":"live",phone_last4:phone.slice(-4)}}).eq("id",paymentId);
 const endpoint=operator==="t_money_togo"?"/softpay/t-money-togo":"/softpay/moov-togo";
 const softBody=operator==="t_money_togo"?{name_t_money:user.user_metadata?.display_name||"Client WINNER",email_t_money:user.email,phone_t_money:localPhone,payment_token:invoice.token}:{moov_togo_customer_fullname:user.user_metadata?.display_name||"Client WINNER",moov_togo_email:user.email,moov_togo_customer_address:"Togo",moov_togo_phone_number:localPhone,payment_token:invoice.token};
 const softRes=await fetch(base+endpoint,{method:"POST",headers,body:JSON.stringify(softBody)});
 const soft=await softRes.json().catch(()=>({}));
 if(!softRes.ok||soft.success===false){await admin.from("payment_transactions").update({status:"failed"}).eq("id",paymentId);return reply({error:"SOFTPAY_INIT_FAILED",provider_message:soft.message||null},502);}
 return reply({ok:true,payment_id:paymentId,status:"pending",message:soft.message||"Confirmez le paiement sur votre téléphone."});
});