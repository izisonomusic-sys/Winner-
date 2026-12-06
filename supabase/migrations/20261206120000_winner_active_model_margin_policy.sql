-- Enforce a positive target margin for every active generation price.
-- Video: 1,000 XOF contribution target per generation.
-- Images and speech/audio: 200 XOF contribution target per generation.
update public.model_pricing mp
set target_margin_minor=1000
from public.ai_models m
where m.id=mp.model_id
  and m.modality='video'
  and mp.is_active=true;

update public.model_pricing mp
set target_margin_minor=200
from public.ai_models m
where m.id=mp.model_id
  and m.modality in ('image','audio')
  and mp.is_active=true;
