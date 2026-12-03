import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"GET, OPTIONS"};
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return new Response(JSON.stringify({error:"METHOD_NOT_ALLOWED"}), {status:405,headers:{...cors,"Content-Type":"application/json"}});
  const key = Deno.env.get("EROQ_API_KEY");
  if (!key) return new Response(JSON.stringify({ok:false,error:"EROQ_API_KEY_MISSING"}), {status:503,headers:{...cors,"Content-Type":"application/json"}});
  const upstream = await fetch("https://eroq.ai/v1/models", {headers:{Authorization:"Bearer "+key,Accept:"application/json"}});
  const raw = await upstream.text();
  let data:any;
  try { data = JSON.parse(raw); } catch { data = {message:raw.slice(0,500)}; }
  if (!upstream.ok) return new Response(JSON.stringify({ok:false,error:"EROQ_AUTH_OR_CATALOG_FAILED",upstream_status:upstream.status,details:data}), {status:502,headers:{...cors,"Content-Type":"application/json"}});
  const models = Array.isArray(data) ? data : (data.data || data.models || data.items || []);
  const videoModels = models.filter((m:any)=>String(m.modality||m.type||m.task||"").toLowerCase().includes("video") || /video|seedance|veo|kling|wan|motion|hailuo|runway|grok/i.test(String(m.id||m.model||"")));
  return new Response(JSON.stringify({ok:true,provider:"eroq",catalog_count:models.length,video_models:videoModels,raw_shape:Object.keys(data||{})}), {headers:{...cors,"Content-Type":"application/json"}});
});