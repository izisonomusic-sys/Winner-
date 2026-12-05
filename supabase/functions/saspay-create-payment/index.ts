import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://api.saspay.me/api/v1";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function amountDecimal(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new Error("INVALID_AMOUNT");
  const n = BigInt(minor);
  return (n / 100n).toString() + "." + (n % 100n).toString().padStart(2, "0");
}
function apiError(status: number, payload: any): string {
  const msg = String(payload?.error?.message || payload?.error || payload?.detail || payload?.message || "Erreur SasPay");
  if (status === 401) return "Clé SasPay absente, invalide ou expirée. Vérifie SASPAY_API_KEY.";
  if (status === 403) return "SasPay refuse cette opération (compte, accès marchand ou autorisation).";
  if (status === 404) return "Ressource SasPay introuvable.";
  if (status === 409) return "Conflit d'idempotence SasPay. Vérifie la transaction avant de réessayer.";
  if (status === 422) return "SasPay refuse les données du paiement : " + msg;
  if (status === 429) return "Limite SasPay atteinte. Attends quelques instants avant de réessayer.";
  return msg;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);

  const apiKey = Deno.env.get("SASPAY_API_KEY");
  if (!apiKey) return reply({ error: "SASPAY_NOT_CONFIGURED", message: "Ajoute SASPAY_API_KEY dans les secrets Supabase." }, 503);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return reply({ error: "SERVER_NOT_CONFIGURED" }, 503);

  const auth = req.headers.get("Authorization") || "";
  const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: auth } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return reply({ error: "AUTH_REQUIRED" }, 401);

  const body = await req.json().catch(() => null);
  if (!body) return reply({ error: "INVALID_JSON" }, 400);
  const purpose = String(body.purpose || "");
  if (!["credit_purchase", "subscription"].includes(purpose)) return reply({ error: "INVALID_PURPOSE" }, 400);

  // WINNER currently enables Togo only. Network codes are loaded from SasPay pricing and stored server-side.
  const country = String(body.country || "TG").toUpperCase();
  if (country !== "TG") return reply({ error: "COUNTRY_NOT_ENABLED", message: "Les paiements SasPay sont actuellement configurés pour le Togo." }, 422);
  const alias = String(body.network_alias || "");
  const network = alias === "mtn_momo"
    ? Deno.env.get("SASPAY_NETWORK_TG_MTN")
    : alias === "moov_money"
      ? Deno.env.get("SASPAY_NETWORK_TG_MOOV")
      : null;
  if (!network) return reply({ error: "SASPAY_NETWORK_NOT_CONFIGURED", message: "Le code réseau SasPay correspondant doit être ajouté aux secrets Supabase après consultation de GET /pricing/my-rates/." }, 503);

  const rawPhone = String(body.phone || "").replace(/[\s().-]/g, "");
  const digits = rawPhone.replace(/\D/g, "");
  const localPhone = digits.startsWith("228") ? digits.slice(3) : digits;
  if (!/^\d{8}$/.test(localPhone)) return reply({ error: "INVALID_PHONE", message: "Entre un numéro togolais valide à 8 chiffres." }, 400);
  const phone = "+228" + localPhone;
  const fullName = String(body.customer_name || user.user_metadata?.display_name || user.email?.split("@")[0] || "Client WINNER").trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  const firstName = parts.shift() || "Client";
  const lastName = parts.join(" ") || "WINNER";
  const email = String(body.customer_email || user.email || "").trim().toLowerCase();
  if (!email.includes("@")) return reply({ error: "CUSTOMER_EMAIL_REQUIRED" }, 400);

  const admin = createClient(supabaseUrl, serviceKey);
  let amountMinor = 0;
  let metadata: Record<string, unknown> = {};
  let description = "";
  if (purpose === "credit_purchase") {
    const credits = Number(body.credits);
    if (!Number.isSafeInteger(credits) || credits < 10 || credits > 100000) return reply({ error: "INVALID_CREDITS" }, 400);
    amountMinor = credits * 5000;
    metadata = { credits };
    description = "Achat de " + credits + " crédits WINNER";
  } else {
    const { data: plan } = await admin.from("subscription_plans")
      .select("id,name,price_minor,included_credits,is_active,currency")
      .eq("id", String(body.plan_id || "")).eq("is_active", true).maybeSingle();
    if (!plan) return reply({ error: "PLAN_NOT_AVAILABLE" }, 400);
    if (plan.currency && String(plan.currency).trim() !== "XOF") return reply({ error: "PLAN_CURRENCY_NOT_SUPPORTED" }, 422);
    amountMinor = Number(plan.price_minor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return reply({ error: "INVALID_PLAN_AMOUNT" }, 400);
    metadata = { plan_id: plan.id, included_credits: plan.included_credits };
    description = "Abonnement " + plan.name + " WINNER";
  }

  let amount: string;
  try { amount = amountDecimal(amountMinor); } catch { return reply({ error: "INVALID_AMOUNT" }, 400); }
  const idempotencyKey = String(body.idempotency_key || crypto.randomUUID());
  if (idempotencyKey.length < 12 || idempotencyKey.length > 128) return reply({ error: "INVALID_IDEMPOTENCY_KEY" }, 400);

  const { data: existing } = await admin.from("payment_transactions")
    .select("id,status,provider_reference,metadata")
    .eq("idempotency_key", idempotencyKey).maybeSingle();
  if (existing) {
    if (existing.status === "succeeded" || existing.status === "pending") {
      return reply({ ok: true, payment_id: existing.id, status: existing.status, duplicate: true, checkout_url: existing.metadata?.checkout_url || null });
    }
    return reply({ error: "IDEMPOTENCY_CONFLICT", message: "Cette intention de paiement existe déjà. Vérifie son état avant de recommencer." }, 409);
  }

  const localId = crypto.randomUUID();
  const { error: insertError } = await admin.from("payment_transactions").insert({
    id: localId,
    user_id: user.id,
    provider: "saspay_softpay",
    amount_minor: amountMinor,
    currency: "XOF",
    status: "initiated",
    purpose,
    idempotency_key: idempotencyKey,
    metadata: { ...metadata, country, network_alias: alias, phone_last4: localPhone.slice(-4), expected_amount: amount, fee_charge_mode: "ADD_ON" }
  });
  if (insertError) return reply({ error: "PAYMENT_RECORD_FAILED", message: insertError.message }, 500);

  const requestBody = {
    amount,
    currency: "XOF",
    country,
    network,
    description,
    fee_charge_mode: "ADD_ON",
    customer: { email, first_name: firstName, last_name: lastName, phone },
    metadata: { winner_payment_id: localId, user_id: user.id, purpose, ...metadata }
  };

  let response: Response;
  try {
    response = await fetch(BASE + "/payments/softpay/", {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify(requestBody)
    });
  } catch {
    await admin.from("payment_transactions").update({ status: "failed" }).eq("id", localId);
    return reply({ error: "SASPAY_UNREACHABLE", message: "Impossible de joindre SasPay pour le moment." }, 502);
  }
  const result = await response.json().catch(() => ({}));
  const data = result?.data ?? result;
  if (!response.ok || result?.success === false) {
    await admin.from("payment_transactions").update({ status: "failed", metadata: { ...metadata, provider_error_code: response.status } }).eq("id", localId);
    return reply({ error: "SASPAY_PAYMENT_INIT_FAILED", message: apiError(response.status, result), provider_status: response.status }, response.status === 429 ? 429 : 502);
  }
  const providerId = data?.id == null ? "" : String(data.id);
  if (!providerId) {
    await admin.from("payment_transactions").update({ status: "failed" }).eq("id", localId);
    return reply({ error: "SASPAY_INVALID_RESPONSE", message: "SasPay n'a pas renvoyé l'identifiant du paiement." }, 502);
  }
  const checkoutUrl = data.checkout_url ? String(data.checkout_url) : null;
  const { error: updateError } = await admin.from("payment_transactions").update({
    provider_reference: providerId,
    status: "pending",
    metadata: { ...metadata, country, network_alias: alias, phone_last4: localPhone.slice(-4), expected_amount: amount, fee_charge_mode: "ADD_ON", checkout_url: checkoutUrl, saspay_status: data.status || "PENDING" }
  }).eq("id", localId);
  if (updateError) return reply({ error: "PAYMENT_SAVE_FAILED" }, 500);

  return reply({
    ok: true,
    payment_id: localId,
    status: "pending",
    checkout_url: checkoutUrl,
    message: checkoutUrl
      ? "Le paiement a été initialisé. Ouvre la page de paiement SasPay pour le terminer."
      : "Demande SasPay envoyée. Confirme le paiement sur ton téléphone ; WINNER vérifiera ensuite le résultat."
  });
});
