create or replace function public.quote_generation_credits(p_model_id uuid,p_duration_seconds integer default 1,p_resolution text default '720p')
returns table(price_minor bigint,credits bigint,pricing_unit text)
language plpgsql stable set search_path=public,pg_temp as $$
declare
 v_modality public.model_modality;v_unit text;v_unit_quantity numeric;v_provider_cost numeric;
 v_reserve numeric;v_operational numeric;v_margin numeric;v_fee numeric;v_base numeric;v_total numeric;
 v_price bigint;v_resolution_surcharge bigint:=0;v_pricing_resolution text;
begin
 if p_resolution not in ('480p','720p','1080p','any') then raise exception 'Unsupported resolution';end if;
 select m.modality,mp.unit,mp.unit_quantity,mp.provider_cost_minor,mp.reserve_percent,
  mp.operational_cost_minor,mp.target_margin_minor,mp.payment_fee_percent,mp.resolution
 into v_modality,v_unit,v_unit_quantity,v_provider_cost,v_reserve,v_operational,v_margin,v_fee,v_pricing_resolution
 from public.model_pricing mp join public.ai_models m on m.id=mp.model_id
 where mp.model_id=p_model_id and mp.is_active=true and mp.valid_from<=now()
  and (mp.valid_until is null or mp.valid_until>now()) and (mp.resolution='any' or mp.resolution=p_resolution)
 order by (mp.resolution=p_resolution) desc,mp.valid_from desc limit 1;
 if not found then return;end if;
 if v_modality='video' and (p_duration_seconds<5 or p_duration_seconds>300) then raise exception 'Video duration must be between 5 and 300 seconds';end if;
 if v_unit='second' then v_base:=v_provider_cost*p_duration_seconds/v_unit_quantity;else v_base:=v_provider_cost/v_unit_quantity;end if;
 if v_modality='video' and p_duration_seconds>=180 then v_margin:=2000;end if;
 v_total:=(v_base*(1+(v_reserve/100))+v_operational+v_margin)/(1-(v_fee/100));
 v_price:=(ceil(v_total/50)*50)::bigint;
 if v_modality='video' and v_pricing_resolution='any' then
  if p_resolution='720p' then v_resolution_surcharge:=250;elsif p_resolution='1080p' then v_resolution_surcharge:=500;end if;
 end if;
 v_price:=v_price+v_resolution_surcharge;
 return query select v_price,ceil(v_price::numeric/50)::bigint,v_unit;
end; $$;

update public.model_pricing set is_active=false,valid_until=now()
where model_id=(select id from public.ai_models where code='genjutsu_restyle') and is_active=true;

insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
 target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,2,'XOF',193,15,100,1000,3,193,'second',1,now(),true,'480p'
from public.ai_models m where m.code='genjutsu_restyle';
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
 target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,3,'XOF',413,15,100,1000,3,413,'second',1,now(),true,'720p'
from public.ai_models m where m.code='genjutsu_restyle';
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
 target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,4,'XOF',988,15,100,1000,3,988,'second',1,now(),true,'1080p'
from public.ai_models m where m.code='genjutsu_restyle';
update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('resolutions',jsonb_build_array('480p','720p','1080p'))
where code='genjutsu_restyle';