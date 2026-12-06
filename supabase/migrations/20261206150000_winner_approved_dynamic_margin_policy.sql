drop function if exists public.quote_generation_credits(uuid, integer, text);

create function public.quote_generation_credits(
  p_model_id uuid,
  p_duration_seconds integer default 1,
  p_resolution text default '720p',
  p_parameters jsonb default '{}'::jsonb
)
returns table(price_minor bigint, credits bigint, pricing_unit text)
language plpgsql
stable
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_modality public.model_modality;
  v_capabilities jsonb;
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
  v_pricing_resolution text;
  v_generation_type text := coalesce(p_parameters->>'generation_type', 'video');
  v_duration integer := greatest(1, coalesce(p_duration_seconds, 1));
  v_resolution_surcharge numeric := 0;
begin
  if coalesce(p_resolution, 'any') not in ('480p','720p','1080p','any') then
    raise exception 'Unsupported resolution';
  end if;

  select m.modality, m.capabilities, mp.unit, mp.unit_quantity,
         mp.provider_cost_minor, mp.reserve_percent, mp.operational_cost_minor,
         mp.target_margin_minor, mp.payment_fee_percent, mp.resolution
    into v_modality, v_capabilities, v_unit, v_unit_quantity,
         v_provider_cost, v_reserve, v_operational, v_margin, v_fee, v_pricing_resolution
  from public.model_pricing mp
  join public.ai_models m on m.id = mp.model_id
  where mp.model_id = p_model_id
    and mp.is_active = true
    and mp.valid_from <= now()
    and (mp.valid_until is null or mp.valid_until > now())
    and (mp.resolution = 'any' or mp.resolution = coalesce(p_resolution, 'any'))
  order by (mp.resolution = coalesce(p_resolution, 'any')) desc, mp.valid_from desc
  limit 1;

  if not found then return; end if;

  if v_modality = 'video' and (v_duration < 5 or v_duration > 300) then
    raise exception 'Video duration must be between 5 and 300 seconds';
  end if;

  if v_modality = 'music' and (v_duration < 1 or v_duration > 600) then
    raise exception 'Music duration must be between 1 and 600 seconds';
  end if;

  if v_generation_type = 'ad' then
    if v_modality <> 'video'
       or not (coalesce(v_capabilities @> '{"supports_image_reference":true}'::jsonb, false)
               or coalesce(v_capabilities @> '{"supports_reference_media":true}'::jsonb, false)) then
      raise exception 'AD_MODEL_NOT_SUPPORTED';
    end if;
  end if;

  v_unit_quantity := greatest(0.0001, coalesce(v_unit_quantity, 1));
  v_provider_cost := greatest(0, coalesce(v_provider_cost, 0));

  if v_unit = 'second' then
    v_base := v_provider_cost * v_duration / v_unit_quantity;
  elsif v_unit = '30_seconds' then
    v_base := v_provider_cost * ceil(v_duration::numeric / 30) / v_unit_quantity;
  elsif v_unit = '100_characters' then
    v_base := v_provider_cost * ceil(v_duration::numeric / 100) / v_unit_quantity;
  else
    v_base := v_provider_cost / v_unit_quantity;
  end if;

  if v_modality = 'video' then
    if v_generation_type = 'ad' then
      v_margin := v_duration * 100; -- 500 XOF per 5 seconds, proportional
      if coalesce(p_resolution, 'any') in ('720p','1080p') then
        v_resolution_surcharge := v_duration * 40; -- 200 XOF per 5 seconds
      end if;
    else
      v_margin := v_duration * 60; -- 300 XOF per 5 seconds, proportional
      if coalesce(p_resolution, 'any') in ('720p','1080p') then
        v_resolution_surcharge := v_duration * 30; -- 150 XOF per 5 seconds
      end if;
    end if;
    v_total := v_base + v_margin + v_resolution_surcharge;
  elsif v_modality = 'music' then
    v_margin := ceil(v_duration::numeric / 60) * 400; -- 400 XOF per started minute
    v_total := v_base + v_margin;
  else
    -- Keep the existing image and voice pricing policy unchanged.
    v_total := (v_base * (1 + (coalesce(v_reserve, 0) / 100))
                + coalesce(v_operational, 0) + coalesce(v_margin, 0))
               / greatest(0.01, 1 - (coalesce(v_fee, 0) / 100));
    if v_modality = 'image' then
      v_total := greatest(v_total,
        case coalesce(p_resolution, 'any')
          when '1080p' then 1000
          when '720p' then 750
          else 500
        end);
    end if;
  end if;

  v_price := (ceil(greatest(0, v_total) / 50) * 50)::bigint;
  return query select v_price, ceil(v_price::numeric / 50)::bigint, v_unit;
