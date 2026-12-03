-- WINNER public newsletter and authoritative generation quote endpoint.
create table if not exists public.newsletter_subscribers (
 id uuid primary key default gen_random_uuid(), email text not null,
 created_at timestamptz not null default now(),
 constraint newsletter_email_lowercase check(email=lower(email)),
 constraint newsletter_email_unique unique(email)
);
alter table public.newsletter_subscribers enable row level security;
revoke all on public.newsletter_subscribers from anon,authenticated;
grant insert on public.newsletter_subscribers to anon,authenticated;
create policy "Anyone can subscribe to newsletter" on public.newsletter_subscribers
for insert to anon,authenticated with check(email=lower(email) and length(email)<=254);
revoke select,update,delete on public.newsletter_subscribers from anon,authenticated;
alter table public.model_pricing add column if not exists resolution text not null default 'any';
create or replace function public.quote_generation_credits(p_model_id uuid,p_duration_seconds integer,p_resolution text default '720p')
returns table(price_minor bigint,credits bigint,pricing_unit text)
language sql stable security invoker set search_path=public
as $$
 select case when mp.unit='second' then ceil(mp.customer_price_minor::numeric*p_duration_seconds/mp.unit_quantity)::bigint else mp.customer_price_minor end,
 ceil((case when mp.unit='second' then mp.customer_price_minor::numeric*p_duration_seconds/mp.unit_quantity else mp.customer_price_minor::numeric end)/100)::bigint,
 mp.unit
 from public.model_pricing mp
 where mp.model_id=p_model_id and mp.is_active=true and mp.valid_from<=now()
 and (mp.valid_until is null or mp.valid_until>now())
 and (mp.resolution='any' or mp.resolution=p_resolution)
 order by (mp.resolution=p_resolution) desc,mp.valid_from desc limit 1;
$$;
grant execute on function public.quote_generation_credits(uuid,integer,text) to authenticated;
