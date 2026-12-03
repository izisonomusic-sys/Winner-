-- WINNER: atomic unified-credit reservation, settlement and subscription fulfilment
create or replace function public.reserve_generation_credits(
  p_model_id uuid,
  p_duration_seconds integer,
  p_resolution text,
  p_prompt text,
  p_parameters jsonb,
  p_idempotency_key text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_job public.generation_jobs%rowtype;
  v_balance bigint;
  v_price bigint;
  v_credits bigint;
  v_provider_status public.provider_status;
  v_model_status text;
  v_reservation_id uuid;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 12 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if p_prompt is null or length(trim(p_prompt)) < 3 then raise exception 'PROMPT_REQUIRED'; end if;

  select * into v_job from public.generation_jobs
   where user_id=v_user and idempotency_key=p_idempotency_key;
  if found then
    return jsonb_build_object('ok',true,'duplicate',true,'job_id',v_job.id,'status',v_job.status,
      'credits',v_job.credits_reserved,'balance',coalesce((select balance from public.credit_wallets where user_id=v_user),0));
  end if;

  select pr.status, m.status into v_provider_status, v_model_status
    from public.ai_models m join public.ai_providers pr on pr.id=m.provider_id
   where m.id=p_model_id and m.modality='video';
  if not found then raise exception 'MODEL_NOT_FOUND'; end if;
  if v_provider_status <> 'active' or v_model_status <> 'active' then
    raise exception 'MODEL_NOT_READY';
  end if;

  select q.price_minor,q.credits into v_price,v_credits
    from public.quote_generation_credits(p_model_id,p_duration_seconds,p_resolution) q;
  if v_credits is null or v_credits <= 0 then raise exception 'PRICE_NOT_CONFIGURED'; end if;

  insert into public.credit_wallets(user_id,balance) values(v_user,0)
    on conflict(user_id) do nothing;
  select balance into v_balance from public.credit_wallets where user_id=v_user for update;

  -- Recheck after taking the wallet lock to make concurrent retries idempotent.
  select * into v_job from public.generation_jobs
   where user_id=v_user and idempotency_key=p_idempotency_key;
  if found then
    return jsonb_build_object('ok',true,'duplicate',true,'job_id',v_job.id,'status',v_job.status,
      'credits',v_job.credits_reserved,'balance',v_balance);
  end if;

  if v_balance < v_credits then
    return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS',
      'required_credits',v_credits,'balance',v_balance,'missing_credits',v_credits-v_balance,
      'price_minor',v_price);
  end if;

  insert into public.generation_jobs(
    user_id,model_id,status,prompt,parameters,estimated_price_minor,currency,
    credits_reserved,credits_consumed,idempotency_key,started_at
  ) values (
    v_user,p_model_id,'reserved',trim(p_prompt),
    coalesce(p_parameters,'{}'::jsonb) || jsonb_build_object('duration_seconds',p_duration_seconds,'resolution',p_resolution),
    v_price,'XOF',v_credits,0,p_idempotency_key,now()
  ) returning * into v_job;

  insert into public.generation_credit_reservations(
    generation_job_id,user_id,requested_credits,status,idempotency_key
  ) values(v_job.id,v_user,v_credits,'reserved','reservation:'||v_user::text||':'||p_idempotency_key)
  returning id into v_reservation_id;

  update public.credit_wallets set balance=balance-v_credits,updated_at=now() where user_id=v_user;
  insert into public.credit_wallet_ledger(
    user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description
  ) values(
    v_user,-v_credits,'generation_reserve','generation',v_job.id,v_job.id,
    'generation-reserve:'||v_user::text||':'||p_idempotency_key,
    'Réservation pour génération vidéo'
  );

  return jsonb_build_object('ok',true,'duplicate',false,'job_id',v_job.id,'status','reserved',
    'credits',v_credits,'price_minor',v_price,'balance',v_balance-v_credits,'reservation_id',v_reservation_id);
end;
$$;

