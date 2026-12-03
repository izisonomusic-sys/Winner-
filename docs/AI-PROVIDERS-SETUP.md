# WINNER — Plan de connexion des fournisseurs IA

Dernière mise à jour : 2026-12-03

## Architecture retenue

Le navigateur appelle uniquement les Supabase Edge Functions authentifiées.
Les Edge Functions :
1. authentifient l'utilisateur ;
2. vérifient le modèle et son fournisseur dans `ai_models` / `ai_providers` ;
3. réservent les crédits dans le portefeuille unique ;
4. appellent l'API fournisseur avec une clé stockée côté serveur ;
5. enregistrent l'identifiant externe dans `provider_jobs` ;
6. la fonction de statut récupère le résultat et règle les crédits.

Aucune clé fournisseur ne doit être placée dans le frontend, dans une variable `VITE_*`, dans Git ou dans les journaux.

## Fournisseurs et ordre d'intégration

### 1. fal.ai — déjà raccordé, validation réelle à terminer
- Secret Supabase : `FAL_KEY`
- Rôle : images, vidéo, musique.
- Modèles déjà inscrits : FLUX Schnell, Nano Banana 2/Pro, Z-Image Turbo, Wan 3.0, ACE-Step, MiniMax Music 2.6, Sonilo v1.1.
- État : catalogue actif ; il reste à valider une vraie génération avec le secret présent dans Supabase.

### 2. Higgsfield API — prochaine intégration
- Compte API : https://open.higgsfield.ai/
- Catalogue : https://open.higgsfield.ai/explore
- Documentation / démarrage : https://open.higgsfield.ai/quick-start
- Secret Supabase attendu : `HIGGSFIELD_API_KEY`
- Base REST : `https://api.higgsfield.ai`
- Authentification serveur : `Authorization: Key <credential complète copiée depuis le tableau de bord>`
- Soumission : `POST /<model-path>`
- Statut : `GET /requests/<request_id>/status` (ou l'URL `status_url` renvoyée par la soumission).
- Les requêtes sont asynchrones. Ne pas considérer une réponse acceptée comme un média terminé.
- La clé API et le solde API sont distincts d'un abonnement Higgsfield sur le site. Le fournisseur indique un rechargement initial minimum de 5 USD ; ne pas acheter de solde sans validation du propriétaire.
- Modèles déjà préinscrits dans la base WINNER : Kling 4.0, Seedance 2.0/2.5, MAGI-2, Genjutsu Restyle et Kling 4.0 Flash.
- Vérifier le schéma de chaque endpoint dans son API reference avant activation. En particulier, le payload de Genjutsu Restyle exige une vidéo source et un preset_id ; ce n'est pas un endpoint text-to-video générique.
- Ne pas marquer les modèles `active` avant clé configurée, payload vérifié, prix configuré et test réussi.

### 3. ElevenLabs — voix et audio
- Compte : https://elevenlabs.io/
- Documentation : https://elevenlabs.io/docs/overview/intro
- Secret Supabase attendu : `ELEVENLABS_API_KEY`
- Rôle : text-to-speech, voix, transcription, agents vocaux, musique et effets sonores.
- Prévoir des adaptateurs distincts par capacité (TTS, STT, musique, sound effects), car les endpoints et unités de facturation diffèrent.
- Vérifier les droits/licences associés à l'usage commercial de la musique avant de l'activer.

### 4. Google AI / Gemini — IA multimodale
- Console : https://aistudio.google.com/
- Documentation : https://ai.google.dev/gemini-api/docs
- Secret Supabase attendu : `GOOGLE_AI_API_KEY`
- Rôle prévu : compréhension multimodale, assistant et modèles Google disponibles par API.
- N'inscrire et n'activer que les modèles/endpoints réellement disponibles pour le compte et dont le prix est connu.

### 5. OpenAI API — images, texte et audio
- Console : https://platform.openai.com/
- Documentation : https://developers.openai.com/api/docs
- Secret Supabase attendu : `OPENAI_API_KEY`
- Rôle prévu : génération/édition d'images, aide à la rédaction de prompts, transcription et audio.
- Garder les coûts de chaque modèle et de chaque unité distincts.

### 6. Runway — fournisseur vidéo facultatif, phase suivante
- Console développeur : https://dev.runwayml.com/
- Documentation : https://docs.dev.runwayml.com/
- Secret Supabase attendu si activé : `RUNWAY_API_KEY`
- À connecter seulement si les tests démontrent une qualité, une fonction ou un coût qui complète réellement Fal et Higgsfield.

## Secrets Supabase à prévoir

Dans Supabase Dashboard > Project Settings > Edge Functions > Secrets :
- `FAL_KEY` (existant, à vérifier sans afficher sa valeur)
- `HIGGSFIELD_API_KEY`
- `ELEVENLABS_API_KEY`
- `GOOGLE_AI_API_KEY`
- `OPENAI_API_KEY`
- `RUNWAY_API_KEY` (facultatif, phase suivante)

Ne jamais transmettre ces valeurs dans une conversation ou un dépôt Git. Après ajout d'un secret, tester une requête non coûteuse si le fournisseur en propose une, puis une génération réelle contrôlée.

## Règles d'activation et de coût

Un fournisseur ou modèle reste en état `testing` tant que :
- les identifiants ne sont pas configurés dans Supabase ;
- le chemin API et le schéma d'entrée n'ont pas été vérifiés ;
- le prix fournisseur et le prix utilisateur ne sont pas enregistrés ;
- une soumission, un polling, le téléchargement du résultat et le règlement des crédits n'ont pas été testés.

Le catalogue peut contenir les modèles à venir en état `testing`, mais l'interface ne doit pas les proposer comme opérationnels.
Ne pas lancer automatiquement des générations payantes, ne pas recharger les soldes API et ne pas activer de renouvellement automatique.
