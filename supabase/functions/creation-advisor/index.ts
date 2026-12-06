import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ ok: false, message: "Méthode non autorisée." }, 405);

  const authorization = req.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return reply({ ok: false, message: "Connexion requise." }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const eroqKey = Deno.env.get("EROQ_API_KEY") || "";
  if (!supabaseUrl || !anonKey || !serviceKey || !eroqKey) {
    return reply({ ok: false, message: "Le conseiller IA n'est pas encore configuré côté serveur." }, 503);
  }

  const authClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } });
  const { data: { user }, error: authError } = await authClient.auth.getUser();
  if (authError || !user) return reply({ ok: false, message: "Session invalide. Reconnectez-vous." }, 401);

  let body: any;
  try { body = await req.json(); } catch { return reply({ ok: false, message: "Message invalide." }, 400); }
  const incoming = Array.isArray(body?.messages) ? body.messages : [];
  const messages = incoming
    .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string")
    .slice(-12)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 2000) }));
  if (!messages.length || !messages.some((m: any) => m.role === "user")) {
    return reply({ ok: false, message: "Écrivez d'abord ce que vous souhaitez créer." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: models, error: modelError }, { data: providers, error: providerError }, { data: prices }] = await Promise.all([
    admin.from("ai_models").select("id,provider_id,code,name,modality,capabilities,minimum_plan,api_provider_model,status").eq("status", "active"),
    admin.from("ai_providers").select("id,code,name,status").eq("status", "active"),
    admin.from("model_pricing").select("model_id,provider_cost_minor,reserve_percent,operational_cost_minor,target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,resolution,valid_from,valid_until,is_active").eq("is_active", true).order("valid_from", { ascending: false }),
  ]);
  if (modelError || providerError) return reply({ ok: false, message: "Impossible de lire le catalogue IA pour le moment." }, 500);

  const providerById = new Map((providers || []).map((p: any) => [p.id, p]));
  const now = Date.now();
  const priceByModel = new Map<string, any[]>();
  for (const price of prices || []) {
    if (new Date(price.valid_from).getTime() > now || (price.valid_until && new Date(price.valid_until).getTime() <= now)) continue;
    const list = priceByModel.get(price.model_id) || [];
    list.push(price);
    priceByModel.set(price.model_id, list);
  }
  const catalog = (models || []).flatMap((model: any) => {
    const provider: any = providerById.get(model.provider_id);
    if (!provider) return [];
    const modelPrices = (priceByModel.get(model.id) || []).slice(0, 6).flatMap((p: any) => {
      const supported = Array.isArray(model.capabilities?.resolutions)
        ? model.capabilities.resolutions.filter((r: string) => ["480p", "720p", "1080p"].includes(r))
        : [];
      const resolutions = p.resolution === "any" ? (supported.length ? supported : ["any"]) : [p.resolution];
      const estimate = (duration: number, requestedResolution: string) => {
        let base = Number(p.provider_cost_minor || 0);
        const quantity = Math.max(0.0001, Number(p.unit_quantity || 1));
        if (p.unit === "second") base = base * duration / quantity;
        else if (p.unit === "30_seconds") base = base * Math.ceil(Math.max(1, duration) / 30) / quantity;
        else if (p.unit === "100_characters") base = base * Math.ceil(Math.max(1, duration) / 100) / quantity;
        else base = base / quantity;
        const reserve = Number(p.reserve_percent || 0);
        const operational = Number(p.operational_cost_minor || 0);
        const margin = Number(p.target_margin_minor || 0);
        const fee = Number(p.payment_fee_percent || 0);
        const total = (base * (1 + reserve / 100) + operational + margin) / Math.max(0.01, 1 - fee / 100);
        let floor = 0;
        let resolutionSurcharge = 0;
        if (model.modality === "music") {
          floor = duration <= 120 ? 500 : duration <= 180 ? 750 : duration <= 240 ? 1000 : 1250;
        } else if (model.modality === "video") {
          floor = 500 + Math.ceil(Math.max(0, duration - 5) / 5) * 250;
          if (p.resolution === "any") {
            resolutionSurcharge = requestedResolution === "720p" ? 250 : requestedResolution === "1080p" ? 500 : 0;
          }
        } else if (model.modality === "image") {
          floor = requestedResolution === "1080p" ? 1000 : requestedResolution === "720p" ? 750 : 500;
        }
        const price = Math.ceil((Math.max(total, floor) + resolutionSurcharge) / 50) * 50;
        return { price_xof: price, credits: Math.ceil(price / 50) };
      };
      const max = Number(model.capabilities?.max_duration_seconds || (model.modality === "music" ? 300 : 30));
      const durations = model.modality === "video" ? [5, 10, 15, 20, 30].filter((d) => d <= max)
        : model.modality === "music" ? [30, 60, 90, 120, 180, 240, 300].filter((d) => d <= max)
        : model.modality === "audio" ? [1000] : [1];
      return resolutions.map((resolution: string) => ({
        resolution,
        unit: p.unit,
        unit_quantity: p.unit_quantity,
        estimates: durations.map((seconds) => ({ duration_seconds: seconds, ...estimate(seconds, resolution) })),
      }));
    });
    return [{
      model: model.name,
      model_code: model.code,
      provider: provider.name,
      provider_code: provider.code,
      modality: model.modality,
      capabilities: model.capabilities || {},
      minimum_plan: model.minimum_plan || model.capabilities?.minimum_plan || "free",
      pricing: modelPrices,
    }];
  });

  const systemPrompt = `Tu es le conseiller de création de WINNER, une plateforme africaine de génération IA. Tu réponds en français, clairement, chaleureusement et sans inventer.
Ta mission : comprendre le résultat recherché, poser UNE question ciblée si une information essentielle manque, puis recommander le meilleur modèle actif du catalogue fourni en équilibrant qualité, prix, durée, résolution, références nécessaires et abonnement requis.
Tu dois comparer au moins une option économique et une option qualité lorsque le catalogue le permet. Cite le fournisseur et le nom exact du modèle, explique pourquoi, donne les estimations exactes issues des règles tarifaires actives en FCFA et en crédits (1 crédit = 50 FCFA), les durées/résolutions réellement permises par ses capacités, ainsi que les limites importantes. Les champs pricing.estimates contiennent déjà le prix client final exact en FCFA et crédits pour chaque durée et résolution : utilise ces montants tels quels, sans recalculer. Ne révèle jamais les coûts fournisseurs, réserves, frais internes ni la marge de WINNER. Si une durée ou résolution n'est pas listée, indique qu'elle n'est pas confirmée.
Ne recommande jamais un modèle inactif ou absent du catalogue. Ne prétends pas qu'un modèle sait produire 60 secondes en un seul clip si max_duration_seconds est inférieur. Pour un film dramatique, explique comment construire plusieurs scènes cohérentes, et distingue génération d'un clip et assemblage final. Ne promets pas de fonctionnalité non confirmée.
Si aucune option ne correspond, dis-le honnêtement et propose la meilleure alternative disponible.
Catalogue actif à utiliser exclusivement :
${JSON.stringify(catalog)}`;
  const response = await fetch("https://eroq.ai/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": "Bearer " + eroqKey, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      model: "claude-fable-5-2",
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      max_tokens: 750,
      private: true,
      user: user.id,
    }),
  }).catch((error) => {
    console.error("[creation-advisor] Eroq network failure", error instanceof Error ? error.message : String(error));
    return null;
  });
  if (!response) return reply({ ok: false, message: "Impossible de joindre le fournisseur de l'assistant. Réessayez dans un instant." }, 502);
  const responseText = await response.text().catch(() => "");
  let result: any = {};
  try { result = responseText ? JSON.parse(responseText) : {}; } catch { result = { message: responseText }; }
  if (!response.ok) {
    const detail = String(result?.error?.message || result?.message || responseText || "Le fournisseur IA n'a pas répondu.");
    console.error("[creation-advisor] Eroq rejected request", { status: response.status, detail: detail.slice(0, 240) });
    const message = response.status === 402
      ? "Le solde Eroq est insuffisant pour répondre. Rechargez le compte fournisseur."
      : response.status === 401
        ? "La clé API Eroq a été refusée. Vérifiez le secret EROQ_API_KEY dans Supabase."
        : response.status === 429
          ? "Le fournisseur Eroq limite temporairement les requêtes. Réessayez dans quelques instants."
          : "Eroq a refusé la requête (" + response.status + ") : " + detail.slice(0, 150);
    return reply({ ok: false, message }, response.status === 402 ? 503 : 502);
  }
  const rawAnswer = result?.choices?.[0]?.message?.content;
  const answer = typeof rawAnswer === "string"
    ? rawAnswer
    : Array.isArray(rawAnswer) ? rawAnswer.filter((part: any) => part?.type === "text").map((part: any) => part.text || "").join("\n")
    : "";
  if (!answer.trim()) {
    console.error("[creation-advisor] Eroq returned no text", { status: response.status, responseKeys: Object.keys(result || {}) });
    return reply({ ok: false, message: "Le fournisseur a répondu sans texte exploitable. Réessayez." }, 502);
  }
  return reply({ ok: true, reply: answer.trim(), usage: { credits_spent: result?.usage?.credits_spent ?? null } });
});
