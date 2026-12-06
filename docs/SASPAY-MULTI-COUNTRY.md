# SasPay dynamic merchant catalogue in WINNER

SasPay credentials remain server-side in Supabase Edge Function secrets. Never place them in the browser or commit them to Git.

## Required secrets

- `SASPAY_API_KEY`: merchant API key.
- `SASPAY_WEBHOOK_SECRET`: webhook signature secret.
- `SASPAY_BASE_URL`: optional API base override. Sandbox calls must use the separate sandbox host; never send test requests to the production host.

## Dynamic catalogue flow

1. The authenticated WINNER frontend calls the Supabase Edge Function `saspay-catalog` whenever the selected country changes.
2. The Edge Function calls SasPay `GET /countries/` and `GET /pricing/my-rates/` using the merchant API key.
3. The function normalizes only the network codes actually returned by the merchant pricing response, including `otp_required`, `otp_instructions`, and currency metadata.
4. It synchronizes the result into the server-only tables `public.saspay_countries` and `public.saspay_payment_methods`.
5. The frontend receives only the available country/method labels and metadata. The exact network code is selected from the synchronized merchant catalogue.
6. `saspay-create-payment` re-reads the selected country and network from those server-only tables. It does not trust a client-supplied network code and does not invent operator codes.

The two catalogue tables have RLS enabled and no access for `anon` or `authenticated`; only the Edge Functions' service role can read or write them.

## OTP and hosted checkout

SasPay's `/pricing/my-rates/` metadata determines whether a network requires a pre-payment OTP and which instructions should be shown. WINNER asks for that OTP only when the selected merchant method requires it, and sends it to SasPay. The response's `checkout_url` is opened when provided; otherwise the user confirms the push on their phone.

## Country and phone validation

The server reads the country calling code and phone-format information from SasPay's country catalogue where supplied. Known West African country calling codes and lengths are only fallbacks for those country entries when the provider response omits the format fields. The server rejects countries or networks that are absent from the current merchant catalogue.

## Payment safety

- The server creates a pending transaction before requesting payment and sends an idempotency key.
- Credits and subscriptions are fulfilled only after server-side verification returns `SUCCESS` and the expected amount/currency matches.
- No real payment should be initiated during deployment verification.
- The public SasPay website lists country-level examples, but WINNER uses the merchant's own `/pricing/my-rates/` response as the source of truth; public availability does not mean that a method is enabled for this merchant.


## Coordonnées client et environnement de production

Le formulaire WINNER collecte une adresse email obligatoire pour les achats de crédits comme pour les abonnements. L'Edge Function transmet cette adresse dans `customer.email` avec le nom et le téléphone. Les demandes de paiement en production doivent utiliser une clé serveur `sk_live_` et l'hôte `https://api.saspay.me/api/v1`. Une clé `sk_test_` ne doit jamais être présentée comme un paiement réel. Aucun paiement n'est déclenché par le déploiement.
