import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const BASE = "https://api.saspay.me/api/v1";
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function validSignature(raw: Uint8Array, signature: string, timestamp: string, secret: string): Promise<boolean> {
  if (!/^\d+$/.test(timestamp)) return false;
  const ts = Number(timestamp);
  if (!Number.isSafeInteger(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  if (!/^[a-f0-9]{64}$/.test(signature)) return false;
  const prefix = new TextEncoder().encode(timestamp + ".");
  const message = new Uint8Array(prefix.length + raw.length);
  message.set(prefix, 0); message.set(raw, prefix.length);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const expected = [...digest].map(x => x.toString(16).padStart(2, "0")).join("");
  return constantTimeEqual(expected, signature);
}
async function fulfill(admin: any, payment: any) {
  const rpc = payment.purpose === "subscription" ? "fulfill_subscription_payment" : "fulfill_credit_purchase";
  const { data, error } = await admin.rpc(rpc, { p_payment_id: payment.id });
  if (error) throw new Error(error.message);
  return data;
}
function cents(value: unknown): bigint | null {
  const s = String(value ?? "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}
async function verifyAndFulfill(admin: any, payment: any, apiKey: string) {
  const response = await fetch(BASE + "/payments/" + encodeURIComponent(payment.provider_reference) + "/verify/", { headers: { "Authorization": "Bearer " + apiKey } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.success === false) throw new Error("SASPAY_VERIFY_" + response.status);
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
  const rawMinor = BigInt(payment.amount_minor);
  const expected = cents((rawMinor / 100n).toString() + "." + (rawMinor % 100n).toString().padStart(2, "0"));
  if (cents(data?.net_amount) !== expected || String(data?.currency || "").toUpperCase() !== "XOF") throw new Error("SASPAY_AMOUNT_OR_CURRENCY_MISMATCH");
  const { error } = await admin.from("payment_transactions").update({ status: "succeeded", confirmed_at: new Date().toISOString(), metadata: { ...(payment.metadata || {}), saspay_status: status, saspay_net_amount: String(data.net_amount), saspay_charged: data.charged == null ? null : String(data.charged), saspay_currency: String(data.currency) } }).eq("id", payment.id);
  if (error) throw error;
  return { status, fulfilled: true, fulfillment: await fulfill(admin, { ...payment, status: "succeeded" }) };
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);
  const secret = Deno.env.get("SASPAY_WEBHOOK_SECRET");
  const apiKey = Deno.env.get("SASPAY_API_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !apiKey || !url || !service) return reply({ error: "WEBHOOK_NOT_CONFIGURED" }, 503);
  const raw = new Uint8Array(await req.arrayBuffer());
  const signature = req.headers.get("X-Webhook-Signature") || "";
  const timestamp = req.headers.get("X-Webhook-Timestamp") || "";
  if (!(await validSignature(raw, signature, timestamp, secret))) return reply({ error: "INVALID_WEBHOOK_SIGNATURE" }, 401);
  let payload: any;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return reply({ error: "INVALID_JSON" }, 400); }
  const event = String(req.headers.get("X-Webhook-Event") || payload?.event || "");
  const data = payload?.data || {};
  if (!event) return reply({ error: "EVENT_REQUIRED" }, 400);
  if (event === "webhook.test") return reply({ ok: true, test: true });
  const providerId = data?.id == null ? "" : String(data.id);
  if (!providerId) return reply({ ok: true, ignored: true });
  const admin = createClient(url, service);
  const eventId = providerId + ":" + event;
  const { error: logError } = await admin.from("payment_webhooks").upsert({
    provider: "saspay",
    event_id: eventId,
    event_type: event,
    payload: { event, data: { id: providerId } },
    received_at: new Date().toISOString()
  }, { onConflict: "provider,event_id", ignoreDuplicates: true });
  if (logError) return reply({ error: "WEBHOOK_LOG_FAILED" }, 500);
  if (event !== "transaction.success") return reply({ ok: true, received: true, ignored: true });
  const { data: payment, error } = await admin.from("payment_transactions").select("*").eq("provider", "saspay_softpay").eq("provider_reference", providerId).maybeSingle();
  if (error || !payment) return reply({ ok: true, received: true, ignored: true });
  try {
    const outcome = await verifyAndFulfill(admin, payment, apiKey);
    await admin.from("payment_webhooks").update({ processed_at: new Date().toISOString() }).eq("provider", "saspay").eq("event_id", eventId);
    return reply({ ok: true, received: true, ...outcome });
  } catch (e) {
    await admin.from("payment_webhooks").update({ processing_error: String(e) }).eq("provider", "saspay").eq("event_id", eventId);
    return reply({ error: "WEBHOOK_PROCESSING_FAILED" }, 500);
  }
});
