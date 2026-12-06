# SasPay multi-country configuration for WINNER

The Edge Functions keep all SasPay credentials server-side. Never put these values in the frontend or commit them to Git.

## Required existing secrets

- `SASPAY_API_KEY`
- `SASPAY_WEBHOOK_SECRET`
- `SASPAY_BASE_URL` (optional; test keys default to the SasPay sandbox host, live keys default to production)
- Existing Togo network codes: `SASPAY_NETWORK_TG_MTN`, `SASPAY_NETWORK_TG_MOOV`

## Additional network secrets

For each country/operator enabled on the WINNER merchant account, add the matching secret in Supabase Edge Function secrets. The value must be the exact network/provider code supplied by SasPay in the merchant's `/pricing/my-rates/` response or merchant dashboard. Do not guess these values.

| Country | Operator | Secret name |
|---|---|---|
| BJ | MTN MoMo | `SASPAY_NETWORK_BJ_MTN_MOMO` |
| BJ | Moov Money | `SASPAY_NETWORK_BJ_MOOV_MONEY` |
| BJ | Celtiis Cash | `SASPAY_NETWORK_BJ_CELTIIS_CASH` |
| CI | Orange Money | `SASPAY_NETWORK_CI_ORANGE_MONEY` |
| CI | MTN MoMo | `SASPAY_NETWORK_CI_MTN_MOMO` |
| CI | Wave | `SASPAY_NETWORK_CI_WAVE` |
| CI | Moov Money | `SASPAY_NETWORK_CI_MOOV_MONEY` |
| SN | Orange Money | `SASPAY_NETWORK_SN_ORANGE_MONEY` |
| SN | Wave | `SASPAY_NETWORK_SN_WAVE` |
| SN | YAS | `SASPAY_NETWORK_SN_YAS` |
| BF | Orange Money | `SASPAY_NETWORK_BF_ORANGE_MONEY` |
| BF | Moov Money | `SASPAY_NETWORK_BF_MOOV_MONEY` |
| CM | MTN MoMo | `SASPAY_NETWORK_CM_MTN_MOMO` |
| CM | Orange Money | `SASPAY_NETWORK_CM_ORANGE_MONEY` |

The catalog function only displays methods whose matching secret is configured. The create-payment function independently checks the same secret before sending a payment request.

## Important

- Country selection and phone validation are implemented for TG (+228, 8 digits), BJ (+229, 8), CI (+225, 10), SN (+221, 9), BF (+226, 8), and CM (+237, 9).
- Only countries and operators enabled for the merchant account should be configured.
- Test keys must use the sandbox host. The Edge Functions block a test key paired with the production host.
- Credit/subscription fulfillment remains server-side and occurs only after SasPay verification returns `SUCCESS` with the expected XOF amount.
- Do not test by paying from a real wallet until the merchant's sandbox/live environment and network codes have been confirmed.
