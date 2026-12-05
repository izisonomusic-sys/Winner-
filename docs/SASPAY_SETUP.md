# Configuration SasPay pour WINNER

Le frontend et les Edge Functions utilisent SasPay SoftPay. Aucun secret ne doit être ajouté au dépôt Git ni au frontend.

## Secrets Supabase

Dans Supabase → Project Settings → Edge Functions → Secrets, ajouter :

- `SASPAY_API_KEY` : clé serveur SasPay (`sk_test_` en sandbox, `sk_live_` en production).
- `SASPAY_WEBHOOK_SECRET` : secret de signature affiché une seule fois lors de la création du webhook SasPay.
- `APP_URL` : `https://winner-ax2o.onrender.com`.
Aucun code réseau ne doit être ajouté manuellement dans les secrets. Le backend doit les lire depuis `GET /pricing/my-rates/` selon le pays et le moyen de paiement sélectionnés. La liste des pays vient de `GET /countries/` (public).

## Lire les codes réseau

Depuis un environnement sécurisé, exécuter :

```bash
curl https://api.saspay.me/api/v1/pricing/my-rates/ \
  -H "Authorization: Bearer $SASPAY_API_KEY"
```

Ne jamais coller la clé API dans un ticket, un chat ou le dépôt. Seuls les codes réseau renvoyés pour le pays TG doivent être copiés dans les deux secrets réseau correspondants.

## Webhook SasPay

Créer le webhook dans le tableau de bord SasPay, puis renseigner cette URL :

`https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/saspay-webhook`

Activer au minimum l'événement `transaction.success` et le test `webhook.test`. Copier le `signing_secret` dans `SASPAY_WEBHOOK_SECRET` immédiatement après création.

Le webhook vérifie `X-Webhook-Timestamp` (fenêtre de 300 secondes), la signature HMAC-SHA256 sur le corps brut et la transaction côté API. Le crédit ou l'abonnement est livré uniquement après statut `SUCCESS`, avec contrôle d'idempotence côté base.

## Endpoints Supabase

- Création : `POST https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/saspay-create-payment`
- Vérification : `POST https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/saspay-verify-payment`
- Webhook : `POST https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/saspay-webhook`

## Paiement et frais

WINNER envoie des montants décimaux sous forme de chaînes, en XOF, avec `fee_charge_mode: ADD_ON`. Le montant affiché dans le portefeuille est donc le montant de base ; des frais peuvent s'ajouter. Les valeurs `charged` et `net_amount` sont conservées dans les métadonnées de la transaction après vérification.

Les fonctions de création et de vérification acceptent une clé serveur `sk_test_` ou `sk_live_`. Utiliser `sk_test_` pour les essais et `sk_live_` uniquement pour la production après validation complète en sandbox.