create or replace function public.settle_generation_credits(
  p_job_id uuid,
  p_success boolean,
  p_error_code text default null,
  p_error_message text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_job public.generation_jobs%rowtype;
  v_res public.generation_credit_reservations%rowtype;
  v_balance bigint;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_job from public.generation_jobs where id=p_job_id and user_id=v_user for update;
  if not found then raise exception 'JOB_NOT_FOUND'; end if;
  select * into v_res from public.generation_credit_reservations
   where generation_job_id=p_job_id and user_id=v_user for update;
  if not found then raise exception 'RESERVATION_NOT_FOUND'; end if;

  if v_res.status <> 'reserved' then
    select balance into v_balance from public.credit_wallets where user_id=v_user;
    return jsonb_build_object('ok',true,'duplicate',true,'status',v_job.status,'balance',coalesce(v_balance,0));
  end if;

  if p_success then
    update public.generation_credit_reservations set status='consumed',settled_at=now() where id=v_res.id;
    update public.generation_jobs set status='succeeded',credits_consumed=v_res.requested_credits,
      final_price_minor=estimated_price_minor,completed_at=now(),updated_at=now(),error_code=null,error_message=null
      where id=p_job_id;
    insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description)
    values(v_user,0,'generation_consume','generation',p_job_id,p_job_id,'generation-consume:'||p_job_id::text,'Génération terminée');
  else
    update public.credit_wallets set balance=balance+v_res.requested_credits,updated_at=now() where user_id=v_user returning balance into v_balance;
    update public.generation_credit_reservations set status='released',settled_at=now() where id=v_res.id;
    update public.generation_jobs set status='refunded',credits_consumed=0,error_code=coalesce(p_error_code,'GENERATION_FAILED'),
      error_message=left(coalesce(p_error_message,'La génération a échoué. Les crédits ont été restitués.'),500),
      completed_at=now(),updated_at=now() where id=p_job_id;
    insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description)
    values(v_user,v_res.requested_credits,'generation_release','generation',p_job_id,p_job_id,
      'generation-release:'||p_job_id::text,'Restitution des crédits après échec');
  end if;
  select balance into v_balance from public.credit_wallets where user_id=v_user;
  return jsonb_build_object('ok',true,'duplicate',false,'status',case when p_success then 'succeeded' else 'refunded' end,'balance',v_balance);
end;
$$;

-- Only a verified server-side payment handler may call this function.
create or replace function public.fulfill_subscription_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_payment public.payment_transactions%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_subscription public.subscriptions%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_balance bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  select * into v_payment from public.payment_transactions where id=p_payment_id for update;
  if not found then raise exception 'PAYMENT_NOT_FOUND'; end if;
  if v_payment.status <> 'succeeded' or v_payment.purpose <> 'subscription' then
    raise exception 'PAYMENT_NOT_CONFIRMED';
  end if;
  if exists(select 1 from public.credit_wallet_ledger where idempotency_key='subscription-payment:'||p_payment_id::text) then
    select balance into v_balance from public.credit_wallets where user_id=v_payment.user_id;
    return jsonb_build_object('ok',true,'duplicate',true,'balance',coalesce(v_balance,0));
  end if;
  select * into v_plan from public.subscription_plans
   where id=(v_payment.metadata->>'plan_id')::uuid and is_active=true;
  if not found then raise exception 'ACTIVE_PLAN_NOT_FOUND'; end if;
  if v_payment.amount_minor <> v_plan.price_minor then raise exception 'PAYMENT_AMOUNT_MISMATCH'; end if;

  select * into v_subscription from public.subscriptions
   where user_id=v_payment.user_id and status='active'
   order by current_period_end desc nulls last limit 1 for update;
  v_start := case when found and v_subscription.current_period_end > now() then v_subscription.current_period_end else now() end;
  v_end := case when v_plan.billing_interval='year' then v_start + interval '1 year' else v_start + interval '1 month' end;

  if v_subscription.id is not null then
    update public.subscriptions set plan_id=v_plan.id,status='active',current_period_start=v_start,
      current_period_end=v_end,provider=v_payment.provider,updated_at=now() where id=v_subscription.id;
  else
    insert into public.subscriptions(user_id,plan_id,status,starts_at,current_period_start,current_period_end,provider)
    values(v_payment.user_id,v_plan.id,'active',now(),v_start,v_end,v_payment.provider)
    returning * into v_subscription;
  end if;

  insert into public.credit_wallets(user_id,balance) values(v_payment.user_id,0)
    on conflict(user_id) do nothing;
  update public.credit_wallets set balance=balance+v_plan.included_credits,updated_at=now()
    where user_id=v_payment.user_id returning balance into v_balance;
  insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,idempotency_key,description)
  values(v_payment.user_id,v_plan.included_credits,'subscription_grant','subscription',v_subscription.id,
    'subscription-payment:'||p_payment_id::text,'Crédits inclus — renouvellement abonnement '||v_plan.name);

  return jsonb_build_object('ok',true,'subscription_id',v_subscription.id,'credits_added',v_plan.included_credits,
    'balance',v_balance,'period_end',v_end);
end;
$$;

revoke all on function public.reserve_generation_credits(uuid,integer,text,text,jsonb,text) from public, anon;
grant execute on function public.reserve_generation_credits(uuid,integer,text,text,jsonb,text) to authenticated;
revoke all on function public.settle_generation_credits(uuid,boolean,text,text) from public, anon;
grant execute on function public.settle_generation_credits(uuid,boolean,text,text) to authenticated;
revoke all on function public.fulfill_subscription_payment(uuid) from public, anon, authenticated;
grant execute on function public.fulfill_subscription_payment(uuid) to service_role;
