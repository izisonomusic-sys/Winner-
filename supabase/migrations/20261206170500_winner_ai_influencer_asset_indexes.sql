
create index if not exists ai_influencer_assets_generation_job_idx on public.ai_influencer_assets(generation_job_id);
create index if not exists ai_influencer_assets_model_idx on public.ai_influencer_assets(model_id);
create index if not exists ai_influencer_assets_provider_idx on public.ai_influencer_assets(provider_id);
create index if not exists ai_influencer_assets_influencer_owner_idx on public.ai_influencer_assets(influencer_id,user_id);
create index if not exists ai_influencers_created_by_model_idx on public.ai_influencers(created_by_model_id);
create index if not exists ai_influencers_provider_idx on public.ai_influencers(provider_id);
