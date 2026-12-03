-- WINNER: private creation library and pricing rules.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('winner-creations','winner-creations',false,524288000,array['video/mp4','video/webm','image/png','image/jpeg','image/webp','audio/mpeg','audio/wav','audio/mp4','audio/x-wav'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
alter table public.generation_assets enable row level security;
drop policy if exists "Users read own generation assets" on public.generation_assets;
create policy "Users read own generation assets" on public.generation_assets for select to authenticated using((select auth.uid())=user_id);
revoke insert,update,delete on public.generation_assets from anon,authenticated;
grant select on public.generation_assets to authenticated;
drop policy if exists "WINNER users read own creation files" on storage.objects;
create policy "WINNER users read own creation files" on storage.objects for select to authenticated using(bucket_id='winner-creations' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "WINNER users upload own creation files" on storage.objects;
create policy "WINNER users upload own creation files" on storage.objects for insert to authenticated with check(bucket_id='winner-creations' and (storage.foldername(name))[1]=(select auth.uid())::text);
drop policy if exists "WINNER users delete own creation files" on storage.objects;
create policy "WINNER users delete own creation files" on storage.objects for delete to authenticated using(bucket_id='winner-creations' and (storage.foldername(name))[1]=(select auth.uid())::text);

create or replace function public.quote_generation_credits(p_model_id uuid,p_duration_seconds integer default 1,p_resolution text default '720p')
returns table(price_minor bigint,credits bigint,pricing_unit text)
language plpgsql stable security invoker set search_path=public,pg_temp
as $$
declare v_modality public.model_modality; v_unit text; v_unit_quantity numeric; v_provider_cost numeric; v_reserve numeric; v_operational numeric; v_margin numeric; v_fee numeric; v_base numeric; v_total numeric; v_price bigint;
begin
 select m.modality,mp.unit,mp.unit_quantity,mp.provider_cost_minor,mp.reserve_percent,mp.operational_cost_minor,mp.target_margin_minor,mp.payment_fee_percent
 into v_modality,v_unit,v_unit_quantity,v_provider_cost,v_reserve,v_operational,v_margin,v_fee
 from public.model_pricing mp join public.ai_models m on m.id=mp.model_id
 where mp.model_id=p_model_id and mp.is_active=true and mp.valid_from<=now() and (mp.valid_until is null or mp.valid_until>now()) and (mp.resolution='any' or mp.resolution=p_resolution)
 order by (mp.resolution=p_resolution) desc,mp.valid_from desc limit 1;
 if not found then return; end if;
 if v_modality='video' and (p_duration_seconds<5 or p_duration_seconds>300) then raise exception 'Video duration must be between 5 and 300 seconds'; end if;
 if v_unit='second' then v_base:=v_provider_cost*p_duration_seconds/v_unit_quantity; else v_base:=v_provider_cost/v_unit_quantity; end if;
 if v_modality='video' and p_duration_seconds>120 then v_margin:=2000; end if;
 v_total:=(v_base*(1+(v_reserve/100))+v_operational+v_margin)/(1-(v_fee/100));
 v_price:=(ceil(v_total/100)*100)::bigint;
 return query select v_price,ceil(v_price::numeric/100)::bigint,v_unit;
end; $$;
revoke all on function public.quote_generation_credits(uuid,integer,text) from public,anon;
grant execute on function public.quote_generation_credits(uuid,integer,text) to authenticated;

-- FX assumption for estimates: USD/XOF = 600. Vendor prices are starting rates.
with rates(code,provider_cost_minor,unit,customer_price_minor,target_margin_minor,operational_cost_minor) as (values
('wan_3',23::bigint,'second',100::bigint,1000::bigint,100::bigint),
('kling_4_flash',38::bigint,'second',100::bigint,1000::bigint,100::bigint),
('seedance_2',48::bigint,'second',100::bigint,1000::bigint,100::bigint),
('seedance_25',71::bigint,'second',100::bigint,1000::bigint,100::bigint),
('kling_4_0',76::bigint,'second',100::bigint,1000::bigint,100::bigint),
('flux_schnell',2::bigint,'generation',100::bigint,500::bigint,50::bigint),
('z_image_turbo',3::bigint,'generation',100::bigint,500::bigint,50::bigint),
('nano_banana_2',48::bigint,'generation',100::bigint,500::bigint,50::bigint),
('nano_banana_pro',90::bigint,'generation',100::bigint,500::bigint,50::bigint),
('stable_audio',48::bigint,'generation',100::bigint,1000::bigint,50::bigint),
('lyria',48::bigint,'generation',100::bigint,1000::bigint,50::bigint))
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',r.provider_cost_minor,15,r.operational_cost_minor,r.target_margin_minor,3,r.customer_price_minor,r.unit,1,now(),true,'any'
from rates r join public.ai_models m on m.code=r.code
on conflict(model_id,version) do update set currency=excluded.currency,provider_cost_minor=excluded.provider_cost_minor,reserve_percent=excluded.reserve_percent,operational_cost_minor=excluded.operational_cost_minor,target_margin_minor=excluded.target_margin_minor,payment_fee_percent=excluded.payment_fee_percent,customer_price_minor=excluded.customer_price_minor,unit=excluded.unit,unit_quantity=excluded.unit_quantity,valid_from=excluded.valid_from,valid_until=null,is_active=true,resolution='any';
