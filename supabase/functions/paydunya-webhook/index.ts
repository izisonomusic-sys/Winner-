import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(async () => new Response(JSON.stringify({ ok: true, ignored: true, message: "Les webhooks PayDunya sont désactivés. Les anciennes transactions restent dans l'historique." }), { status: 200, headers: { "Content-Type": "application/json" } }));
