-- WINNER: subscriptions, model entitlements, private media storage and provider dispatch.
-- This migration records the schema/configuration deployed on 2026-12-03.

alter table public.ai_providers add column if not exists logo_url text;
alter table public.ai_models add column if not exists api_provider_model text;
alter table public.ai_models add column if not exists minimum_plan text not null default 'free'
  check (minimum_plan in ('free','creator','pro','studio'));

update public.subscription_plans
set name='Creator',code='creator',price_minor=1500000,included_credits=60,billing_interval='month',
 is_active=true,sort_order=1,
 features=jsonb_build_object('minimum_plan','creator','allowed_modalities',jsonb_build_array('video','image','music','audio'),
 'max_video_duration_seconds',60,'max_video_resolution','480p','premium_models',false,'all_tools',false,
 'description','Modèles standards sélectionnés'),updated_at=now()
where code='creator';

update public.subscription_plans
set name='Pro',code='pro',price_minor=3000000,included_credits=150,billing_interval='month',
 is_active=true,sort_order=2,
 features=jsonb_build_object('minimum_plan','pro','allowed_modalities',jsonb_build_array('video','image','music','audio'),
 'max_video_duration_seconds',180,'max_video_resolution','480p','premium_models',false,'all_tools',false,
 'description','Modèles avancés sélectionnés, vidéo jusqu’à 3 minutes en 480p'),updated_at=now()
where code='pro';

update public.subscription_plans
set name='Studio',code='studio',price_minor=4500000,included_credits=250,billing_interval='month',
 is_active=true,sort_order=3,
 features=jsonb_build_object('minimum_plan','studio','allowed_modalities',jsonb_build_array('video','image','music','audio'),
 'max_video_duration_seconds',300,'max_video_resolution','1080p','premium_models',true,'all_tools',true,
 'description','Accès à tous les modèles et outils'),updated_at=now()
where code='studio';

update public.subscription_plans set is_active=false,sort_order=99,updated_at=now() where code='agency';

update public.ai_models set minimum_plan='free' where code in ('wan_3','flux_schnell','z_image_turbo','ace_step_music');
update public.ai_models set minimum_plan='creator' where code in ('flux_2','nano_banana_2','kling_image','musicgen','stable_image','stable_audio','elevenlabs_music');
update public.ai_models set minimum_plan='pro' where code in ('kling_4_flash','ideogram','recraft','minimax_h3_max','luma_ray2');
update public.ai_models set minimum_plan='studio' where code in ('kling_4','kling_4_0','seedance_2','seedance_25','nano_banana_pro','gpt_image','runway_gen4','lyria');
update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('minimum_plan',minimum_plan);

update public.ai_providers set logo_url=case code
 when 'higgsfield' then 'https://www.google.com/s2/favicons?domain=higgsfield.ai&sz=128'
 when 'fal' then 'https://www.google.com/s2/favicons?domain=fal.ai&sz=128'
 when 'ace_step' then 'https://www.google.com/s2/favicons?domain=github.com&sz=128'
 when 'elevenlabs' then 'https://www.google.com/s2/favicons?domain=elevenlabs.io&sz=128'
 when 'google' then 'https://www.google.com/s2/favicons?domain=ai.google.dev&sz=128'
 when 'ideogram' then 'https://www.google.com/s2/favicons?domain=ideogram.ai&sz=128'
 when 'luma' then 'https://www.google.com/s2/favicons?domain=lumalabs.ai&sz=128'
 when 'meta' then 'https://www.google.com/s2/favicons?domain=ai.meta.com&sz=128'
 when 'minimax' then 'https://www.google.com/s2/favicons?domain=minimaxi.com&sz=128'
 when 'openai' then 'https://www.google.com/s2/favicons?domain=openai.com&sz=128'
 when 'recraft' then 'https://www.google.com/s2/favicons?domain=recraft.ai&sz=128'
 when 'runway' then 'https://www.google.com/s2/favicons?domain=runwayml.com&sz=128'
 when 'stability' then 'https://www.google.com/s2/favicons?domain=stability.ai&sz=128'
 else logo_url end,updated_at=now();

