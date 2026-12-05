import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const BASE = "https://api.saspay.me/api/v1";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
function cents(value: unknown): bigint | null {
  const s = String(value ?? "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}
async function fulfill(admin: any, payment: any) {
  const rpc = payment.purpose === "subscription" ? "fulfill_subscription_payment" : "fulfill_credit_purchase";
  const { data, error } = await admin.rpc(rpc, { p_payment_id: payment.id });
  if (error) throw new Error("FULFILLMENT_FAILED: " + error.message);
  return data;
}
async function verifyAndFulfill(admin: any, payment: any, apiKey: string) {
  if (!payment.provider_reference) throw new Error("SASPAY_REFERENCE_MISSING");
  const response = await fetch(BASE + "/payments/" + encodeURIComponent(payment.provider_reference) + "/verify/", {
    headers: { "Authorization": "Bearer " + apiKey }
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.success === false) {
    const msg = result?.error?.message || result?.error || result?.message || "Vérification SasPay impossible.";
    throw new Error("SASPAY_VERIFY_" + response.status + ": " + msg);
  }
  const data = result?.data ?? result;
  const status = String(data?.status || "").toUpperCase();
  if (status === "PENDING") {
    await admin.from("payment_transactions").update({ status: "pending", metadata: { ...(payment.metadata || {}), saspay_status: status } }).eq("id", payment.id);
    return { status, fulfilled: false };
  }
  if (status === "FAILED") {
    await admin.from("payment_transactions").update({ status: "failed", metadata: { ...(payment.metadata || {}), saspay_status: status } }).eq("id", payment.id);
    return { status, fulfilled: false };
  }
  if (status !== "SUCCESS") throw new Error("SASPAY_UNKNOWN_STATUS");
  const expected = cents(payment.amount_minor == null ? null : (BigInt(payment.amount_minor).toString().slice(0, -2) + "." + BigInt(payment.amount_minor).toString().slice(-2)));
  const received = cents(data?.net_amount);
  const currency = String(data?.currency || "").toUpperCase();
  if (expected === null || received === null || received !== expected || currency !== "XOF") {
    throw new Error("SASPAY_AMOUNT_OR_CURRENCY_MISMATCH");
  }
  const { error: updateError } = await admin.from("payment_transactions").update({
    status: "succeeded",
    confirmed_at: new Date().toISOString(),
    metadata: { ...(payment.metadata || {}), saspay_status: status, saspay_net_amount: String(data.net_amount), saspay_charged: data.charged == null ? null : String(data.charged), saspay_currency: currency }
  }).eq("id", payment.id);
  if (updateError) throw new Error("PAYMENT_UPDATE_FAILED");
  const fresh = { ...payment, status: "succeeded" };
  const fulfillment = await fulfill(admin, fresh);
  return { status, fulfilled: true, fulfillment };
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  const apiKey = Deno.env.get("SASPAY_API_KEY");
  if (!apiKey) return reply({ error: "SASPAY_NOT_CONFIGURED" }, 503);
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!, service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return reply({ error: "AUTH_REQUIRED" }, 401);
  const body = await req.json().catch(() => null);
  const localId = String(body?.payment_id || "");
  if (!localId) return reply({ error: "PAYMENT_ID_REQUIRED" }, 400);
  const admin = createClient(url, service);
  const { data: payment, error } = await admin.from("payment_transactions").select("*").eq("id", localId).eq("user_id", user.id).eq("provider", "saspay_softpay").maybeSingle();
  if (error || !payment) return reply({ error: "PAYMENT_NOT_FOUND" }, 404);
  if (payment.status === "succeeded") {
    try { return reply({ ok: true, payment_id: localId, ...(await fulfill(admin, payment)), status: "SUCCESS", fulfilled: true }); }
    catch (e) { return reply({ error: "FULFILLMENT_FAILED", message: String(e) }, 500); }
  }
  try {
    const outcome = await verifyAndFulfill(admin, payment, apiKey);
    return reply({ ok: true, payment_id: localId, ...outcome });
  } catch (e) {
    const msg = String(e);
    if (msg.includes("SASPAY_VERIFY_401")) return reply({ error: "SASPAY_AUTH_FAILED", message: "La clé SasPay est invalide ou expirée." }, 401);
    if (msg.includes("SASPAY_VERIFY_403")) return reply({ error: "SASPAY_FORBIDDEN", message: "SasPay refuse l'accès à cette transaction." }, 403);
    if (msg.includes("SASPAY_VERIFY_404")) return reply({ error: "SASPAY_PAYMENT_NOT_FOUND" }, 404);
    if (msg.includes("SASPAY_VERIFY_409")) return reply({ error: "SASPAY_CONFLICT", message: "Conflit SasPay ; vérifie la transaction avant de réessayer." }, 409);
    if (msg.includes("SASPAY_VERIFY_422")) return reply({ error: "SASPAY_UNPROCESSABLE", message: "SasPay ne peut pas vérifier cette transaction dans son état actuel." }, 422);
    if (msg.includes("SASPAY_VERIFY_429")) return reply({ error: "SASPAY_RATE_LIMIT", message: "Trop de vérifications. Attends avant de réessayer." }, 429);
    return reply({ error: "SASPAY_VERIFICATION_FAILED", message: msg }, 502);
  }
});
