import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json"}});
async function sha512(value:string){const digest=await crypto.subtle.digest("SHA-512",new TextEncoder().encode(value));return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");}
Deno.serve(async(req:Request)=>{
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 const master=Deno.env.get("PAYDUNYA_MASTER_KEY"),priv=Deno.env.get("PAYDUNYA_PRIVATE_KEY"),tokenKey=Deno.env.get("PAYDUNYA_TOKEN");
 const url=Deno.env.get("SUPABASE_URL")!,service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 if(!master||!priv||!tokenKey)return reply({error:"PAYDUNYA_NOT_CONFIGURED"},503);
 const payload=await req.json().catch(()=>null);if(!payload)return reply({error:"INVALID_JSON"},400);
 const data=payload.data||payload;
 const received=String(data.hash||payload.hash||"").toLowerCase();
 if(!received||received!==await sha512(master))return reply({error:"INVALID_SIGNATURE"},401);
 const invoiceToken=String(data.invoice?.token||data.token||"");
 if(!invoiceToken)return reply({error:"MISSING_TOKEN"},400);
 const admin=createClient(url,service);
 const {data:payment,error}=await admin.from("payment_transactions").select("id,user_id,amount_minor,purpose,status,metadata").eq("provider","paydunya_softpay").eq("provider_reference",invoiceToken).maybeSingle();
 if(error||!payment)return reply({error:"PAYMENT_NOT_FOUND"},404);
 if(payment.status==="succeeded")return reply({ok:true,duplicate:true});
 const test=String(payment.metadata?.paydunya_mode||"test")==="test";
 const base=test?"https://app.paydunya.com/sandbox-api/v1":"https://app.paydunya.com/api/v1";
 const headers={"Content-Type":"application/json","PAYDUNYA-MASTER-KEY":master,"PAYDUNYA-PRIVATE-KEY":priv,"PAYDUNYA-TOKEN":tokenKey};
 const response=await fetch(base+"/checkout-invoice/confirm/"+encodeURIComponent(invoiceToken),{method:"GET",headers});
 const verified=await response.json().catch(()=>({}));
 const info=verified.data||verified,status=String(info.status||"").toLowerCase();
 const amount=Number(info.invoice?.total_amount??info.total_amount??0),expected=Number(payment.amount_minor)/100;
 const eventId=invoiceToken+":"+status;
 await admin.from("payment_webhooks").insert({provider:"paydunya_softpay",event_id:eventId,event_type:"invoice_"+(status||"unknown"),payload:{status,amount,invoice_token:invoiceToken}});
 if(!response.ok||info.response_code!=="00"||status!=="completed"||amount!==expected){
  if(["failed","cancelled","canceled"].includes(status))await admin.from("payment_transactions").update({status:status==="failed"?"failed":"cancelled"}).eq("id",payment.id);
  return reply({ok:true,status:status||"pending",fulfilled:false});
 }
 const {error:updateError}=await admin.from("payment_transactions").update({status:"succeeded",confirmed_at:new Date().toISOString()}).eq("id",payment.id);
 if(updateError)return reply({error:"PAYMENT_UPDATE_FAILED"},500);
 const rpc=payment.purpose==="subscription"?"fulfill_subscription_payment":"fulfill_credit_purchase";
 const {data:result,error:fulfillError}=await admin.rpc(rpc,{p_payment_id:payment.id});
 if(fulfillError)return reply({error:"FULFILLMENT_FAILED",message:fulfillError.message},500);
 await admin.from("payment_webhooks").update({processed_at:new Date().toISOString()}).eq("provider","paydunya_softpay").eq("event_id",eventId);
 return reply({ok:true,status:"completed",fulfilled:result});
});