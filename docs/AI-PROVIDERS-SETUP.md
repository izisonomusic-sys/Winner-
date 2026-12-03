# WINNER — Fournisseurs de génération média

Dernière mise à jour : 2026-12-03

## Objectif

WINNER est un studio de génération d'images, de vidéos, de musique, de voix, de personnages virtuels et de publicités UGC. Les utilisateurs choisissent un modèle ; Supabase réserve les crédits, appelle le bon fournisseur, suit le job, stocke le média puis règle le portefeuille unique.

Les clés restent exclusivement dans Supabase Edge Function Secrets. Aucun secret dans le navigateur, dans une variable VITE_ ou dans Git.

## 1. Fournisseurs déjà retenus

### fal.ai — connecté
- Secret : `FAL_KEY`
- Rôle : image, vidéo, musique et audio.
- Catalogue WINNER déjà préparé : FLUX Schnell, Nano Banana 2/Pro, Z-Image Turbo, Wan 3.0, ACE-Step, MiniMax Music 2.6, Sonilo v1.1.
- État : catalogue enregistré ; vraie génération avec la clé dans Supabase encore à tester.

### Higgsfield API — compte API créé par le propriétaire
- Portail : https://open.higgsfield.ai/
- Catalogue : https://open.higgsfield.ai/explore
- Documentation : https://open.higgsfield.ai/quick-start
- Secret Supabase : `HIGGSFIELD_API_KEY`
- Valeur : clé complète telle que copiée depuis le tableau de bord (identifiant et secret ensemble).
- Base REST : `https://api.higgsfield.ai`
- Authentification : `Authorization: Key <KEY_ID:KEY_SECRET>`
- Un même compte/credential API donne accès aux modèles publiés dans le catalogue API, sans créer de comptes Kling, Seedance, Wan, PixVerse, LTX, Ideogram, Recraft, etc. séparément lorsque le modèle est effectivement listé dans le catalogue Higgsfield.
- Le solde API est séparé de l'abonnement/solde de l'application web Higgsfield. Les appels API sont facturés à l'usage et cessent lorsque le solde est épuisé.

#### Capacités Higgsfield à exposer dans WINNER
- Vidéo : Seedance, Kling, MAGI-2, Wan, MiniMax, PixVerse, LTX, Grok et modèles propriétaires disponibles au catalogue.
- Image : Soul 2, Soul Cinema, Nano Banana, Seedream, FLUX, Ideogram, Recraft, Grok Image et Marketing Studio Image selon le catalogue.
- Genjutsu Restyle : endpoint API documenté `POST /higgsfield/genjutsu/restyle/v1.0`. Il transforme le style/les personnages d'une vidéo en conservant son mouvement et son audio source. Il faut fournir la vidéo source et les références/preset attendus par son schéma.
- Genjutsu Motion Transfer : workflow API documenté séparément pour transférer le mouvement d'une vidéo source vers des personnages/références image. Ne pas le confondre avec Restyle ; vérifier l'endpoint et le schéma exacts de la page API avant activation.
- AI Influencer : endpoint API documenté `POST /higgsfield/ai-influencer`, produit une fiche personnage 2K. Prix catalogue observé : 0,05 USD par fiche, à revalider au moment de l'appel.
- Soul ID : API de création et de gestion de références d'identité (`/v1/custom-references`). Pour Soul 2, créer la référence avec `model_version: "v2"`, attendre le statut completed, puis utiliser le Soul ID comme `custom_reference_id` sur les générations compatibles.
- Marketing Studio : modèles dédiés à la création d'images publicitaires et de vidéos UGC. Le catalogue comprend aussi des workflows de produit, avatars et références publicitaires. Réutiliser le même avatar pour garder le visage cohérent d'une publicité à l'autre.

IMPORTANT : le code générique actuel de `generation-start` ne suffit pas pour tous ces workflows. Créer des adaptateurs spécifiques pour Genjutsu Restyle, Motion Transfer, AI Influencer, Soul ID et Marketing Studio. Un endpoint accepté ne signifie pas que le média est terminé : stocker request_id/status_url et gérer le polling selon le modèle.

## 2. Fournisseurs complémentaires recommandés

### ElevenLabs — priorité audio
- Compte : https://elevenlabs.io/
- API : https://elevenlabs.io/api
- Documentation : https://elevenlabs.io/docs/overview/intro
- Secret Supabase : `ELEVENLABS_API_KEY`
- Rôle : voix naturelles, narration, doublage, transcription, clonage/voix personnalisées, musique et effets sonores.
- Endpoints distincts : TTS, STT, musique (`POST /v1/music`), sound effects (`POST /v1/sound-generation`).
- Music API réservé aux comptes payants ; vérifier les droits spécifiques de la musique pour publicité et usages commerciaux.

### HeyGen — priorité avatars parlants
- Compte développeur : https://www.heygen.com/
- API : https://docs.heygen.com/
- Secret Supabase : `HEYGEN_API_KEY`
- Rôle : transformer une photo ou un avatar/digital twin en présentateur vidéo parlant, synchronisation labiale, gestes et narration.
- Avatar IV dispose d'une API annoncée en novembre 2026. Les tarifs API peuvent être élevés : configurer des prix client et un plafond avant activation.

### MakeUGC — option spécialisée publicités UGC
- Compte : https://makeugc.ai/
- Documentation API : https://makeugc.ai/docs/api/v2
- Secret Supabase : `MAKEUGC_API_KEY`
- Rôle : acteurs parlants, avatars personnalisés, vidéos de produit en main, bibliothèques de templates publicitaires, images et vidéos shoppables.
- L'API est annoncée comme incluse dans le plan Pro ; vérifier le prix/renouvellement du plan avant inscription. À tester seulement si les outils UGC de Higgsfield ne couvrent pas le besoin.

## 3. Ne pas ouvrir ces comptes tout de suite

- Kling API direct : doublon de Kling déjà accessible via Higgsfield. À envisager plus tard comme fournisseur de secours indépendant.
- Runway et Luma : fournisseurs vidéo supplémentaires ; attendre les tests Fal/Higgsfield et n'ajouter que si une différence qualité/coût est démontrée.
- Recraft et Ideogram : leurs modèles sont déjà présents dans le catalogue Higgsfield ; ne créer un compte direct que pour un besoin vectoriel/branding spécialisé ou une indépendance fournisseur.

## 4. Secrets Supabase

Dans Supabase Dashboard > Project Settings > Edge Functions > Secrets :
- `FAL_KEY`
- `HIGGSFIELD_API_KEY`
- `ELEVENLABS_API_KEY`
- `HEYGEN_API_KEY`
- `MAKEUGC_API_KEY` (facultatif, plan Pro requis selon la documentation)

Ne jamais demander à l'utilisateur de coller les secrets dans la conversation. Ne pas afficher ou journaliser les valeurs.

## 5. Conditions d'activation

Tout modèle nouvellement inscrit reste `testing` jusqu'à ce que :
1. le compte/API et le secret soient configurés ;
2. son endpoint et son schéma soient confirmés par la documentation officielle ;
3. ses entrées média soient correctement transmises (image, vidéo, audio, avatar, références) ;
4. son statut asynchrone soit suivi et son résultat téléchargé dans le stockage WINNER ;
5. le coût fournisseur et le prix utilisateur soient configurés ;
6. une génération contrôlée réussisse et le débit/remboursement des crédits soit validé.

Ne pas effectuer de recharge API ni de génération payante sans confirmation explicite. Ne pas promettre une disponibilité universelle : le catalogue et les modèles accessibles dépendent du compte, du pays, des limites et du solde du fournisseur.
