# WINNER

AI creative platform for African creators and businesses.

## Stack
- React + TypeScript + Vite
- Supabase Auth, Postgres and Storage
- Render web service

## Development

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` and set the Supabase project URL and anon key.

## Supabase configuration

1. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Render.
2. In Supabase Authentication settings, disable **Confirm email** if you want email/password signup to create an immediately authenticated session. This is a deliberate product choice; enable confirmation later if account verification is required.
3. Email/password is the initial login method. Phone is stored as an optional profile contact in E.164 format. Phone-only login requires enabling Supabase Phone Auth and configuring an SMS provider; it is not enabled in the zero-budget MVP.
4. The single credit balance is `public.credit_wallets.balance`. Both subscription grants and purchased packs are posted to that wallet, while `credit_wallet_ledger` records the origin of each movement.

## Deployment

Render static site: build `npm install && npm run build`, publish `dist`.
