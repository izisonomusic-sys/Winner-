import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(async () => new Response(JSON.stringify({ error: "PAYDUNYA_DISABLED", message: "WINNER utilise désormais SasPay.me pour les nouveaux paiements." }), { status: 410, headers: { "Content-Type": "application/json" } }));
