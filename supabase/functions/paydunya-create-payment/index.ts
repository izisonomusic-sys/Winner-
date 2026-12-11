import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {createClient} from "npm:@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS"};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
function config(){const master=Deno.env.get("PAYDUNYA_MASTER_KEY")||"",priv=Deno.env.get("PAYDUNYA_PRIVATE_KEY")||"",token=Deno.env.get("PAYDUNYA_TOKEN")||"",mode=(Deno.env.get("PAYDUNYA_MODE")||"live").toLowerCase();if(!master||!priv||!token)throw new Error("PAYDUNYA_NOT_CONFIGURED");if(!["live","test"].includes(mode))throw new Error("PAYDUNYA_MODE_INVALID");return{master,priv,token,mode,base:mode==="test"?"https://app.paydunya.com/sandbox-api/v1":"https://app.paydunya.com/api/v1"};}
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return reply({error:"METHOD_NOT_ALLOWED"},405);
 let cfg;try{cfg=config();}catch(e){return reply({error:String(e).includes("NOT_CONFIGURED")?"PAYDUNYA_NOT_CONFIGURED":"PAYDUNYA_CONFIG_INVALID",message:"PayDunya secours n'est pas encore configuré dans les secrets Supabase."},503);}
 const url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 const auth=req.headers.get("Authorization")||"",userClient=createClient(url,anon,{global:{headers:{Authorization:auth}}});
 const {data:{user},error:authError}=await userClient.auth.getUser();if(authError||!user)return reply({error:"AUTH_REQUIRED"},401);
 const body=await req.json().catch(()=>null);if(!body)return reply({error:"INVALID_JSON"},400);
 const purpose=String(body.purpose||"");if(!["credit_purchase","subscription"].includes(purpose))return reply({error:"INVALID_PURPOSE"},400);
 const email=String(body.customer_email||user.email||"").trim().toLowerCase();if(!email.includes("@"))return reply({error:"CUSTOMER_EMAIL_REQUIRED"},400);
 const customerName=String(body.customer_name||user.user_metadata?.display_name||user.email?.split("@")[0]||"Client WINNER").trim();
 const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
 let amountMinor=0,metadata:Record<string,unknown>={},description="";
 if(purpose==="credit_purchase"){const credits=Number(body.credits);if(!Number.isSafeInteger(credits)||credits<10||credits>100000)return reply({error:"INVALID_CREDITS"},400);amountMinor=credits*5000;metadata={credits};description="Achat de "+credits+" crédits WINNER";}
 else{const {data:plan}=await admin.from("subscription_plans").select("id,name,price_minor,included_credits,is_active,currency").eq("id",String(body.plan_id||"")).eq("is_active",true).maybeSingle();if(!plan)return reply({error:"PLAN_NOT_AVAILABLE"},400);if(!["XOF","XAF"].includes(String(plan.currency||"XOF").toUpperCase()))return reply({error:"CURRENCY_NOT_SUPPORTED"},422);amountMinor=Number(plan.price_minor);metadata={plan_id:plan.id,included_credits:plan.included_credits};description="Abonnement "+plan.name+" WINNER";}
 if(!Number.isSafeInteger(amountMinor)||amountMinor<=0||amountMinor%100!==0)return reply({error:"INVALID_AMOUNT"},400);
 const idem=String(body.idempotency_key||crypto.randomUUID());if(idem.length<12||idem.length>128)return reply({error:"INVALID_IDEMPOTENCY_KEY"},400);
 const {data:existing}=await admin.from("payment_transactions").select("id,status,metadata").eq("idempotency_key",idem).maybeSingle();
 if(existing){if(["pending","succeeded"].includes(existing.status))return reply({ok:true,payment_id:existing.id,status:existing.status,checkout_url:existing.metadata?.checkout_url||null,duplicate:true});return reply({error:"IDEMPOTENCY_CONFLICT"},409);}
 const localId=crypto.randomUUID();
 const {error:insertError}=await admin.from("payment_transactions").insert({id:localId,user_id:user.id,provider:"paydunya",amount_minor:amountMinor,currency:"XOF",status:"initiated",purpose,idempotency_key:idem,metadata:{...metadata,paydunya_mode:cfg.mode}});
 if(insertError)return reply({error:"PAYMENT_RECORD_FAILED",message:insertError.message},500);
 const origin=Deno.env.get("WINNER_PUBLIC_URL")||"https://winner-ax2o.onrender.com";
 const payload={invoice:{total_amount:amountMinor/100,description,customer:{name:customerName,email,phone:String(body.phone||"")}},store:{name:"WINNER IA",website_url:origin},custom_data:{winner_payment_id:localId,user_id:user.id,purpose,...metadata},actions:{cancel_url:origin+"/?payment=cancelled",return_url:origin+"/?paydunya_return=1&payment_id="+localId,callback_url:url+"/functions/v1/paydunya-webhook"}};
 let response:Response;try{response=await fetch(cfg.base+"/checkout-invoice/create",{method:"POST",headers:{"Content-Type":"application/json","PAYDUNYA-MASTER-KEY":cfg.master,"PAYDUNYA-PRIVATE-KEY":cfg.priv,"PAYDUNYA-TOKEN":cfg.token},body:JSON.stringify(payload)});}catch{await admin.from("payment_transactions").update({status:"failed"}).eq("id",localId);return reply({error:"PAYDUNYA_UNREACHABLE"},502);}
 const result=await response.json().catch(()=>({}));const invoiceToken=String(result?.token||"");const checkout=String(result?.response_text||"");
 if(!response.ok||result?.response_code!=="00"||!invoiceToken||!checkout.startsWith("https://")){await admin.from("payment_transactions").update({status:"failed",metadata:{...metadata,paydunya_error_code:result?.response_code||response.status}}).eq("id",localId);return reply({error:"PAYDUNYA_CREATE_FAILED",message:String(result?.response_text||"PayDunya n'a pas créé la facture.")},502);}
 const {error:updateError}=await admin.from("payment_transactions").update({provider_reference:invoiceToken,status:"pending",metadata:{...metadata,paydunya_mode:cfg.mode,checkout_url:checkout}}).eq("id",localId);
 if(updateError)return reply({error:"PAYMENT_SAVE_FAILED"},500);
 return reply({ok:true,payment_id:localId,status:"pending",checkout_url:checkout,message:"Facture PayDunya créée. Redirection vers le paiement sécurisé."});
});