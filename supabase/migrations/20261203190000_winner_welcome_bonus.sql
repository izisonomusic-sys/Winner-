-- Give every account a one-time 10-credit welcome grant.
create or replace function private.create_winner_user_records()
returns trigger language plpgsql security definer set search_path='' as $function$
begin
 insert into public.profiles(id,display_name,country_code,preferred_currency)
 values(new.id,coalesce(nullif(new.raw_user_meta_data->>'display_name',''),split_part(new.email,'@',1)),'TG','XOF')
 on conflict(id) do update set display_name=excluded.display_name,updated_at=now();
 insert into public.wallets(user_id,currency,balance_minor) values(new.id,'XOF',0) on conflict(user_id) do nothing;
 insert into public.credit_wallets(user_id,balance) values(new.id,0) on conflict(user_id) do nothing;
 if not exists(select 1 from public.credit_wallet_ledger where idempotency_key='welcome-bonus:'||new.id::text) then
  update public.credit_wallets set balance=balance+10,updated_at=now() where user_id=new.id;
  insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,idempotency_key,description)
  values(new.id,10,'admin_adjustment','welcome_bonus','welcome-bonus:'||new.id::text,'10 crédits de bienvenue')
  on conflict(idempotency_key) do nothing;
 end if;
 return new;
end; $function$;

insert into public.credit_wallets(user_id,balance)
select id,0 from auth.users on conflict(user_id) do nothing;

with eligible as (
 select u.id from auth.users u
 where not exists(select 1 from public.credit_wallet_ledger l where l.idempotency_key='welcome-bonus:'||u.id::text)
 for update
)
update public.credit_wallets w set balance=w.balance+10,updated_at=now()
from eligible e where w.user_id=e.id;

insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,idempotency_key,description)
select u.id,10,'admin_adjustment','welcome_bonus','welcome-bonus:'||u.id::text,'10 crédits de bienvenue — attribution initiale'
from auth.users u on conflict(idempotency_key) do nothing;
