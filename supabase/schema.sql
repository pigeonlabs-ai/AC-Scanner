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
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists scans_queue_idx on public.scans (created_at) where status = 'queued';
create index if not exists scans_ip_created_idx on public.scans (requester_ip, created_at desc);
create index if not exists scans_target_created_idx on public.scans (target, created_at desc);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id),
  email text not null,
  created_at timestamptz not null default now(),
  unique (scan_id, email)
);

alter table public.scans enable row level security;
alter table public.leads enable row level security;
revoke all on public.scans from anon, authenticated;
revoke all on public.leads from anon, authenticated;

create or replace function public.submit_scan(p_target text, p_requester_ip text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_requester_ip));
  if (select count(*) from public.scans where requester_ip = p_requester_ip and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate limit reached';
  end if;
  select id into v_id from public.scans
    where target = p_target and created_at > now() - interval '10 minutes'
      and status in ('queued','running','completed')
    order by created_at desc limit 1;
  if v_id is not null then return v_id; end if;
  insert into public.scans(target, requester_ip) values (p_target, p_requester_ip) returning id into v_id;
  return v_id;
end $$;

create or replace function public.claim_scan()
returns setof public.scans language plpgsql security definer set search_path = public as $$
begin
  update public.scans set status = 'failed', error = 'Worker interrupted', finished_at = now()
    where status = 'running' and started_at < now() - interval '20 minutes' and attempts >= 2;
  update public.scans set status = 'queued', started_at = null
    where status = 'running' and started_at < now() - interval '20 minutes' and attempts < 2;
  return query
  update public.scans s set status = 'running', started_at = now(), attempts = attempts + 1
  where s.id = (
    select id from public.scans where status = 'queued'
    order by created_at for update skip locked limit 1
  ) returning s.*;
end $$;

create or replace function public.submit_lead(p_scan_id uuid, p_email text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_scan_id::text));
  if not exists (select 1 from public.scans where id = p_scan_id and status = 'completed') then
    raise exception 'scan not completed';
  end if;
  if exists (select 1 from public.leads where scan_id = p_scan_id and email = p_email) then
    return true;
  end if;
  if (select count(*) from public.leads where scan_id = p_scan_id) >= 3 then
    raise exception 'lead limit reached';
  end if;
  insert into public.leads(scan_id, email) values (p_scan_id, p_email);
  return true;
end $$;

revoke all on function public.submit_scan(text,text) from public, anon, authenticated;
revoke all on function public.claim_scan() from public, anon, authenticated;
revoke all on function public.submit_lead(uuid,text) from public, anon, authenticated;
grant execute on function public.submit_scan(text,text) to service_role;
grant execute on function public.claim_scan() to service_role;
grant execute on function public.submit_lead(uuid,text) to service_role;