end;
$function$;

create or replace function public.reserve_generation_credits(
  p_model_id uuid,
  p_duration_seconds integer,
  p_resolution text,
  p_prompt text,
  p_parameters jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_user uuid := auth.uid();
  v_job public.generation_jobs%rowtype;
  v_balance bigint;
  v_price bigint;
  v_credits bigint;
  v_provider_status public.provider_status;
  v_model_status public.provider_status;
  v_modality public.model_modality;
  v_reservation_id uuid;
  v_parameters jsonb := coalesce(p_parameters, '{}'::jsonb);
  v_duration integer := greatest(1, coalesce(p_duration_seconds, 1));
  v_resolution text := coalesce(p_resolution, 'any');
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) < 12 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if p_prompt is null or length(trim(p_prompt)) < 3 then
    raise exception 'PROMPT_REQUIRED';
  end if;

  select * into v_job
  from public.generation_jobs
  where user_id = v_user and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'job_id', v_job.id,
      'status', v_job.status, 'credits', v_job.credits_reserved,
      'balance', coalesce((select balance from public.credit_wallets where user_id = v_user), 0));
  end if;

  select pr.status, m.status, m.modality
    into v_provider_status, v_model_status, v_modality
  from public.ai_models m
  join public.ai_providers pr on pr.id = m.provider_id
  where m.id = p_model_id;
  if not found then raise exception 'MODEL_NOT_FOUND'; end if;
  if v_provider_status <> 'active' or v_model_status <> 'active' then
    raise exception 'MODEL_NOT_READY';
  end if;

  select q.price_minor, q.credits
    into v_price, v_credits
  from public.quote_generation_credits(
    p_model_id, v_duration, v_resolution, v_parameters
  ) q;
  if v_credits is null or v_credits <= 0 then raise exception 'PRICE_NOT_CONFIGURED'; end if;

  insert into public.credit_wallets(user_id, balance)
  values(v_user, 0) on conflict(user_id) do nothing;
  select balance into v_balance
  from public.credit_wallets where user_id = v_user for update;

  select * into v_job
  from public.generation_jobs
  where user_id = v_user and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('ok', true, 'duplicate', true, 'job_id', v_job.id,
      'status', v_job.status, 'credits', v_job.credits_reserved, 'balance', v_balance);
  end if;

  if v_balance < v_credits then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_CREDITS',
      'required_credits', v_credits, 'balance', v_balance,
      'missing_credits', v_credits - v_balance, 'price_minor', v_price);
  end if;

  insert into public.generation_jobs(
    user_id, model_id, status, prompt, parameters, estimated_price_minor, currency,
    credits_reserved, credits_consumed, idempotency_key, started_at
  )
  values(
    v_user, p_model_id, 'reserved', trim(p_prompt),
    v_parameters || jsonb_build_object(
      'duration_seconds', v_duration,
      'resolution', v_resolution,
      'generation_type', coalesce(v_parameters->>'generation_type', v_modality::text)
    ),
    v_price, 'XOF', v_credits, 0, p_idempotency_key, now()
  )
  returning * into v_job;

  insert into public.generation_credit_reservations(
    generation_job_id, user_id, requested_credits, status, idempotency_key
  )
  values(
    v_job.id, v_user, v_credits, 'reserved',
    'reservation:' || v_user::text || ':' || p_idempotency_key
  )
  returning id into v_reservation_id;

  update public.credit_wallets
  set balance = balance - v_credits, updated_at = now()
  where user_id = v_user;

  insert into public.credit_wallet_ledger(
    user_id, amount, entry_type, source_type, source_id,
    generation_job_id, idempotency_key, description
  )
  values(
    v_user, -v_credits, 'generation_reserve', 'generation', v_job.id,
    v_job.id, 'generation-reserve:' || v_user::text || ':' || p_idempotency_key,
    'Réservation pour génération IA'
  );

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'job_id', v_job.id,
    'status', 'reserved', 'modality', v_modality, 'credits', v_credits,
    'price_minor', v_price, 'balance', v_balance - v_credits,
    'reservation_id', v_reservation_id
  );
end;
$function$;

revoke all on function public.quote_generation_credits(uuid, integer, text, jsonb) from public, anon;
grant execute on function public.quote_generation_credits(uuid, integer, text, jsonb) to authenticated, service_role;
