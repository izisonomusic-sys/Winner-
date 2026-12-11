import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

function baseFor(key:string){if(!key.startsWith("sk_live_"))throw new Error("SASPAY_LIVE_KEY_REQUIRED");return "https://api.saspay.me/api/v1";}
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

async function verify(admin: any, payment: any, key: string, base:string) {
  const response = await fetch(base + "/payments/" + encodeURIComponent(payment.provider_reference) + "/verify/", {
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
  const expectedCurrency = String(payment.currency || "XOF").toUpperCase();
  if (cents(data?.net_amount) !== cents(fmt(Number(payment.amount_minor))) ||
      String(data?.currency || "").toUpperCase() !== expectedCurrency) {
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
      saspay_currency: expectedCurrency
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
    payload: { event, data: { id: providerId, winner_payment_id: String(data?.metadata?.winner_payment_id||"").slice(0,80), status: String(data?.status||""), error_code: String(data?.error_code||data?.code||data?.error?.code||"" ).slice(0,100), error_message: String(data?.error_message||data?.message||data?.reason||data?.error?.message||data?.error||"").slice(0,500), network: String(data?.network||""), country: String(data?.country||""), currency: String(data?.currency||"") } },
    received_at: new Date().toISOString()
  }, { onConflict: "provider,event_id" });
  if (logError) return reply({ error: "WEBHOOK_LOG_FAILED" }, 500);

  if (event !== "transaction.success" && event !== "transaction.failed") {
    return reply({ ok: true, received: true, ignored: true });
  }

  let payment: any = null;
  const localPaymentId = String(data?.metadata?.winner_payment_id || "");
  if (localPaymentId) {
    const byLocalId = await admin.from("payment_transactions").select("*")
      .eq("id", localPaymentId).eq("provider", "saspay_softpay").maybeSingle();
    payment = byLocalId.data || null;
  }
  if (!payment) {
    for (let attempt = 0; attempt < 8 && !payment; attempt++) {
      const byReference = await admin.from("payment_transactions").select("*")
        .eq("provider", "saspay_softpay").eq("provider_reference", providerId).maybeSingle();
      payment = byReference.data || null;
      if (!payment && attempt < 7) await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  if (!payment) {
    await admin.from("payment_webhooks").update({ processing_error: "PAYMENT_REFERENCE_NOT_FOUND_AFTER_RETRY: " + providerId })
      .eq("provider","saspay").eq("event_id",eventId);
    return reply({ ok: true, received: true, ignored: true, reason: "PAYMENT_REFERENCE_NOT_FOUND" });
  }
  if (!payment.provider_reference) {
    const { error: refError } = await admin.from("payment_transactions")
      .update({ provider_reference: providerId }).eq("id", payment.id).is("provider_reference", null);
    if (refError) throw refError;
    payment.provider_reference = providerId;
  } else if (payment.provider_reference !== providerId) {
    await admin.from("payment_webhooks").update({ processing_error: "PROVIDER_REFERENCE_MISMATCH" })
      .eq("provider","saspay").eq("event_id",eventId);
    return reply({ error: "PROVIDER_REFERENCE_MISMATCH" }, 409);
  }

  try {
    const base = baseFor(apiKey);
    const outcome = await verify(admin, payment, apiKey, base);
    await admin.from("payment_webhooks").update({ processed_at: new Date().toISOString() })
      .eq("provider", "saspay").eq("event_id", eventId);
    return reply({ ok: true, received: true, ...outcome });
  } catch (error) {
    await admin.from("payment_webhooks").update({ processing_error: String(error) })
      .eq("provider", "saspay").eq("event_id", eventId);
    return reply({ error: "WEBHOOK_PROCESSING_FAILED" }, 500);
  }
});