# WINNER — Configuration du webhook Eroq

## Endpoint de réception

`https://tppszuwflagnsnbrhbnn.supabase.co/functions/v1/eroq-webhook`

La fonction Edge `eroq-webhook` est déployée sur le projet Supabase WINNER. Elle vérifie la signature HMAC `eroq-signature`, retrouve la tâche fournisseur, récupère le média, l'enregistre dans le bucket privé `winner-creations`, crée `generation_assets` puis finalise ou restitue les crédits WINNER.

## Configuration dans Eroq

Dans le tableau de bord développeur Eroq, créer un endpoint webhook avec l'URL ci-dessus et s'abonner aux événements :
- `video.generation.succeeded`
- `video.generation.failed`
- `music.generation.succeeded`
- `music.generation.failed`
- `image.generation.succeeded`
- `image.generation.failed` (si disponibles sur le compte)

Copier le secret de signature affiché à la création. Il ne faut pas le publier dans le dépôt GitHub.

## Secret Supabase à ajouter

Dans Supabase > Project Settings > Edge Functions > Secrets, ajouter :

- Nom : `EROQ_WEBHOOK_SECRET`
- Valeur : le secret de signature fourni par Eroq

La clé `EROQ_API_KEY` doit déjà être configurée. Ne jamais mettre ces secrets dans le frontend.

## Vérification

Envoyer l'événement de test depuis le tableau de bord Eroq. Une signature incorrecte doit recevoir HTTP 401. Une notification valide reçoit rapidement HTTP 200; le traitement du média s'effectue ensuite en arrière-plan. La vérification périodique déjà présente dans WINNER reste active comme filet de sécurité.
