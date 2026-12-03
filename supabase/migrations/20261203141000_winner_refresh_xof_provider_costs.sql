-- Refresh conservative XOF provider costs using 1 USD = 605 XOF (rounded up per billing unit).
update public.model_pricing mp set provider_cost_minor=v.cost,valid_from=now(),valid_until=null,is_active=true
from (values
 ('wan_3',23::bigint),('kling_4_flash',39::bigint),('seedance_2',49::bigint),
 ('seedance_25',72::bigint),('kling_4_0',77::bigint),
 ('flux_schnell',2::bigint),('z_image_turbo',4::bigint),
 ('nano_banana_2',49::bigint),('nano_banana_pro',91::bigint),
 ('stable_audio',49::bigint),('lyria',49::bigint)
) as v(code,cost)
join public.ai_models m on m.code=v.code
where mp.model_id=m.id and mp.version=1;
