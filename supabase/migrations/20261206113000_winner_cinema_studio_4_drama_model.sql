-- Add a premium cinematic/drama model to the WINNER Higgsfield catalog.
insert into public.ai_models(
  provider_id,code,name,modality,description,capabilities,status,is_featured,api_provider_model,minimum_plan
)
select
  p.id,
  'higgsfield_cinema_studio_4',
  'Cinema Studio 4.0 · Drame cinématographique',
  'video'::public.model_modality,
  'Génération vidéo cinématographique avec direction automatique des scènes, caméra, éclairage, rythme et audio natif. Clips de 4 à 30 secondes.',
  jsonb_build_object(
    'prompt',true,
    'duration',true,
    'resolution',true,
    'resolutions',jsonb_build_array('480p','720p'),
    'minimum_plan','creator',
    'min_duration_seconds',4,
    'max_duration_seconds',30,
    'cinematic',true,
    'drama_genre',true,
    'generate_audio',true,
    'supports_image_reference',false,
    'supports_video_reference',false
  ),
  'active'::public.provider_status,
  true,
  'higgsfield/cinema-studio/4.0',
  'creator'
from public.ai_providers p
where p.code='higgsfield'
on conflict(code) do update set
  provider_id=excluded.provider_id,
  name=excluded.name,
  modality=excluded.modality,
  description=excluded.description,
  capabilities=excluded.capabilities,
  status='active'::public.provider_status,
  is_featured=true,
  api_provider_model=excluded.api_provider_model,
  minimum_plan=excluded.minimum_plan,
  updated_at=now();

-- Conservative XOF estimates from the published API rate range, using USD/XOF 600.
-- 480p uses the lower published rate; 720p uses the upper published rate to protect margin.
insert into public.model_pricing(
  model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
  target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,
  valid_from,is_active,resolution
)
select m.id,1,'XOF',125,20,50,1000,3,100,'second',1,now(),true,'480p'
from public.ai_models m where m.code='higgsfield_cinema_studio_4'
on conflict(model_id,version) do update set
  currency=excluded.currency,provider_cost_minor=excluded.provider_cost_minor,
  reserve_percent=excluded.reserve_percent,operational_cost_minor=excluded.operational_cost_minor,
  target_margin_minor=excluded.target_margin_minor,payment_fee_percent=excluded.payment_fee_percent,
  customer_price_minor=excluded.customer_price_minor,unit=excluded.unit,unit_quantity=excluded.unit_quantity,
  valid_from=excluded.valid_from,valid_until=null,is_active=true,resolution=excluded.resolution;

insert into public.model_pricing(
  model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
  target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,
  valid_from,is_active,resolution
)
select m.id,2,'XOF',280,20,50,1000,3,100,'second',1,now(),true,'720p'
from public.ai_models m where m.code='higgsfield_cinema_studio_4'
on conflict(model_id,version) do update set
  currency=excluded.currency,provider_cost_minor=excluded.provider_cost_minor,
  reserve_percent=excluded.reserve_percent,operational_cost_minor=excluded.operational_cost_minor,
  target_margin_minor=excluded.target_margin_minor,payment_fee_percent=excluded.payment_fee_percent,
  customer_price_minor=excluded.customer_price_minor,unit=excluded.unit,unit_quantity=excluded.unit_quantity,
  valid_from=excluded.valid_from,valid_until=null,is_active=true,resolution=excluded.resolution;
