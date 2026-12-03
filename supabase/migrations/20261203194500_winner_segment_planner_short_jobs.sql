create or replace function public.plan_video_segments(p_job_id uuid,p_max_clip_seconds integer)
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare v_job public.generation_jobs%rowtype;v_duration integer;v_count integer;i integer;
begin
 if coalesce(current_setting('request.jwt.claim.role',true),'')<>'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if p_max_clip_seconds<5 or p_max_clip_seconds>60 then raise exception 'INVALID_CLIP_LIMIT';end if;
 select * into v_job from public.generation_jobs where id=p_job_id for update;
 if not found then raise exception 'JOB_NOT_FOUND';end if;
 v_duration:=(v_job.parameters->>'duration_seconds')::integer;
 if v_duration<=p_max_clip_seconds or v_duration>300 then raise exception 'SEGMENT_PLANNER_EXPECTS_DURATION_ABOVE_CLIP_LIMIT_AND_UP_TO_5_MINUTES';end if;
 if exists(select 1 from public.generation_segments where generation_job_id=p_job_id) then
  return (select count(*)::integer from public.generation_segments where generation_job_id=p_job_id);
 end if;
 for i in 0..ceil(v_duration::numeric/p_max_clip_seconds)::integer-1 loop
  insert into public.generation_segments(generation_job_id,segment_index,start_seconds,duration_seconds,prompt)
  values(p_job_id,i,i*p_max_clip_seconds,least(p_max_clip_seconds,v_duration-i*p_max_clip_seconds),v_job.prompt);
 end loop;
 select count(*)::integer into v_count from public.generation_segments where generation_job_id=p_job_id;
 update public.generation_jobs set status='processing',updated_at=now() where id=p_job_id;
 return v_count;
end; $$;