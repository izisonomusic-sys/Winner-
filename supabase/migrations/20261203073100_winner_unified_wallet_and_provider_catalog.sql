-- WINNER: one spendable credit balance for purchases and subscription grants.
insert into public.credit_wallets(user_id,balance)
select user_id, coalesce(sum(balance),0) from public.credit_accounts group by user_id
on conflict(user_id) do update set balance=public.credit_wallets.balance+excluded.balance,updated_at=now();
alter table public.credit_wallets enable row level security;
alter table public.credit_wallet_ledger enable row level security;
alter table public.credit_accounts enable row level security;
alter table public.credit_ledger enable row level security;
drop policy if exists "Users read own unified credit wallet" on public.credit_wallets;
create policy "Users read own unified credit wallet" on public.credit_wallets for select to authenticated using ((select auth.uid())=user_id);
drop policy if exists "Users read own unified credit ledger" on public.credit_wallet_ledger;
create policy "Users read own unified credit ledger" on public.credit_wallet_ledger for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.credit_wallets,public.credit_wallet_ledger,public.credit_accounts,public.credit_ledger from anon,authenticated;
grant select on public.credit_wallets,public.credit_wallet_ledger to authenticated;
create or replace function private.create_winner_user_records()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 insert into public.profiles(id,display_name,country_code,preferred_currency)
 values(new.id,coalesce(nullif(new.raw_user_meta_data->>'display_name',''),split_part(new.email,'@',1)),'TG','XOF')
 on conflict(id) do update set display_name=excluded.display_name,updated_at=now();
 insert into public.wallets(user_id,currency,balance_minor) values(new.id,'XOF',0) on conflict(user_id) do nothing;
 insert into public.credit_wallets(user_id,balance) values(new.id,0) on conflict(user_id) do nothing;
 return new;
end; $$;
create or replace function private.grant_winner_credits(p_user_id uuid,p_credits bigint,p_source_type text,p_source_id uuid,p_idempotency_key text,p_description text default null)
returns bigint language plpgsql security definer set search_path=''
as $$
declare v_balance bigint;
begin
 if p_credits<=0 then raise exception 'Credits must be positive'; end if;
 if p_source_type not in ('subscription','purchase','promotion','refund','admin') then raise exception 'Invalid credit source'; end if;
 insert into public.credit_wallet_ledger(user_id,amount,entry_type,source_type,source_id,idempotency_key,description)
 values(p_user_id,p_credits,case when p_source_type='subscription' then 'subscription_grant' when p_source_type='purchase' then 'credit_purchase' when p_source_type='refund' then 'refund' else 'admin_adjustment' end,p_source_type,p_source_id,p_idempotency_key,p_description)
 on conflict(idempotency_key) do nothing;
 if not found then select balance into v_balance from public.credit_wallets where user_id=p_user_id; return coalesce(v_balance,0); end if;
 insert into public.credit_wallets(user_id,balance) values(p_user_id,p_credits)
 on conflict(user_id) do update set balance=public.credit_wallets.balance+excluded.balance,updated_at=now()
 returning balance into v_balance;
 return v_balance;
end; $$;
revoke all on function private.grant_winner_credits(uuid,bigint,text,uuid,text,text) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.grant_winner_credits(uuid,bigint,text,uuid,text,text) to service_role;
insert into public.ai_providers(code,name,status,supports_webhooks,documentation_url) values
 ('runway','Runway','testing',true,'https://runwayml.com/'),('luma','Luma AI','testing',true,'https://lumalabs.ai/'),
 ('minimax','MiniMax','testing',true,'https://www.minimaxi.com/'),('google','Google AI','testing',true,'https://ai.google.dev/'),
 ('elevenlabs','ElevenLabs','testing',true,'https://elevenlabs.io/'),('meta','Meta AI','testing',false,'https://ai.meta.com/'),
 ('openai','OpenAI','testing',true,'https://platform.openai.com/'),('ideogram','Ideogram','testing',true,'https://ideogram.ai/'),
 ('recraft','Recraft','testing',true,'https://www.recraft.ai/')
