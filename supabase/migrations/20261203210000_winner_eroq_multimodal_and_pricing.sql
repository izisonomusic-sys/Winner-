-- WINNER: Eroq multi-modality support and corrected subscription gate.
update public.ai_models
set minimum_plan='creator',
    capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('minimum_plan','creator')
where code='eroq_seedance_25';

with provider as (select id from public.ai_providers where code='eroq'),
models(code,name,modality,api_model,minimum_plan,description,capabilities) as (
 values
 ('eroq_image_uncensored','Eroq Uncensored','image','eroq-uncensored','free','Images photoréalistes Eroq.',jsonb_build_object('prompt',true)),
 ('eroq_image_phone','Eroq Phone Uncensored','image','eroq-phone-uncensored','free','Images optimisées pour les rendus mobiles.',jsonb_build_object('prompt',true)),
 ('eroq_image_krea2','Krea 2','image','eroq-krea2','free','Images photoréalistes Krea 2.',jsonb_build_object('prompt',true)),
 ('eroq_image_one','Eroq One','image','eroq-one','free','Images avec références et retouches par instruction.',jsonb_build_object('prompt',true,'image_input',true,'max_reference_images',10)),
 ('eroq_image_anima','Anima','image','eroq-anime','free','Illustrations et images stylisées.',jsonb_build_object('prompt',true)),
 ('eroq_image_flash','Flash Image','image','eroq-flash-image','free','Génération d’images rapide et polyvalente.',jsonb_build_object('prompt',true)),
 ('eroq_image_flux','Flux Image','image','eroq-flux-image','free','Images haute fidélité Flux.',jsonb_build_object('prompt',true)),
 ('eroq_image_gpt_sunburst','GPT Image 2.5 Sunburst','image','gpt-image-2-5-sunburst','creator','Images avancées GPT Image 2.5.',jsonb_build_object('prompt',true)),
 ('eroq_image_gpt_flare','GPT Image 2.5 Flare','image','gpt-image-2-5-flare','creator','Images expressives GPT Image 2.5.',jsonb_build_object('prompt',true)),
 ('eroq_image_nano_21','Nano Banana 2.1','image','nano-banana-2-1','creator','Génération d’images Nano Banana 2.1.',jsonb_build_object('prompt',true,'image_input',true)),
 ('eroq_image_seedream_5','Seedream 5.0 Pro','image','seedream-5-0-pro','creator','Images Seedream 5.0 Pro.',jsonb_build_object('prompt',true)),
 ('eroq_image_nano_pro','Nano Banana Pro','image','nano-banana-pro','creator','Images premium Nano Banana Pro.',jsonb_build_object('prompt',true,'image_input',true)),
 ('eroq_image_flux3','Flux 3 Image','image','flux-3-image','creator','Images Flux 3 haute fidélité.',jsonb_build_object('prompt',true)),
 ('eroq_image_grok2','Grok Imagine 2.0','image','grok-imagine-2-0','creator','Images Grok Imagine 2.0.',jsonb_build_object('prompt',true)),
 ('eroq_music_one','Eroq Music One','music','eroq-music-one','free','Chansons avec voix ou instrumentales, jusqu’à 4 minutes.',jsonb_build_object('prompt',true,'audio',true,'supports_lyrics',true,'max_duration_seconds',240)),
 ('eroq_voice_one','Eroq Voice One','audio','eroq-voice-one','free','Synthèse vocale expressive en MP3.',jsonb_build_object('audio',true,'max_chars',5000)),
 ('eroq_voice_turbo','Eroq Voice Turbo','audio','eroq-voice-turbo','free','Synthèse vocale rapide en MP3.',jsonb_build_object('audio',true,'max_chars',5000))
)
insert into public.ai_models(provider_id,code,name,modality,description,capabilities,status,is_featured,minimum_plan,api_provider_model)
select p.id,m.code,m.name,m.modality::public.model_modality,m.description,
       m.capabilities||jsonb_build_object('minimum_plan',m.minimum_plan),
       'active',false,m.minimum_plan,m.api_model
from provider p cross join models m
where not exists(select 1 from public.ai_models x where x.provider_id=p.id and x.code=m.code);

