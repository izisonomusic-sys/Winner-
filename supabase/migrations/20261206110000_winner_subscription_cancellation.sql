create or replace function public.request_subscription_cancellation(p_subscription_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_subscription public.subscriptions%rowtype;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into v_subscription
  from public.subscriptions
  where id=p_subscription_id and user_id=v_user
  for update;
  if not found then raise exception 'SUBSCRIPTION_NOT_FOUND'; end if;
  if v_subscription.status <> 'active' then
    return jsonb_build_object('ok',false,'message','Cet abonnement n’est plus actif.');
  end if;
  if v_subscription.cancel_at_period_end then
    return jsonb_build_object('ok',true,'cancel_at_period_end',true,'already_requested',true);
  end if;
  update public.subscriptions
  set cancel_at_period_end=true,updated_at=now()
  where id=p_subscription_id and user_id=v_user;
  return jsonb_build_object('ok',true,'cancel_at_period_end',true,'current_period_end',v_subscription.current_period_end);
end;
$$;
revoke all on function public.request_subscription_cancellation(uuid) from public,anon;
grant execute on function public.request_subscription_cancellation(uuid) to authenticated;