update public.ai_providers set documentation_url=case code
 when 'higgsfield' then 'https://open.higgsfield.ai/quick-start'
 when 'fal' then 'https://fal.ai/docs'
 when 'elevenlabs' then 'https://elevenlabs.io/docs'
 when 'google' then 'https://ai.google.dev/gemini-api/docs'
 when 'ace_step' then 'https://github.com/ace-step/ACE-Step'
 else documentation_url end,updated_at=now();

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('winner-creations','winner-creations',false,524288000,
 array['video/mp4','video/webm','image/png','image/jpeg','image/webp','audio/mpeg','audio/wav','audio/mp4'])
on conflict(id) do update set public=false,file_size_limit=524288000,allowed_mime_types=excluded.allowed_mime_types;

do $$
begin
 if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='Winner users read own creations') then
  create policy "Winner users read own creations" on storage.objects for select to authenticated
  using(bucket_id='winner-creations' and (storage.foldername(name))[1]=auth.uid()::text);
 end if;
end $$;

create or replace function public.get_my_winner_entitlements()
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_sub public.subscriptions%rowtype; v_plan public.subscription_plans%rowtype;
begin
 select * into v_sub from public.subscriptions where user_id=auth.uid() and status='active'
 and current_period_end>now() order by current_period_end desc limit 1;
 if found then
  select * into v_plan from public.subscription_plans where id=v_sub.plan_id;
  if found then return jsonb_build_object('plan_code',v_plan.code,'plan_name',v_plan.name,
   'period_end',v_sub.current_period_end,'features',v_plan.features,'included_credits',v_plan.included_credits); end if;
 end if;
 return jsonb_build_object('plan_code','free','plan_name','Gratuit',
  'features',jsonb_build_object('max_video_duration_seconds',30,'max_video_resolution','480p',
  'premium_models',false,'all_tools',false),'included_credits',0);
end; $$;
revoke all on function public.get_my_winner_entitlements() from public,anon;
grant execute on function public.get_my_winner_entitlements() to authenticated;

create or replace function private.enforce_winner_plan_limits()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_plan_code text:='free'; v_features jsonb:='{}'::jsonb; v_model public.ai_models%rowtype;
 v_sub public.subscriptions%rowtype; v_plan public.subscription_plans%rowtype;
 v_rank integer; v_required integer; v_duration integer; v_resolution text;
 v_max_duration integer; v_max_resolution text;
begin
 if auth.uid() is null then return new; end if;
 if new.user_id<>auth.uid() then raise exception 'USER_MISMATCH'; end if;
 select * into v_sub from public.subscriptions where user_id=auth.uid() and status='active'
 and current_period_end>now() order by current_period_end desc limit 1;
 if found then select * into v_plan from public.subscription_plans where id=v_sub.plan_id;
  if found then v_plan_code:=v_plan.code;v_features:=v_plan.features;end if;end if;
 select * into v_model from public.ai_models where id=new.model_id;
 if not found then raise exception 'MODEL_NOT_FOUND';end if;
 v_rank:=case v_plan_code when 'studio' then 3 when 'pro' then 2 when 'creator' then 1 else 0 end;
 v_required:=case v_model.minimum_plan when 'studio' then 3 when 'pro' then 2 when 'creator' then 1 else 0 end;
 if v_rank<v_required then raise exception 'PLAN_MODEL_LOCKED';end if;
 if v_model.modality='video' then
  v_duration:=coalesce((new.parameters->>'duration_seconds')::integer,10);
  v_resolution:=coalesce(new.parameters->>'resolution','480p');
  v_max_duration:=coalesce((v_features->>'max_video_duration_seconds')::integer,30);
  v_max_resolution:=coalesce(v_features->>'max_video_resolution','480p');
  if v_duration>v_max_duration then raise exception 'PLAN_DURATION_LIMIT';end if;
  if v_max_resolution='480p' and v_resolution<>'480p' then raise exception 'PLAN_RESOLUTION_LIMIT';end if;
  if v_max_resolution='720p' and v_resolution='1080p' then raise exception 'PLAN_RESOLUTION_LIMIT';end if;
 end if;
 return new;
