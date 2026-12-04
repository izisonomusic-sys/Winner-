-- Add Higgsfield image models, including the AI Influencer workflow used by Alixya.
with provider as (select id from public.ai_providers where code='higgsfield'),
models(code,name,modality,api_model,minimum_plan,description,capabilities) as (
 values
 ('higgsfield_ai_influencer','AI Influencer · Alixya','image','higgsfield/ai-influencer','free','Crée une fiche de personnage influenceur IA avec portrait et vue en pied.',jsonb_build_object('prompt',true,'max_chars',4000,'supports_image_reference',true,'max_reference_images',1,'supports_item_references',true,'fixed_aspect_ratio','16:9')),
 ('higgsfield_soul2','Soul 2 · Text to Image','image','higgsfield-ai/soul/v2/standard','free','Portraits et images mode photoréalistes Soul 2.',jsonb_build_object('prompt',true,'resolutions',jsonb_build_array('720p','1080p'),'supports_image_reference',false)),
 ('higgsfield_marketing_image','Marketing Studio Image','image','marketing-studio/image','free','Création et retouche de visuels publicitaires.',jsonb_build_object('prompt',true,'resolutions',jsonb_build_array('1k'),'supports_image_reference',true,'max_reference_images',16))
)
insert into public.ai_models(provider_id,code,name,modality,description,capabilities,status,is_featured,minimum_plan,api_provider_model)
select p.id,m.code,m.name,m.modality::public.model_modality,m.description,
       m.capabilities||jsonb_build_object('minimum_plan',m.minimum_plan),
       'active',true,m.minimum_plan,m.api_model
from provider p cross join models m
where not exists(select 1 from public.ai_models x where x.provider_id=p.id and x.code=m.code);

-- Supplier costs are converted to XOF using the documented Higgsfield API list prices.
-- AI Influencer: $0.05/sheet; Soul 2: $0.0032/image; Marketing Studio Image: $0.0162/image at 1K low.
with costs(code,cost) as (
 values ('higgsfield_ai_influencer',30),('higgsfield_soul2',2),('higgsfield_marketing_image',10)
)
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,
 operational_cost_minor,target_margin_minor,payment_fee_percent,customer_price_minor,unit,
 unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',c.cost,15,25,200,3,c.cost,'image',1,now(),true,'any'
from public.ai_models m join public.ai_providers p on p.id=m.provider_id
join costs c on c.code=m.code
where p.code='higgsfield'
and not exists(select 1 from public.model_pricing mp where mp.model_id=m.id and mp.is_active=true);
