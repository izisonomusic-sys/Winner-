alter table public.ai_influencers
  add column if not exists created_by_model_id uuid references public.ai_models(id) on delete set null,
  add column if not exists provider_id uuid references public.ai_providers(id) on delete set null,
  add column if not exists reference_prompt text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_influencers_id_user_id_key'
      and conrelid = 'public.ai_influencers'::regclass
  ) then
    alter table public.ai_influencers add constraint ai_influencers_id_user_id_key unique (id, user_id);
  end if;
end $$;

create table if not exists public.ai_influencer_assets (
  id uuid primary key default gen_random_uuid(),
  influencer_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  view_type text not null check (view_type in ('front','back','left_profile','right_profile','portrait','expression','pose','custom')),
  generation_job_id uuid references public.generation_jobs(id) on delete set null,
  model_id uuid references public.ai_models(id) on delete set null,
  provider_id uuid references public.ai_providers(id) on delete set null,
  object_path text not null,
  prompt text,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  constraint ai_influencer_assets_owner_fk
    foreign key (influencer_id, user_id)
    references public.ai_influencers(id, user_id) on delete cascade
);

create index if not exists ai_influencer_assets_owner_idx
  on public.ai_influencer_assets(user_id, influencer_id, created_at desc);

alter table public.ai_influencer_assets enable row level security;

drop policy if exists "Users manage own AI influencer assets" on public.ai_influencer_assets;
create policy "Users manage own AI influencer assets"
  on public.ai_influencer_assets
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.ai_influencer_assets to authenticated;
