create table if not exists public.scan_notifications (
  id uuid primary key default gen_random_uuid(),
  scan_id uuid not null references public.scans(id) on delete cascade,
  email text not null,
  requester_ip text not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  claim_token uuid,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  unique (scan_id, email)
);

create index if not exists scan_notifications_pending_idx
  on public.scan_notifications (next_attempt_at, created_at)
  where status in ('pending', 'sending');
create index if not exists scan_notifications_ip_idx
  on public.scan_notifications (requester_ip, created_at desc);

alter table public.scan_notifications enable row level security;
revoke all on public.scan_notifications from anon, authenticated;

create or replace function public.subscribe_scan_notification(
  p_scan_id uuid, p_email text, p_requester_ip text
)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext(p_scan_id::text));
  perform pg_advisory_xact_lock(hashtext(p_requester_ip));
  if not exists (
    select 1 from public.scans
    where id = p_scan_id and status in ('queued', 'running', 'completed', 'failed')
      and created_at > now() - interval '1 day'
  ) then raise exception 'scan not found'; end if;
  select id into v_id from public.scan_notifications
    where scan_id = p_scan_id and email = p_email;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.scan_notifications where scan_id = p_scan_id) >= 3 then
    raise exception 'scan notification limit reached';
  end if;
  if (select count(*) from public.scan_notifications
      where requester_ip = p_requester_ip and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'notification rate limit reached';
  end if;
  insert into public.scan_notifications(scan_id, email, requester_ip)
    values (p_scan_id, p_email, p_requester_ip) returning id into v_id;
  return v_id;
end $$;

create or replace function public.claim_scan_notification()
returns setof public.scan_notifications language plpgsql security definer set search_path = public as $$
begin
  update public.scan_notifications set status = 'failed', claim_token = null,
    error = 'Delivery could not be completed'
    where status = 'sending' and claimed_at < now() - interval '5 minutes' and attempts >= 3;
  return query
  update public.scan_notifications n
  set status = 'sending', claim_token = gen_random_uuid(), claimed_at = now(), attempts = attempts + 1
  where n.id = (
    select candidate.id from public.scan_notifications candidate
    join public.scans s on s.id = candidate.scan_id
    where s.status in ('completed', 'failed') and candidate.attempts < 3
      and (candidate.status = 'pending' and candidate.next_attempt_at <= now()
        or candidate.status = 'sending' and candidate.claimed_at < now() - interval '5 minutes')
    order by candidate.created_at for update of candidate skip locked limit 1
  ) returning n.*;
end $$;

revoke all on function public.subscribe_scan_notification(uuid,text,text) from public, anon, authenticated;
revoke all on function public.claim_scan_notification() from public, anon, authenticated;
grant execute on function public.subscribe_scan_notification(uuid,text,text) to service_role;
grant execute on function public.claim_scan_notification() to service_role;
