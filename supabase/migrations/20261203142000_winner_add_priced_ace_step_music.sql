-- Add a third priced music generator: ACE-Step through fal.ai.
update public.ai_models
set provider_id=(select id from public.ai_providers where code='fal'),
    name='ACE-Step (fal.ai)',description='Génération musicale via fal.ai; tarif public par seconde.',
    updated_at=now()
where code='ace_step_music';
insert into public.model_pricing(model_id,version,currency,provider_cost_minor,reserve_percent,
 operational_cost_minor,target_margin_minor,payment_fee_percent,customer_price_minor,unit,
 unit_quantity,valid_from,is_active,resolution)
select m.id,1,'XOF',1,15,50,1000,3,100,'second',8,now(),true,'any'
from public.ai_models m where m.code='ace_step_music'
on conflict(model_id,version) do update set
 currency=excluded.currency,provider_cost_minor=excluded.provider_cost_minor,
 reserve_percent=excluded.reserve_percent,operational_cost_minor=excluded.operational_cost_minor,
 target_margin_minor=excluded.target_margin_minor,payment_fee_percent=excluded.payment_fee_percent,
 customer_price_minor=excluded.customer_price_minor,unit=excluded.unit,
 unit_quantity=excluded.unit_quantity,valid_from=excluded.valid_from,
 valid_until=null,is_active=true,resolution='any';