end; $$;
drop trigger if exists enforce_winner_plan_limits on public.generation_jobs;
create trigger enforce_winner_plan_limits before insert on public.generation_jobs
for each row execute function private.enforce_winner_plan_limits();

create or replace function public.fulfill_credit_purchase(p_payment_id uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare v_payment public.payment_transactions%rowtype;v_credits bigint;v_balance bigint;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into v_payment from public.payment_transactions where id=p_payment_id for update;
 if not found then raise exception 'PAYMENT_NOT_FOUND';end if;
 if v_payment.status<>'succeeded' or v_payment.purpose<>'credit_purchase' then raise exception 'PAYMENT_NOT_CONFIRMED';end if;
 if exists(select 1 from public.credit_wallet_ledger where idempotency_key='credit-payment:'||p_payment_id::text) then
  select balance into v_balance from public.credit_wallets where user_id=v_payment.user_id;
  return jsonb_build_object('ok',true,'duplicate',true,'balance',coalesce(v_balance,0));end if;
 v_credits:=coalesce((v_payment.metadata->>'credits')::bigint,0);
 if v_credits<10 then raise exception 'INVALID_CREDIT_AMOUNT';end if;
 if v_payment.amount_minor<>v_credits*5000 then raise exception 'PAYMENT_AMOUNT_MISMATCH';end if;
 insert into public.credit_wallets(user_id,balance) values(v_payment.user_id,0) on conflict(user_id) do nothing;
 update public.credit_wallets set balance=balance+v_credits,updated_at=now()
 where user_id=v_payment.user_id returning balance into v_balance;
 insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,idempotency_key,description)
 values(v_payment.user_id,v_credits,'credit_purchase','payment',p_payment_id,'credit-payment:'||p_payment_id::text,'Achat de crédits WINNER');
 return jsonb_build_object('ok',true,'credits_added',v_credits,'balance',v_balance);
end; $$;
revoke all on function public.fulfill_credit_purchase(uuid) from public,anon,authenticated;
grant execute on function public.fulfill_credit_purchase(uuid) to service_role;

alter table public.generation_assets drop constraint if exists generation_assets_asset_type_check;
alter table public.generation_assets add constraint generation_assets_asset_type_check
 check(asset_type in ('input','output','thumbnail','preview','video','image','audio'));
create unique index if not exists generation_assets_job_asset_type_uidx
 on public.generation_assets(generation_job_id,asset_type);

update public.ai_models set api_provider_model=case code
 when 'wan_3' then 'alibaba/wan-3.0/text-to-video'
 when 'kling_4' then 'kling-video/v4.0/text-to-video'
 when 'kling_4_0' then 'kling-video/v4.0/text-to-video'
 when 'seedance_2' then 'bytedance/seedance-2.0/text-to-video'
 when 'seedance_25' then 'bytedance/seedance-2.5/text-to-video'
 when 'ace_step_music' then 'fal-ai/ace-step'
 when 'flux_schnell' then 'fal-ai/flux/schnell'
 when 'flux_2' then 'fal-ai/flux-2'
 when 'nano_banana_2' then 'fal-ai/nano-banana-2'
 when 'nano_banana_pro' then 'fal-ai/nano-banana-pro'
 when 'z_image_turbo' then 'fal-ai/z-image/turbo'
 else api_provider_model end
where code in ('wan_3','kling_4','kling_4_0','seedance_2','seedance_25','ace_step_music','flux_schnell','flux_2','nano_banana_2','nano_banana_pro','z_image_turbo');

insert into public.ai_models(provider_id,code,name,modality,description,capabilities,parameters_schema,status,is_featured,minimum_plan,api_provider_model)
select p.id,'magi_2','MAGI-2','video','Vidéo 1080p avec audio natif, clips de 4 à 30 secondes.',
 jsonb_build_object('minimum_plan','studio','max_duration_seconds',30,'resolutions',jsonb_build_array('1080p'),'generate_audio',true),
 '{}'::jsonb,'testing',true,'studio','sand/magi-2/text-to-video'
