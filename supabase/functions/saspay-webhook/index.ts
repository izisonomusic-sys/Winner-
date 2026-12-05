import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = (Deno.env.get("SASPAY_BASE_URL") || "https://api.saspay.me/api/v1").replace(/\/+$/, "");
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function valid(raw: Uint8Array, sig: string, ts: string, secret: string) {
  if (!/^\d+$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > 300 || !/^[a-f0-9]{64}$/.test(sig)) return false;
  const prefix = new TextEncoder().encode(ts + ".");
  const message = new Uint8Array(prefix.length + raw.length);
  message.set(prefix);
  message.set(raw, prefix.length);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  return equal([...digest].map(x => x.toString(16).padStart(2, "0")).join(""), sig);
}

function cents(v: unknown): bigint | null {
  const s = String(v ?? "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  return BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
}
function fmt(v: number) {
  const n = BigInt(v);
  return (n / 100n).toString() + "." + (n % 100n).toString().padStart(2, "0");
}

async function verify(admin: any, payment: any, key: string) {
  const response = await fetch(BASE + "/payments/" + encodeURIComponent(payment.provider_reference) + "/verify/", {
    headers: { Authorization: "Bearer " + key }
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result?.success === false) throw new Error("SASPAY_VERIFY_" + response.status);
  const data = result?.data ?? result;
  const status = String(data?.status || "").toUpperCase();

  if (status === "PENDING" || status === "FAILED") {
    await admin.from("payment_transactions").update({
      status: status.toLowerCase(),
      metadata: { ...(payment.metadata || {}), saspay_status: status }
    }).eq("id", payment.id);
    return { status, fulfilled: false };
  }
  if (status !== "SUCCESS") throw new Error("SASPAY_UNKNOWN_STATUS");
  if (cents(data?.net_amount) !== cents(fmt(Number(payment.amount_minor))) ||
      String(data?.currency || "").toUpperCase() !== "XOF") {
    throw new Error("SASPAY_AMOUNT_OR_CURRENCY_MISMATCH");
  }

  const { error } = await admin.from("payment_transactions").update({
    status: "succeeded",
    confirmed_at: new Date().toISOString(),
    metadata: {
      ...(payment.metadata || {}),
      saspay_status: status,
      saspay_net_amount: String(data.net_amount),
      saspay_charged: data.charged == null ? null : String(data.charged),
      saspay_currency: "XOF"
    }
  }).eq("id", payment.id);
  if (error) throw error;

  const rpc = payment.purpose === "subscription" ? "fulfill_subscription_payment" : "fulfill_credit_purchase";
  const fulfilled = await admin.rpc(rpc, { p_payment_id: payment.id });
  if (fulfilled.error) throw fulfilled.error;
  return { status, fulfilled: true };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "METHOD_NOT_ALLOWED" }, 405);

  // Read the raw body first. SasPay's dashboard sends a validation POST
  // before a signing secret may have been configured.
  const raw = new Uint8Array(await req.arrayBuffer());
  let payload: any;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return reply({ error: "INVALID_JSON" }, 400);
  }

  const event = String(req.headers.get("X-Webhook-Event") || payload?.event || "");
  const data = payload?.data || {};
  const providerId = data?.id == null ? "" : String(data.id);

  // A validation ping cannot credit an account. Acknowledge it without
  // requiring production secrets so the dashboard can verify the URL.
  if (event === "webhook.test" || !providerId) {
    return reply({ ok: true, test: event === "webhook.test", received: true });
  }

  const secret = Deno.env.get("SASPAY_WEBHOOK_SECRET");
  const apiKey = Deno.env.get("SASPAY_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !apiKey || !supabaseUrl || !serviceKey) {
    return reply({ error: "WEBHOOK_NOT_CONFIGURED" }, 503);
  }

  const signature = req.headers.get("X-Webhook-Signature") || "";
  const timestamp = req.headers.get("X-Webhook-Timestamp") || "";
  if (!await valid(raw, signature, timestamp, secret)) {
    return reply({ error: "INVALID_WEBHOOK_SIGNATURE" }, 401);
  }

  const admin = createClient(supabaseUrl, serviceKey);
  const eventId = providerId + ":" + event;
  const { error: logError } = await admin.from("payment_webhooks").upsert({
    provider: "saspay",
    event_id: eventId,
    event_type: event,
    payload: { event, data: { id: providerId } },
    received_at: new Date().toISOString()
  }, { onConflict: "provider,event_id", ignoreDuplicates: true });
  if (logError) return reply({ error: "WEBHOOK_LOG_FAILED" }, 500);

  if (event !== "transaction.success") {
    return reply({ ok: true, received: true, ignored: true });
  }

  const { data: payment, error } = await admin.from("payment_transactions")
    .select("*")
    .eq("provider", "saspay_softpay")
    .eq("provider_reference", providerId)
    .maybeSingle();

  if (error || !payment) return reply({ ok: true, received: true, ignored: true });

  try {
    const outcome = await verify(admin, payment, apiKey);
    await admin.from("payment_webhooks").update({ processed_at: new Date().toISOString() })
      .eq("provider", "saspay").eq("event_id", eventId);
    return reply({ ok: true, received: true, ...outcome });
  } catch (error) {
    await admin.from("payment_webhooks").update({ processing_error: String(error) })
      .eq("provider", "saspay").eq("event_id", eventId);
    return reply({ error: "WEBHOOK_PROCESSING_FAILED" }, 500);
  }
});