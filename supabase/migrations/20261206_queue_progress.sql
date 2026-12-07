alter table public.scans add column if not exists progress jsonb;

create or replace function public.submit_scan(p_target text, p_requester_ip text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(732401);
  perform pg_advisory_xact_lock(hashtext(p_requester_ip));
  select id into v_id from public.scans
    where target = p_target and created_at > now() - interval '10 minutes'
      and status in ('queued','running','completed')
    order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.scans where requester_ip = p_requester_ip and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate limit reached';
  end if;
  if (select count(*) from public.scans where status = 'queued') >= 20 then
    raise exception 'scan queue full';
  end if;
  insert into public.scans(target, requester_ip) values (p_target, p_requester_ip) returning id into v_id;
  return v_id;
end $$;

revoke all on function public.submit_scan(text,text) from public, anon, authenticated;
grant execute on function public.submit_scan(text,text) to service_role;