from public.ai_providers p where p.code='higgsfield' and not exists(select 1 from public.ai_models m where m.code='magi_2');

insert into public.ai_models(provider_id,code,name,modality,description,capabilities,parameters_schema,status,is_featured,minimum_plan,api_provider_model)
select p.id,'genjutsu_restyle','Genjutsu Restyle','video','Restyle une vidéo en conservant son mouvement et son audio source.',
 jsonb_build_object('minimum_plan','studio','requires_video_reference',true,'resolutions',jsonb_build_array('480p','720p')),
 '{}'::jsonb,'testing',true,'studio','higgsfield/genjutsu/restyle/v1.0'
from public.ai_providers p where p.code='higgsfield' and not exists(select 1 from public.ai_models m where m.code='genjutsu_restyle');

insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
 target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',49,15,100,1000,3,49,'second',1,now(),true,'any'
from public.ai_models m where m.code='magi_2' and not exists(select 1 from public.model_pricing mp where mp.model_id=m.id and mp.is_active=true);

insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,operational_cost_minor,
 target_margin_minor,payment_fee_percent,customer_price_minor,unit,unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',94,15,100,1000,3,94,'second',1,now(),true,'any'
from public.ai_models m where m.code='genjutsu_restyle' and not exists(select 1 from public.model_pricing mp where mp.model_id=m.id and mp.is_active=true);

update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('minimum_plan',minimum_plan);


-- Reserve credits for all modalities, with plan enforcement via generation_jobs trigger.
create or replace function public.reserve_generation_credits(
 p_model_id uuid,p_duration_seconds integer,p_resolution text,p_prompt text,
 p_parameters jsonb,p_idempotency_key text
) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 v_user uuid:=auth.uid();v_job public.generation_jobs%rowtype;v_balance bigint;
 v_price bigint;v_credits bigint;v_provider_status public.provider_status;
 v_model_status public.provider_status;v_modality public.model_modality;v_reservation_id uuid;
begin
 if v_user is null then raise exception 'AUTH_REQUIRED';end if;
 if p_idempotency_key is null or length(trim(p_idempotency_key))<12 then raise exception 'IDEMPOTENCY_KEY_REQUIRED';end if;
 if p_prompt is null or length(trim(p_prompt))<3 then raise exception 'PROMPT_REQUIRED';end if;
 select * into v_job from public.generation_jobs where user_id=v_user and idempotency_key=p_idempotency_key;
 if found then return jsonb_build_object('ok',true,'duplicate',true,'job_id',v_job.id,'status',v_job.status,
  'credits',v_job.credits_reserved,'balance',coalesce((select balance from public.credit_wallets where user_id=v_user),0));end if;
 select pr.status,m.status,m.modality into v_provider_status,v_model_status,v_modality
 from public.ai_models m join public.ai_providers pr on pr.id=m.provider_id where m.id=p_model_id;
 if not found then raise exception 'MODEL_NOT_FOUND';end if;
 if v_provider_status<>'active' or v_model_status<>'active' then raise exception 'MODEL_NOT_READY';end if;
 select q.price_minor,q.credits into v_price,v_credits
 from public.quote_generation_credits(p_model_id,greatest(1,coalesce(p_duration_seconds,1)),coalesce(p_resolution,'any')) q;
 if v_credits is null or v_credits<=0 then raise exception 'PRICE_NOT_CONFIGURED';end if;
 insert into public.credit_wallets(user_id,balance) values(v_user,0) on conflict(user_id) do nothing;
 select balance into v_balance from public.credit_wallets where user_id=v_user for update;
 select * into v_job from public.generation_jobs where user_id=v_user and idempotency_key=p_idempotency_key;
 if found then return jsonb_build_object('ok',true,'duplicate',true,'job_id',v_job.id,'status',v_job.status,'credits',v_job.credits_reserved,'balance',v_balance);end if;
 if v_balance<v_credits then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS',
  'required_credits',v_credits,'balance',v_balance,'missing_credits',v_credits-v_balance,'price_minor',v_price);end if;
 insert into public.generation_jobs(user_id,model_id,status,prompt,parameters,estimated_price_minor,currency,
  credits_reserved,credits_consumed,idempotency_key,started_at)
 values(v_user,p_model_id,'reserved',trim(p_prompt),
  coalesce(p_parameters,'{}'::jsonb)||jsonb_build_object('duration_seconds',greatest(1,coalesce(p_duration_seconds,1)),'resolution',coalesce(p_resolution,'any')),
  v_price,'XOF',v_credits,0,p_idempotency_key,now()) returning * into v_job;
 insert into public.generation_credit_reservations(generation_job_id,user_id,requested_credits,status,idempotency_key)
 values(v_job.id,v_user,v_credits,'reserved','reservation:'||v_user::text||':'||p_idempotency_key) returning id into v_reservation_id;
 update public.credit_wallets set balance=balance-v_credits,updated_at=now() where user_id=v_user;
 insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description)
 values(v_user,-v_credits,'generation_reserve','generation',v_job.id,v_job.id,
  'generation-reserve:'||v_user::text||':'||p_idempotency_key,'Réservation pour génération IA');
 return jsonb_build_object('ok',true,'duplicate',false,'job_id',v_job.id,'status','reserved','modality',v_modality,
  'credits',v_credits,'price_minor',v_price,'balance',v_balance-v_credits,'reservation_id',v_reservation_id);
