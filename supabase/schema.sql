create extension if not exists pgcrypto;

create table if not exists public.scans (
  id uuid primary key default gen_random_uuid(),
  target text not null,
  requester_ip text not null,
  status text not null default 'queued' check (status in ('queued','running','completed','failed')),
  report jsonb,
  raw_cbom jsonb,
  raw_stats jsonb,
  error text,
  progress jsonb,
  claim_token uuid,
  heartbeat_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists scans_queue_idx on public.scans (created_at) where status = 'queued';
create index if not exists scans_ip_created_idx on public.scans (requester_ip, created_at desc);
create index if not exists scans_target_created_idx on public.scans (target, created_at desc);

alter table public.scans enable row level security;
alter table public.scans add column if not exists progress jsonb;
alter table public.scans add column if not exists claim_token uuid;
alter table public.scans add column if not exists heartbeat_at timestamptz;
revoke all on public.scans from anon, authenticated;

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

create or replace function public.claim_scan()
returns setof public.scans language plpgsql security definer set search_path = public as $$
begin
  update public.scans set status = 'failed', error = 'Worker interrupted', finished_at = now(), claim_token = null
    where status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '20 minutes' and attempts >= 2;
  update public.scans set status = 'queued', started_at = null, claim_token = null, heartbeat_at = null, progress = null
    where status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '20 minutes' and attempts < 2;
  return query
  update public.scans s set status = 'running', started_at = now(), heartbeat_at = now(),
    claim_token = gen_random_uuid(), attempts = attempts + 1
  where s.id = (
    select id from public.scans where status = 'queued'
    order by created_at for update skip locked limit 1
  ) returning s.*;
end $$;

revoke all on function public.submit_scan(text,text) from public, anon, authenticated;
revoke all on function public.claim_scan() from public, anon, authenticated;
grant execute on function public.submit_scan(text,text) to service_role;
grant execute on function public.claim_scan() to service_role;
