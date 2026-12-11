CREATE OR REPLACE FUNCTION public.winner_admin_dashboard_v2(p_start_date date DEFAULT (CURRENT_DATE - 6), p_end_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_start date := coalesce(p_start_date, current_date - 6);
  v_end date := coalesce(p_end_date, current_date);
  v_result jsonb;
begin
  if not public.is_winner_admin() then
    raise exception 'admin_access_required' using errcode = '42501';
  end if;
  if v_end < v_start then
    raise exception 'invalid_date_range';
  end if;
  if v_end - v_start > 365 then
    raise exception 'date_range_too_large';
  end if;

  select jsonb_build_object(
    'start_date', v_start,
    'end_date', v_end,
    'generated_at', now(),
    'kpis', jsonb_build_object(
      'users_total', (select count(*) from auth.users),
      'users_period', (select count(*) from auth.users where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'revenue_total_xof', coalesce((select sum(amount_minor)::numeric / 100 from public.payment_transactions where status='succeeded' and currency='XOF'),0),
      'revenue_period_xof', coalesce((select sum(amount_minor)::numeric / 100 from public.payment_transactions where status='succeeded' and currency='XOF' and coalesce(confirmed_at,created_at) >= v_start::timestamptz and coalesce(confirmed_at,created_at) < (v_end + 1)::timestamptz),0),
      'payments_pending', (select count(*) from public.payment_transactions where status in ('initiated','pending') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'payments_failed', (select count(*) from public.payment_transactions where status in ('failed','cancelled') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'payments_refunded', (select count(*) from public.payment_transactions where status='refunded' and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'payments_succeeded', (select count(*) from public.payment_transactions where status='succeeded'),
      'generations_total', (select count(*) from public.generation_jobs),
      'generations_period', (select count(*) from public.generation_jobs where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'generations_succeeded', (select count(*) from public.generation_jobs where status::text in ('succeeded','completed') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'generations_failed', (select count(*) from public.generation_jobs where status::text in ('failed','error') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'generations_rejected', (select count(*) from public.generation_jobs where status::text in ('rejected','refused','declined') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'generations_pending', (select count(*) from public.generation_jobs where status::text in ('pending','queued','processing','running','initiated') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'generations_refunded', (select count(*) from public.generation_jobs where status::text in ('refunded','cancelled') and created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),
      'credits_spent_total', coalesce((select sum(coalesce(credits_consumed,0)) from public.generation_jobs),0),
      'credits_spent_period', coalesce((select sum(coalesce(credits_consumed,0)) from public.generation_jobs where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz),0),
      'wallet_credits_total', coalesce((select sum(balance) from public.credit_wallets),0),
      'subscriptions_active', (select count(*) from public.subscriptions where status='active'),
      'providers_active', (select count(*) from public.ai_providers where status::text='active'),
      'providers_total', (select count(*) from public.ai_providers)
    ),
    'daily', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.day::date,
        'signups', (select count(*) from auth.users u where u.created_at >= d.day and u.created_at < d.day + interval '1 day'),
        'generations', (select count(*) from public.generation_jobs j where j.created_at >= d.day and j.created_at < d.day + interval '1 day'),
        'successes', (select count(*) from public.generation_jobs j where j.created_at >= d.day and j.created_at < d.day + interval '1 day' and j.status::text in ('succeeded','completed')),
        'failures', (select count(*) from public.generation_jobs j where j.created_at >= d.day and j.created_at < d.day + interval '1 day' and j.status::text in ('failed','error','rejected','refused','declined')),
        'revenue_xof', coalesce((select sum(p.amount_minor)::numeric / 100 from public.payment_transactions p where p.status='succeeded' and p.currency='XOF' and coalesce(p.confirmed_at,p.created_at) >= d.day and coalesce(p.confirmed_at,p.created_at) < d.day + interval '1 day'),0),
        'credits_spent', coalesce((select sum(j.credits_consumed) from public.generation_jobs j where j.created_at >= d.day and j.created_at < d.day + interval '1 day'),0)
      ) order by d.day), '[]'::jsonb)
      from generate_series(v_start::timestamp, v_end::timestamp, interval '1 day') d(day)
    ),
    'providers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name', p.name, 'status', p.status::text,
        'models_total', (select count(*) from public.ai_models m where m.provider_id=p.id),
        'models_active', (select count(*) from public.ai_models m where m.provider_id=p.id and m.status::text='active'),
        'models_disabled', (select count(*) from public.ai_models m where m.provider_id=p.id and m.status::text='disabled'),
        'models', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', m.id, 'code', m.code, 'name', m.name, 'modality', m.modality::text, 'status', m.status::text,
            'jobs_total', (select count(*) from public.generation_jobs j where j.model_id=m.id and j.created_at >= v_start::timestamptz and j.created_at < (v_end + 1)::timestamptz),
            'jobs_succeeded', (select count(*) from public.generation_jobs j where j.model_id=m.id and j.status::text in ('succeeded','completed') and j.created_at >= v_start::timestamptz and j.created_at < (v_end + 1)::timestamptz),
            'jobs_failed', (select count(*) from public.generation_jobs j where j.model_id=m.id and j.status::text in ('failed','error') and j.created_at >= v_start::timestamptz and j.created_at < (v_end + 1)::timestamptz),
            'jobs_rejected', (select count(*) from public.generation_jobs j where j.model_id=m.id and j.status::text in ('rejected','refused','declined') and j.created_at >= v_start::timestamptz and j.created_at < (v_end + 1)::timestamptz),
            'jobs_pending', (select count(*) from public.generation_jobs j where j.model_id=m.id and j.status::text in ('pending','queued','processing','running','initiated') and j.created_at >= v_start::timestamptz and j.created_at < (v_end + 1)::timestamptz),
            'pricing', (
              select coalesce(jsonb_agg(jsonb_build_object(
                'unit', mp.unit, 'unit_quantity', mp.unit_quantity, 'resolution', mp.resolution,
                'provider_cost_xof', mp.provider_cost_minor::numeric / 100,
                'customer_price_xof', mp.customer_price_minor::numeric / 100,
                'margin_xof', mp.target_margin_minor::numeric / 100,
                'currency', mp.currency
              ) order by mp.valid_from desc), '[]'::jsonb)
              from public.model_pricing mp
              where mp.model_id=m.id and mp.is_active=true
                and mp.valid_from <= now() and (mp.valid_until is null or mp.valid_until > now())
            )
          ) order by m.name), '[]'::jsonb)
          from public.ai_models m where m.provider_id=p.id
        )
      ) order by p.name), '[]'::jsonb)
      from public.ai_providers p
    ),
    'recent_generations', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', j.id, 'user_id', j.user_id, 'email', u.email, 'model', m.name, 'provider', p.name,
        'modality', m.modality::text, 'status', j.status::text,
        'credits', coalesce(j.credits_consumed,j.credits_reserved,0),
        'created_at', j.created_at, 'error', coalesce(j.error_message,j.error_code)
      ) order by j.created_at desc), '[]'::jsonb)
      from (select * from public.generation_jobs where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz order by created_at desc limit 100) j
      left join auth.users u on u.id=j.user_id
      left join public.ai_models m on m.id=j.model_id
      left join public.ai_providers p on p.id=m.provider_id
    ),
    'recent_payments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'email', u.email, 'provider', p.provider, 'amount_xof', p.amount_minor::numeric / 100,
        'currency', p.currency::text, 'status', p.status, 'purpose', p.purpose,
        'created_at', p.created_at, 'confirmed_at', p.confirmed_at, 'provider_reference', p.provider_reference
      ) order by p.created_at desc), '[]'::jsonb)
      from (select * from public.payment_transactions where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz order by created_at desc limit 100) p
      left join auth.users u on u.id=p.user_id
    ),
    'payments_by_provider', (
      select coalesce(jsonb_agg(to_jsonb(stats) order by stats.provider), '[]'::jsonb)
      from (
        select provider, count(*) as count,
          count(*) filter (where status='succeeded') as succeeded,
          count(*) filter (where status in ('initiated','pending')) as pending,
          count(*) filter (where status in ('failed','cancelled')) as failed,
          coalesce(sum(amount_minor) filter (where status='succeeded' and currency='XOF'),0)::numeric / 100 as revenue_xof
        from public.payment_transactions
        where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz
        group by provider
      ) stats
    ),
    'recent_users', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', u.id, 'email', u.email, 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at,
        'display_name', pr.display_name, 'credits', coalesce(w.balance,0)
      ) order by u.created_at desc), '[]'::jsonb)
      from (select * from auth.users where created_at >= v_start::timestamptz and created_at < (v_end + 1)::timestamptz order by created_at desc limit 50) u
      left join public.profiles pr on pr.id=u.id
      left join public.credit_wallets w on w.user_id=u.id
    ),
    'subscriptions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'email', u.email, 'plan', sp.name, 'status', s.status,
        'period_end', s.current_period_end, 'created_at', s.created_at
      ) order by s.created_at desc), '[]'::jsonb)
      from (select * from public.subscriptions order by created_at desc limit 20) s
      left join auth.users u on u.id=s.user_id
      left join public.subscription_plans sp on sp.id=s.plan_id
    )
  ) into v_result;
  return v_result;
end;
$function$
;
revoke all on function public.winner_admin_dashboard_v2(date,date) from public;
grant execute on function public.winner_admin_dashboard_v2(date,date) to authenticated;