end; $$;
revoke all on function public.reserve_generation_credits(uuid,integer,text,text,jsonb,text) from public,anon;
grant execute on function public.reserve_generation_credits(uuid,integer,text,text,jsonb,text) to authenticated;

-- Keep provider clip limits explicit; longer projects wait for the FFmpeg assembly worker.
update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('max_duration_seconds',30)
where code in ('wan_3','kling_4','kling_4_0','seedance_25','magi_2');
update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('max_duration_seconds',15)
where code='seedance_2';
update public.ai_models set capabilities=coalesce(capabilities,'{}'::jsonb)||jsonb_build_object('max_duration_seconds',20)
where code='kling_4_flash';
update public.ai_models set status='disabled' where code='kling_4';

-- Make two starter image models affordable for the 10-credit welcome grant.
update public.model_pricing mp set target_margin_minor=250,operational_cost_minor=25
from public.ai_models m
where mp.model_id=m.id and m.code in ('flux_schnell','z_image_turbo') and mp.is_active=true;

-- Allow the planner to split any request longer than the model's clip limit (up to 5 minutes).
create or replace function public.plan_video_segments(p_job_id uuid,p_max_clip_seconds integer)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare v_job public.generation_jobs%rowtype;v_duration integer;v_count integer;i integer;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_max_clip_seconds<5 or p_max_clip_seconds>60 then raise exception 'INVALID_CLIP_LIMIT';end if;
 select * into v_job from public.generation_jobs where id=p_job_id for update;
 if not found then raise exception 'JOB_NOT_FOUND';end if;
 v_duration:=(v_job.parameters->>'duration_seconds')::integer;
 if v_duration<=p_max_clip_seconds or v_duration>300 then raise exception 'SEGMENT_PLANNER_EXPECTS_DURATION_ABOVE_CLIP_LIMIT_AND_UP_TO_5_MINUTES';end if;
 if exists(select 1 from public.generation_segments where generation_job_id=p_job_id) then
  return (select count(*)::integer from public.generation_segments where generation_job_id=p_job_id);
 end if;
 for i in 0..ceil(v_duration::numeric/p_max_clip_seconds)::integer-1 loop
  insert into public.generation_segments(generation_job_id,segment_index,start_seconds,duration_seconds,prompt)
  values(p_job_id,i,i*p_max_clip_seconds,least(p_max_clip_seconds,v_duration-i*p_max_clip_seconds),v_job.prompt);
 end loop;
 select count(*)::integer into v_count from public.generation_segments where generation_job_id=p_job_id;
 update public.generation_jobs set status='processing',updated_at=now() where id=p_job_id;
 return v_count;
end; $$;
