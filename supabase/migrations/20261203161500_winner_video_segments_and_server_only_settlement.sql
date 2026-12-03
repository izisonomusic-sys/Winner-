-- WINNER async video pipeline metadata and server-only settlement
create table if not exists public.generation_segments (
  id uuid primary key default gen_random_uuid(),
  generation_job_id uuid not null references public.generation_jobs(id) on delete cascade,
  segment_index integer not null check(segment_index >= 0),
  start_seconds integer not null check(start_seconds >= 0),
  duration_seconds integer not null check(duration_seconds > 0 and duration_seconds <= 300),
  prompt text not null,
  status text not null default 'queued' check(status in ('queued','submitted','processing','succeeded','failed')),
  provider_job_id uuid references public.provider_jobs(id) on delete set null,
  external_job_id text,
  output_url text,
  bucket_id text,
  object_path text,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(generation_job_id,segment_index)
);
create index if not exists generation_segments_queue_idx on public.generation_segments(status,created_at);
create index if not exists generation_segments_job_idx on public.generation_segments(generation_job_id,segment_index);
alter table public.generation_segments enable row level security;
revoke all on public.generation_segments from anon,authenticated;
grant all on public.generation_segments to service_role;

-- The browser must never be able to declare a provider job successful or request a refund.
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
  v_job public.generation_jobs%rowtype;
  v_res public.generation_credit_reservations%rowtype;
  v_balance bigint;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  select * into v_job from public.generation_jobs where id=p_job_id for update;
  if not found then raise exception 'JOB_NOT_FOUND'; end if;
  select * into v_res from public.generation_credit_reservations
   where generation_job_id=p_job_id and user_id=v_job.user_id for update;
  if not found then raise exception 'RESERVATION_NOT_FOUND'; end if;

  if v_res.status <> 'reserved' then
    select balance into v_balance from public.credit_wallets where user_id=v_job.user_id;
    return jsonb_build_object('ok',true,'duplicate',true,'status',v_job.status,'balance',coalesce(v_balance,0));
  end if;

  if p_success then
    update public.generation_credit_reservations set status='consumed',settled_at=now() where id=v_res.id;
    update public.generation_jobs set status='succeeded',credits_consumed=v_res.requested_credits,
      final_price_minor=estimated_price_minor,completed_at=now(),updated_at=now(),error_code=null,error_message=null
      where id=p_job_id;
    insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description)
    values(v_job.user_id,0,'generation_consume','generation',p_job_id,p_job_id,'generation-consume:'||p_job_id::text,'Génération terminée')
    on conflict(idempotency_key) do nothing;
  else
    update public.credit_wallets set balance=balance+v_res.requested_credits,updated_at=now()
      where user_id=v_job.user_id returning balance into v_balance;
    update public.generation_credit_reservations set status='released',settled_at=now() where id=v_res.id;
    update public.generation_jobs set status='refunded',credits_consumed=0,error_code=coalesce(p_error_code,'GENERATION_FAILED'),
      error_message=left(coalesce(p_error_message,'La génération a échoué. Les crédits ont été restitués.'),500),
      completed_at=now(),updated_at=now() where id=p_job_id;
    insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,generation_job_id,idempotency_key,description)
    values(v_job.user_id,v_res.requested_credits,'generation_release','generation',p_job_id,p_job_id,
      'generation-release:'||p_job_id::text,'Restitution des crédits après échec')
    on conflict(idempotency_key) do nothing;
  end if;
  select balance into v_balance from public.credit_wallets where user_id=v_job.user_id;
  return jsonb_build_object('ok',true,'duplicate',false,'status',case when p_success then 'succeeded' else 'refunded' end,'balance',v_balance);
end;
$$;
revoke all on function public.settle_generation_credits(uuid,boolean,text,text) from public,anon,authenticated;
grant execute on function public.settle_generation_credits(uuid,boolean,text,text) to service_role;

create or replace function public.plan_video_segments(
  p_job_id uuid,
  p_max_clip_seconds integer
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_duration integer;
  v_count integer;
  i integer;
begin
  if coalesce(current_setting('request.jwt.claim.role',true),'') <> 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;
  if p_max_clip_seconds < 5 or p_max_clip_seconds > 60 then raise exception 'INVALID_CLIP_LIMIT'; end if;
  select * into v_job from public.generation_jobs where id=p_job_id for update;
  if not found then raise exception 'JOB_NOT_FOUND'; end if;
  v_duration := (v_job.parameters->>'duration_seconds')::integer;
  if v_duration < 60 or v_duration > 300 then raise exception 'SEGMENT_PLANNER_EXPECTS_1_TO_5_MINUTES'; end if;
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
end;
$$;
revoke all on function public.plan_video_segments(uuid,integer) from public,anon,authenticated;
grant execute on function public.plan_video_segments(uuid,integer) to service_role;
