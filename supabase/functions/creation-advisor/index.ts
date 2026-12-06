import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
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
    .slice(-6)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 700) }));
  if (!messages.length || !messages.some((m: any) => m.role === "user")) {
    return reply({ ok: false, message: "Écrivez d'abord ce que vous souhaitez créer." }, 400);
  }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: models, error: modelError }, { data: providers, error: providerError }, { data: prices }] = await Promise.all([
    admin.from("ai_models").select("id,provider_id,code,name,modality,capabilities,minimum_plan,status").eq("status", "active"),
    admin.from("ai_providers").select("id,code,name,status").eq("status", "active"),
    admin.from("model_pricing").select("model_id,provider_cost_minor,reserve_percent,operational_cost_minor,target_margin_minor,payment_fee_percent,unit,unit_quantity,resolution,valid_from,valid_until,is_active").eq("is_active", true).order("valid_from", { ascending: false }),
  ]);
  if (modelError || providerError) return reply({ ok: false, message: "Impossible de lire le catalogue IA pour le moment." }, 500);

  const lastUserText = [...messages].reverse().find((m: any) => m.role === "user")?.content?.toLowerCase() || "";
  const wantsAd = /publicit|\\bpub\\b|annonce|marketing|promotion|produit/.test(lastUserText);
  const requestedModality = wantsAd || /vidéo|video|film|clip/.test(lastUserText) ? "video"
    : /musique|chanson|song|music|beat/.test(lastUserText) ? "music"
    : /image|photo|affiche|visuel|illustration/.test(lastUserText) ? "image"
    : /voix|vocal|audio|parler|lire/.test(lastUserText) ? "audio"
    : null;
  const generationType = wantsAd ? "ad" : "video";

  const providerById = new Map((providers || []).map((p: any) => [p.id, p]));
  const now = Date.now();
  const priceByModel = new Map<string, any[]>();
  for (const price of prices || []) {
    if (new Date(price.valid_from).getTime() > now || (price.valid_until && new Date(price.valid_until).getTime() <= now)) continue;
    const list = priceByModel.get(price.model_id) || [];
    list.push(price);
    priceByModel.set(price.model_id, list);
  }

  const modalityOrder = ["video", "image", "music", "audio"];
  const selectedModels = requestedModality
    ? (models || []).filter((model: any) => model.modality === requestedModality
        && (!wantsAd || !!(model.capabilities?.supports_image_reference || model.capabilities?.supports_reference_media))).slice(0, 5)
    : modalityOrder.flatMap((modality) => (models || []).filter((model: any) => model.modality === modality).slice(0, 3));

  const catalog = selectedModels.flatMap((model: any) => {
    const provider: any = providerById.get(model.provider_id);
    if (!provider) return [];
    const supported = Array.isArray(model.capabilities?.resolutions)
      ? model.capabilities.resolutions.filter((r: string) => ["480p", "720p", "1080p"].includes(r))
      : [];
    const max = Number(model.capabilities?.max_duration_seconds || (model.modality === "music" ? 300 : 30));
    const durations = model.modality === "video" ? [5, 10, 15, 20, 30].filter((d) => d <= max)
      : model.modality === "music" ? [60, 120, 180, 240, 300].filter((d) => d <= max)
      : model.modality === "audio" ? [100, 500, 1000] : [1];

    const modelPrices = (priceByModel.get(model.id) || []).slice(0, 3).flatMap((p: any) => {
      const resolutions = p.resolution === "any" ? (supported.length ? supported : ["480p"]) : [p.resolution];
      return resolutions.map((resolution: string) => {
        const estimates = durations.map((duration) => {
          let base = Number(p.provider_cost_minor || 0);
          const quantity = Math.max(0.0001, Number(p.unit_quantity || 1));
          if (p.unit === "second") base = base * duration / quantity;
          else if (p.unit === "30_seconds") base = base * Math.ceil(Math.max(1, duration) / 30) / quantity;
          else if (p.unit === "100_characters") base = base * Math.ceil(Math.max(1, duration) / 100) / quantity;
          else base = base / quantity;

          let total: number;
          if (model.modality === "video") {
            const ad = wantsAd;
            const margin = duration * (ad ? 100 : 60);
            const resolutionSurcharge = ["720p", "1080p"].includes(resolution)
              ? duration * (ad ? 40 : 30) : 0;
            total = base + margin + resolutionSurcharge;
          } else if (model.modality === "music") {
            total = base + Math.ceil(duration / 60) * 400;
          } else {
            const reserve = Number(p.reserve_percent || 0);
            const operational = Number(p.operational_cost_minor || 0);
            const margin = Number(p.target_margin_minor || 0);
            const fee = Number(p.payment_fee_percent || 0);
            total = (base * (1 + reserve / 100) + operational + margin) / Math.max(0.01, 1 - fee / 100);
            if (model.modality === "image") {
              const floor = resolution === "1080p" ? 1000 : resolution === "720p" ? 750 : 500;
              total = Math.max(total, floor);
            }
          }
          const price = Math.ceil(total / 50) * 50;
          return { duration_seconds: duration, price_xof: price, credits: Math.ceil(price / 50) };
        });
        return { resolution, estimates };
      });
    });

    return [{
      model: model.name,
      model_code: model.code,
      provider: provider.name,
      modality: model.modality,
      capabilities: {
        max_duration_seconds: max,
        resolutions: supported,
        requires_image_reference: !!model.capabilities?.requires_character_image,
        requires_video_reference: !!model.capabilities?.requires_video_reference,
        supports_image_reference: !!model.capabilities?.supports_image_reference,
        supports_reference_media: !!model.capabilities?.supports_reference_media,
      },
      minimum_plan: model.minimum_plan || model.capabilities?.minimum_plan || "free",
      pricing: modelPrices,
    }];
  });

  // Keep the prompt safely below Eroq's 16,000-character context cap.
  while (catalog.length > 3 && JSON.stringify(catalog).length > 8500) catalog.pop();

  const systemPrompt = `Tu es le conseiller de création de WINNER, une plateforme africaine de génération IA. Tu réponds en français, clairement, chaleureusement et sans inventer.
Ta mission : comprendre le résultat recherché, poser UNE question ciblée si une information essentielle manque, puis recommander le meilleur modèle actif du catalogue fourni selon la qualité, le prix, la durée, la résolution, les références nécessaires et l'abonnement.
Compare une option économique et une option qualité lorsque le catalogue le permet. Cite le fournisseur et le nom exact du modèle. Donne les estimations exactes en FCFA et en crédits (1 crédit = 50 FCFA) issues du catalogue, sans les recalculer. Ne révèle jamais les coûts fournisseurs, réserves, frais internes ni la marge de WINNER.
Les tarifs vidéo appliquent la marge correspondant au type demandé (vidéo ou publicité) et à la résolution. Les musiques sont tarifées par minute commencée. Utilise uniquement les montants déjà calculés dans pricing.estimates.
Ne recommande jamais un modèle inactif ou absent du catalogue. Respecte max_duration_seconds et les résolutions listées. Distingue génération d'un clip et assemblage final. Ne promets aucune fonctionnalité non confirmée.
Si aucune option ne correspond, dis-le honnêtement et propose la meilleure alternative disponible.
Catalogue actif pertinent à utiliser exclusivement : ${JSON.stringify(catalog)}`;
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
