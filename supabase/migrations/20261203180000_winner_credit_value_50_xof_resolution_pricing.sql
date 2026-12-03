-- WINNER pricing v2: one credit = 50 XOF, resolution surcharges for video only.
create or replace function public.quote_generation_credits(
  p_model_id uuid,
  p_duration_seconds integer default 1,
  p_resolution text default '720p'
)
returns table(price_minor bigint,credits bigint,pricing_unit text)
language plpgsql stable security invoker set search_path=public,pg_temp
as $$
declare
 v_modality public.model_modality;
 v_unit text;
 v_unit_quantity numeric;
 v_provider_cost numeric;
 v_reserve numeric;
 v_operational numeric;
 v_margin numeric;
 v_fee numeric;
 v_base numeric;
 v_total numeric;
 v_price bigint;
 v_resolution_surcharge bigint := 0;
begin
 if p_resolution not in ('480p','720p','1080p','any') then raise exception 'Unsupported resolution'; end if;
 select m.modality,mp.unit,mp.unit_quantity,mp.provider_cost_minor,mp.reserve_percent,
        mp.operational_cost_minor,mp.target_margin_minor,mp.payment_fee_percent
 into v_modality,v_unit,v_unit_quantity,v_provider_cost,v_reserve,v_operational,v_margin,v_fee
 from public.model_pricing mp join public.ai_models m on m.id=mp.model_id
 where mp.model_id=p_model_id and mp.is_active=true and mp.valid_from<=now()
   and (mp.valid_until is null or mp.valid_until>now())
   and (mp.resolution='any' or mp.resolution=p_resolution)
 order by (mp.resolution=p_resolution) desc,mp.valid_from desc limit 1;
 if not found then return; end if;
 if v_modality='video' and (p_duration_seconds<5 or p_duration_seconds>300) then
   raise exception 'Video duration must be between 5 and 300 seconds';
 end if;
 if v_unit='second' then v_base:=v_provider_cost*p_duration_seconds/v_unit_quantity;
 else v_base:=v_provider_cost/v_unit_quantity; end if;
 if v_modality='video' and p_duration_seconds>=180 then v_margin:=2000; end if;
 v_total:=(v_base*(1+(v_reserve/100))+v_operational+v_margin)/(1-(v_fee/100));
 -- Round the base price up to the nearest 50 XOF (one credit).
 v_price:=(ceil(v_total/50)*50)::bigint;
 -- Video resolution add-ons: 480p base, 720p +5 credits, 1080p +10 credits.
 if v_modality='video' then
   if p_resolution='720p' then v_resolution_surcharge:=250;
   elsif p_resolution='1080p' then v_resolution_surcharge:=500;
   end if;
 end if;
 v_price:=v_price+v_resolution_surcharge;
 return query select v_price,ceil(v_price::numeric/50)::bigint,v_unit;
end;
$$;
revoke all on function public.quote_generation_credits(uuid,integer,text) from public,anon;
grant execute on function public.quote_generation_credits(uuid,integer,text) to authenticated;

-- Keep the same subscription prices, but double the included credit count to match the new credit value.
update public.subscription_plans set included_credits=included_credits*2,updated_at=now()
where code in ('creator','pro','studio','agency') and included_credits>0;