with costs(code,cost,unit,qty) as (
 values
 ('eroq_image_uncensored',60,'image',1),('eroq_image_phone',120,'image',1),
 ('eroq_image_krea2',60,'image',1),('eroq_image_one',60,'image',1),
 ('eroq_image_anima',60,'image',1),('eroq_image_flash',60,'image',1),
 ('eroq_image_flux',72,'image',1),('eroq_image_gpt_sunburst',186,'image',1),
 ('eroq_image_gpt_flare',186,'image',1),('eroq_image_nano_21',186,'image',1),
 ('eroq_image_seedream_5',216,'image',1),('eroq_image_nano_pro',744,'image',1),
 ('eroq_image_flux3',192,'image',1),('eroq_image_grok2',192,'image',1),
 ('eroq_music_one',18,'30_seconds',1),
 ('eroq_voice_one',18,'100_characters',1),('eroq_voice_turbo',12,'100_characters',1)
)
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,
 operational_cost_minor,target_margin_minor,payment_fee_percent,customer_price_minor,unit,
 unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',c.cost,15,25,200,3,c.cost,c.unit,c.qty,now(),true,'any'
from public.ai_models m join public.ai_providers p on p.id=m.provider_id
join costs c on c.code=m.code
where p.code='eroq'
and not exists(select 1 from public.model_pricing mp where mp.model_id=m.id and mp.is_active=true);

update public.model_pricing mp
set provider_cost_minor=174,customer_price_minor=174
from public.ai_models m join public.ai_providers p on p.id=m.provider_id
where mp.model_id=m.id and p.code='eroq' and m.code='eroq_motion_one'
and mp.is_active=true;

create or replace function public.quote_generation_credits(
 p_model_id uuid,p_duration_seconds integer default 1,p_resolution text default '720p'
) returns table(price_minor bigint,credits bigint,pricing_unit text)
language plpgsql stable set search_path=public,pg_temp as $$
declare
 v_modality public.model_modality; v_unit text; v_unit_quantity numeric;
 v_provider_cost numeric; v_reserve numeric; v_operational numeric;
 v_margin numeric; v_fee numeric; v_base numeric; v_total numeric;
 v_price bigint; v_pricing_resolution text;
begin
 if p_resolution not in ('480p','720p','1080p','any') then raise exception 'Unsupported resolution'; end if;
 select m.modality,mp.unit,mp.unit_quantity,mp.provider_cost_minor,mp.reserve_percent,
  mp.operational_cost_minor,mp.target_margin_minor,mp.payment_fee_percent,mp.resolution
 into v_modality,v_unit,v_unit_quantity,v_provider_cost,v_reserve,
  v_operational,v_margin,v_fee,v_pricing_resolution
 from public.model_pricing mp join public.ai_models m on m.id=mp.model_id
 where mp.model_id=p_model_id and mp.is_active=true and mp.valid_from<=now()
  and (mp.valid_until is null or mp.valid_until>now())
  and (mp.resolution='any' or mp.resolution=p_resolution)
 order by (mp.resolution=p_resolution) desc,mp.valid_from desc limit 1;
 if not found then return; end if;
 if v_modality='video' and (p_duration_seconds<5 or p_duration_seconds>300) then
  raise exception 'Video duration must be between 5 and 300 seconds';
 end if;
 if v_unit='second' then
  v_base:=v_provider_cost*p_duration_seconds/v_unit_quantity;
 elsif v_unit='30_seconds' then
  v_base:=v_provider_cost*ceil(greatest(1,p_duration_seconds)::numeric/30)/v_unit_quantity;
 elsif v_unit='100_characters' then
  v_base:=v_provider_cost*ceil(greatest(1,p_duration_seconds)::numeric/100)/v_unit_quantity;
 else
  v_base:=v_provider_cost/v_unit_quantity;
 end if;
 if v_modality='video' then v_margin:=case when p_resolution='1080p' then 1000 else 500 end;
 elsif v_modality='image' then v_margin:=200;
 elsif v_modality='music' then v_margin:=case when p_duration_seconds>120 then 500 else 200 end;
 end if;
 v_total:=(v_base*(1+(v_reserve/100))+v_operational+v_margin)/(1-(v_fee/100));
 v_price:=(ceil(v_total/50)*50)::bigint;
 return query select v_price,ceil(v_price::numeric/50)::bigint,v_unit;
end; $$;
