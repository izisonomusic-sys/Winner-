insert into public.ai_providers(code,name,status,supports_webhooks,documentation_url)
values
 ('higgsfield','Higgsfield','testing',true,'https://higgsfield.ai/'),
 ('fal','fal.ai','testing',true,'https://fal.ai/'),
 ('stability','Stability AI','testing',false,'https://platform.stability.ai/'),
 ('ace_step','ACE-Step self-hosted','testing',false,'https://github.com/ace-step/ACE-Step')
on conflict(code) do update set name=excluded.name,documentation_url=excluded.documentation_url;
with provider_map as (select id,code from public.ai_providers where code in ('higgsfield','fal','stability','ace_step')),
models(provider_code,code,name,modality,description,capabilities) as (
 values
 ('higgsfield','wan_3','Wan 3.0','video','Modèle vidéo économique à valider via API','{"duration":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','kling_4_flash','Kling 4.0 Flash','video','Génération vidéo rapide à valider via API','{"duration":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','seedance_2','Seedance 2.0','video','Génération vidéo avancée à valider via API','{"duration":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','seedance_25','Seedance 2.5','video','Génération vidéo avancée à valider via API','{"duration":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','kling_4','Kling 4.0','video','Génération vidéo premium à valider via API','{"duration":true,"aspect_ratio":true}'::jsonb),
 ('fal','flux_schnell','FLUX Schnell','image','Génération image économique à valider','{"prompt":true}'::jsonb),
 ('fal','nano_banana_2','Nano Banana 2','image','Génération et édition image à valider','{"prompt":true,"image_input":true}'::jsonb),
 ('stability','stable_audio','Stable Audio','music','Génération audio via API à valider','{"prompt":true,"audio":true}'::jsonb),
 ('ace_step','ace_step_music','ACE-Step','music','Modèle musical open source à héberger et tester','{"prompt":true,"audio":true}'::jsonb)
)
insert into public.ai_models(provider_id,code,name,modality,description,capabilities,status)
select p.id,m.code,m.name,m.modality::public.model_modality,m.description,m.capabilities,'testing'
from models m join provider_map p on p.code=m.provider_code
on conflict(code) do update set name=excluded.name,description=excluded.description,capabilities=excluded.capabilities,status='testing';
