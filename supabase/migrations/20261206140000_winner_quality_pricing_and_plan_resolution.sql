-- Final quality-aware pricing rules, mirrored from the applied Supabase migration.
create or replace function public.quote_generation_credits(
  p_model_id uuid,
  p_duration_seconds integer default 1,
  p_resolution text default '720p'
)
returns table(price_minor bigint,credits bigint,pricing_unit text)
language plpgsql
stable
set search_path=public,pg_temp
as $function$
declare
 v_modality public.model_modality; v_unit text; v_unit_quantity numeric;
 v_provider_cost numeric; v_reserve numeric; v_operational numeric;
 v_margin numeric; v_fee numeric; v_base numeric; v_total numeric;
 v_price bigint; v_pricing_resolution text; v_floor numeric:=0;
 v_resolution_surcharge numeric:=0;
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
 if v_unit='second' then v_base:=v_provider_cost*greatest(1,p_duration_seconds)/v_unit_quantity;
 elsif v_unit='30_seconds' then v_base:=v_provider_cost*ceil(greatest(1,p_duration_seconds)::numeric/30)/v_unit_quantity;
 elsif v_unit='100_characters' then v_base:=v_provider_cost*ceil(greatest(1,p_duration_seconds)::numeric/100)/v_unit_quantity;
 else v_base:=v_provider_cost/v_unit_quantity;
 end if;
 v_total:=(v_base*(1+(v_reserve/100))+v_operational+v_margin)/(1-(v_fee/100));
 if v_modality='music' then
  v_floor:=case when p_duration_seconds<=120 then 500 when p_duration_seconds<=180 then 750
   when p_duration_seconds<=240 then 1000 else 1250 end;
 elsif v_modality='video' then
  v_floor:=500+(ceil(greatest(0,p_duration_seconds-5)::numeric/5)*250);
 elsif v_modality='image' then
  v_floor:=case p_resolution when '1080p' then 1000 when '720p' then 750 else 500 end;
 end if;
 if v_pricing_resolution='any' and p_resolution in ('720p','1080p') and v_modality='video' then
  v_resolution_surcharge:=case p_resolution when '720p' then 250 else 500 end;
 end if;
 v_total:=greatest(v_total,v_floor)+v_resolution_surcharge;
 v_price:=(ceil(v_total/50)*50)::bigint;
 return query select v_price,ceil(v_price::numeric/50)::bigint,v_unit;
end;
$function$;

update public.model_pricing mp set target_margin_minor=500
from public.ai_models m where m.id=mp.model_id and m.modality='music' and mp.is_active=true;

update public.subscription_plans
set features=jsonb_set(
  jsonb_set(coalesce(features,'{}'::jsonb),'{max_video_resolution}','"1080p"'::jsonb,true),
  '{description}',
  to_jsonb(case code
    when 'creator' then 'Modèles standards sélectionnés, résolutions jusqu’à 1080p selon le modèle.'
    when 'pro' then 'Modèles avancés sélectionnés, résolutions jusqu’à 1080p selon le modèle et vidéos jusqu’à 3 minutes.'
    else coalesce(features->>'description','')
  end),
  true
)
where code in ('creator','pro');