on conflict(code) do update set name=excluded.name,status='testing',documentation_url=excluded.documentation_url;
with models(provider_code,code,name,modality,description,capabilities) as (values
 ('higgsfield','kling_4_0','Kling 4.0','video','À valider avec API fournisseur','{"duration":true,"resolution":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','kling_4_flash','Kling 4.0 Flash','video','À valider avec API fournisseur','{"duration":true,"resolution":true,"aspect_ratio":true}'::jsonb),
 ('higgsfield','seedance_2','Seedance 2.0','video','À valider avec API fournisseur','{"duration":true,"resolution":true}'::jsonb),
 ('higgsfield','seedance_25','Seedance 2.5','video','À valider avec API fournisseur','{"duration":true,"resolution":true}'::jsonb),
 ('higgsfield','wan_3','Wan 3.0','video','À valider avec API fournisseur','{"duration":true,"resolution":true}'::jsonb),
 ('minimax','minimax_h3_max','MiniMax H3 Max','video','À valider avec API fournisseur','{"duration":true,"resolution":true}'::jsonb),
 ('runway','runway_gen4','Runway Gen-4','video','Endpoint et accès commercial à vérifier','{}'::jsonb),
 ('luma','luma_ray2','Luma Ray 2','video','Endpoint et accès commercial à vérifier','{}'::jsonb),
 ('fal','flux_schnell','FLUX Schnell','image','À valider avec API fournisseur','{"prompt":true}'::jsonb),
 ('fal','flux_2','FLUX.2','image','À valider avec API fournisseur','{"prompt":true}'::jsonb),
 ('fal','nano_banana_2','Nano Banana 2','image','À valider avec API fournisseur','{"prompt":true,"image_input":true}'::jsonb),
 ('fal','nano_banana_pro','Nano Banana Pro','image','À valider avec API fournisseur','{"prompt":true,"image_input":true}'::jsonb),
 ('openai','gpt_image','GPT Image','image','À valider avec API fournisseur','{"prompt":true}'::jsonb),
 ('ideogram','ideogram','Ideogram','image','Endpoint et accès commercial à vérifier','{}'::jsonb),
 ('recraft','recraft','Recraft','image','Endpoint et accès commercial à vérifier','{}'::jsonb),
 ('fal','z_image_turbo','Z-Image Turbo','image','À valider avec API fournisseur','{"prompt":true}'::jsonb),
 ('stability','stable_image','Stable Image','image','À valider avec API fournisseur','{"prompt":true}'::jsonb),
 ('higgsfield','kling_image','Kling Image','image','Endpoint API à confirmer','{}'::jsonb),
 ('stability','stable_audio','Stable Audio','music','À valider avec API fournisseur','{"prompt":true,"audio":true}'::jsonb),
 ('ace_step','ace_step_music','ACE-Step','music','Open source; hébergement GPU à prévoir','{"prompt":true,"audio":true}'::jsonb),
 ('google','lyria','Google Lyria','music','Accès API et conditions à vérifier','{"prompt":true,"audio":true}'::jsonb),
 ('meta','musicgen','MusicGen','music','Licence et hébergement à vérifier','{"prompt":true,"audio":true}'::jsonb),
 ('elevenlabs','elevenlabs_music','ElevenLabs Music','music','Endpoint et droits commerciaux à confirmer','{"prompt":true,"audio":true}'::jsonb)
)
insert into public.ai_models(provider_id,code,name,modality,description,capabilities,status)
select p.id,m.code,m.name,m.modality::public.model_modality,m.description,m.capabilities,'testing'
from models m join public.ai_providers p on p.code=m.provider_code
on conflict(code) do update set provider_id=excluded.provider_id,name=excluded.name,modality=excluded.modality,description=excluded.description,capabilities=excluded.capabilities,status='testing';
