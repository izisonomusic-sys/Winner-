-- WINNER unified credit wallet: subscriptions and credit packs feed one balance.
create table if not exists public.credit_wallets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.credit_wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount bigint not null check (amount <> 0 or entry_type = 'generation_consume'),
  entry_type text not null check (entry_type in ('subscription_grant','credit_purchase','generation_reserve','generation_consume','generation_release','refund','admin_adjustment','expiry')),
  source_type text, source_id uuid,
  generation_job_id uuid references public.generation_jobs(id) on delete set null,
  idempotency_key text not null unique,
  description text, created_at timestamptz not null default now()
);
create index if not exists credit_wallet_ledger_user_created_idx on public.credit_wallet_ledger(user_id,created_at desc);
create table if not exists public.user_profiles_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  phone_e164 text, phone_verified_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint phone_e164_format check (phone_e164 is null or phone_e164 ~ '^\\+[1-9][0-9]{7,14}$')
);
create unique index if not exists user_profiles_private_phone_unique on public.user_profiles_private(phone_e164) where phone_e164 is not null;

create or replace function private.create_winner_user_records()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles(id,display_name,country_code,preferred_currency)
  values(new.id,coalesce(new.raw_user_meta_data->>'display_name',''),'TG','XOF') on conflict(id) do nothing;
  insert into public.wallets(user_id,currency,balance_minor) values(new.id,'XOF',0) on conflict(user_id) do nothing;
  insert into public.credit_wallets(user_id,balance) values(new.id,0) on conflict(user_id) do nothing;
  insert into public.user_profiles_private(user_id,phone_e164)
  values(new.id,nullif(new.raw_user_meta_data->>'phone_e164','')) on conflict(user_id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created_winner on auth.users;
create trigger on_auth_user_created_winner after insert on auth.users
for each row execute function private.create_winner_user_records();

alter table public.credit_wallets enable row level security;
alter table public.credit_wallet_ledger enable row level security;
alter table public.user_profiles_private enable row level security;
create policy "Users read own unified credit wallet" on public.credit_wallets
for select to authenticated using ((select auth.uid())=user_id);
create policy "Users read own unified credit ledger" on public.credit_wallet_ledger
for select to authenticated using ((select auth.uid())=user_id);
create policy "Users read own private profile" on public.user_profiles_private
for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.credit_wallets,public.credit_wallet_ledger,public.user_profiles_private from anon,authenticated;
grant select on public.credit_wallets,public.credit_wallet_ledger,public.user_profiles_private to authenticated;

create or replace function private.add_wallet_credits(p_user_id uuid,p_amount bigint,p_entry_type text,p_source_type text,p_source_id uuid,p_idempotency_key text,p_description text default null)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint;
begin
 if p_amount<=0 then raise exception 'Credit amount must be positive'; end if;
 if p_entry_type not in ('subscription_grant','credit_purchase','refund','admin_adjustment') then raise exception 'Invalid credit grant type'; end if;
 insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,idempotency_key,description)
 values(p_user_id,p_amount,p_entry_type,p_source_type,p_source_id,p_idempotency_key,p_description)
 on conflict(idempotency_key) do nothing;
 if not found then select balance into v_balance from public.credit_wallets where user_id=p_user_id; return coalesce(v_balance,0); end if;
 insert into public.credit_wallets(user_id,balance) values(p_user_id,p_amount)
 on conflict(user_id) do update set balance=public.credit_wallets.balance+excluded.balance,updated_at=now()
 returning balance into v_balance;
 return v_balance;
end; $$;

create or replace function private.reserve_wallet_credits(p_user_id uuid,p_generation_job_id uuid,p_credits bigint,p_idempotency_key text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint;
begin
 if p_credits<=0 then raise exception 'Invalid credit reservation'; end if;
 select balance into v_balance from public.credit_wallets where user_id=p_user_id for update;
 if not found or v_balance<p_credits then raise exception 'Insufficient credits'; end if;
 insert into public.credit_wallet_ledger(user_id,amount,entry_type,generation_job_id,idempotency_key,description)
 values(p_user_id,-p_credits,'generation_reserve',p_generation_job_id,p_idempotency_key,'Réservation de crédits')
 on conflict(idempotency_key) do nothing;
 if not found then return v_balance; end if;
 update public.credit_wallets set balance=balance-p_credits,updated_at=now() where user_id=p_user_id returning balance into v_balance;
 update public.generation_jobs set credits_reserved=p_credits,status='reserved',updated_at=now() where id=p_generation_job_id and user_id=p_user_id;
 return v_balance;
end; $$;

create or replace function private.settle_wallet_credits(p_user_id uuid,p_generation_job_id uuid,p_credits bigint,p_success boolean,p_idempotency_key text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_balance bigint;
begin
 if p_credits<=0 then raise exception 'Invalid settlement amount'; end if;
 if p_success then
  insert into public.credit_wallet_ledger(user_id,amount,entry_type,generation_job_id,idempotency_key,description)
  values(p_user_id,0,'generation_consume',p_generation_job_id,p_idempotency_key,'Crédits consommés après génération réussie')
  on conflict(idempotency_key) do nothing;
  update public.generation_jobs set credits_consumed=p_credits,credits_reserved=0,updated_at=now() where id=p_generation_job_id and user_id=p_user_id;
 else
  insert into public.credit_wallet_ledger(user_id,amount,entry_type,generation_job_id,idempotency_key,description)
  values(p_user_id,p_credits,'generation_release',p_generation_job_id,p_idempotency_key,'Restitution après échec')
  on conflict(idempotency_key) do nothing;
  if found then
   insert into public.credit_wallets(user_id,balance) values(p_user_id,p_credits)
   on conflict(user_id) do update set balance=public.credit_wallets.balance+excluded.balance,updated_at=now();
  end if;
  update public.generation_jobs set credits_reserved=0,status='failed',updated_at=now() where id=p_generation_job_id and user_id=p_user_id;
 end if;
 select balance into v_balance from public.credit_wallets where user_id=p_user_id;
 return coalesce(v_balance,0);
end; $$;
revoke all on function private.add_wallet_credits(uuid,bigint,text,text,uuid,text,text) from public,anon,authenticated;
revoke all on function private.reserve_wallet_credits(uuid,uuid,bigint,text) from public,anon,authenticated;
revoke all on function private.settle_wallet_credits(uuid,uuid,bigint,boolean,text) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.add_wallet_credits(uuid,bigint,text,text,uuid,text,text) to service_role;
grant execute on function private.reserve_wallet_credits(uuid,uuid,bigint,text) to service_role;
grant execute on function private.settle_wallet_credits(uuid,uuid,bigint,boolean,text) to service_role;
alter table private.admin_users enable row level security;
alter table private.provider_secret_refs enable row level security;
revoke all on all tables in schema private from anon,authenticated;
