-- MRO Lab Booking — booking rules, turn generation, reports, retention.
-- All rules live here so two students clicking in the same second cannot
-- overbook a kit (row lock on the turn + per-user advisory lock).

-- ---------------------------------------------------------------------------
-- Turn generation
-- ---------------------------------------------------------------------------
create function public._generate_turns(p_session_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_minutes int;
  v_start timestamptz;
  v_count int := 0;
  v_kit record;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    return 0;
  end if;

  v_minutes := coalesce(v_session.turn_minutes, (select s.turn_minutes from public.settings s where s.id = 1), 60);

  -- Drop turns that have no active bookings, then rebuild the grid. Turns that
  -- hold bookings are kept even if the turn length changed.
  delete from public.turns t
  where t.session_id = p_session_id
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active');

  for v_kit in select k.id from public.kits k loop
    v_start := v_session.starts_at;
    while v_start + make_interval(mins => v_minutes) <= v_session.ends_at loop
      insert into public.turns (session_id, kit_id, starts_at, ends_at)
      values (p_session_id, v_kit.id, v_start, v_start + make_interval(mins => v_minutes))
      on conflict (kit_id, starts_at) do nothing;
      v_count := v_count + 1;
      v_start := v_start + make_interval(mins => v_minutes);
    end loop;
  end loop;
  return v_count;
end;
$$;

create function public.sessions_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.turn_minutes is distinct from old.turn_minutes then
    perform public._generate_turns(new.id);
  end if;
  return null;
end;
$$;
create trigger sessions_generate_turns
  after insert or update on public.sessions
  for each row execute function public.sessions_after_change();

-- A new kit gets turns in every session that has not ended yet.
create function public.kits_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session record;
begin
  for v_session in select s.id from public.sessions s where s.ends_at > now() loop
    perform public._generate_turns(v_session.id);
  end loop;
  return null;
end;
$$;
create trigger kits_generate_turns
  after insert on public.kits
  for each row execute function public.kits_after_insert();

-- Changing the default turn length rebuilds future sessions.
create function public.settings_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session record;
begin
  if new.turn_minutes is distinct from old.turn_minutes then
    for v_session in select s.id from public.sessions s where s.starts_at > now() and s.turn_minutes is null loop
      perform public._generate_turns(v_session.id);
    end loop;
  end if;
  return null;
end;
$$;
create trigger settings_regenerate
  after update on public.settings
  for each row execute function public.settings_after_update();

-- ---------------------------------------------------------------------------
-- Availability (seat counts only — never who booked)
-- ---------------------------------------------------------------------------
create function public.availability(p_lab_id uuid, p_from timestamptz default now(), p_to timestamptz default now() + interval '60 days')
returns table (
  turn_id uuid,
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  kit_id uuid,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total int,
  seats_taken int,
  closed boolean,
  my_booking_id uuid,
  my_kind text,
  my_seats int,
  my_open boolean,
  my_lab_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with lab as (
    select l.lab_group_id from public.labs l where l.id = p_lab_id
  ), cap as (
    select s.seats_per_turn::int as n from public.settings s where s.id = 1
  )
  select
    t.id, se.id, se.kind, se.room, se.note,
    k.id, k.label, k.available,
    t.starts_at, t.ends_at,
    (select n from cap),
    coalesce(agg.taken, 0)::int,
    coalesce(agg.closed, false),
    mine.id, mine.kind, mine.seats::int, mine.open_to_join, mine.lab_id
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  left join lateral (
    select b.id, b.kind, b.seats, b.open_to_join, b.lab_id
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active' and b.user_id = (select auth.uid())
    limit 1
  ) mine on true
  where (select auth.uid()) is not null
    and k.lab_group_id = (select lab_group_id from lab)
    and not se.cancelled
    and t.ends_at > p_from
    and t.starts_at < p_to
  order by t.starts_at, k.label;
$$;

-- Public, login-free schedule: seat counts per turn, nothing personal.
create function public.public_schedule(p_from timestamptz default date_trunc('day', now()), p_to timestamptz default date_trunc('day', now()) + interval '14 days')
returns table (
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort int,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total int,
  seats_taken int,
  closed boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         (select s.seats_per_turn::int from public.settings s where s.id = 1),
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false)
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '62 days'
  order by t.starts_at, g.sort, k.label;
$$;

-- ---------------------------------------------------------------------------
-- Booking rules
-- ---------------------------------------------------------------------------
create function public._turn_load(p_turn_id uuid, p_exclude uuid default null)
returns table (taken int, closed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(b.seats), 0)::int,
         coalesce(bool_or(not b.open_to_join and b.kind in ('team', 'reserved')), false)
  from public.bookings b
  where b.turn_id = p_turn_id and b.status = 'active'
    and (p_exclude is null or b.id <> p_exclude);
$$;

create function public.book_turn(p_turn_id uuid, p_lab_id uuid, p_kind text, p_seats int default 1, p_open boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_turn record;
  v_lab public.labs%rowtype;
  v_cap int;
  v_load record;
  v_seats int := p_seats;
  v_open boolean := p_open;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kind not in ('team', 'solo') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

  -- One booking action per student at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select t.id, t.session_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.starts_at <= now() then raise exception 'turn_started' using errcode = 'P0001'; end if;

  select * into v_lab from public.labs where id = p_lab_id and active;
  if not found or v_lab.lab_group_id <> v_turn.lab_group_id then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;

  if p_kind = 'solo' then
    v_seats := 1;
    v_open := true;
  end if;
  if v_seats is null or v_seats < 1 or v_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.lab_id = p_lab_id and b.status = 'active' and t.ends_at > now()
  ) then
    raise exception 'already_booked_lab' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(p_turn_id);
  if v_load.closed then raise exception 'turn_closed' using errcode = 'P0001'; end if;
  if v_load.taken + v_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, p_lab_id, v_uid, p_kind, v_seats, v_open)
  returning id into v_id;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_id = p_lab_id and w.session_id = v_turn.session_id;

  return v_id;
end;
$$;

create function public.update_booking(p_booking_id uuid, p_seats int, p_open boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_cap int;
  v_load record;
  v_start timestamptz;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found or v_b.status <> 'active' or (v_b.user_id is distinct from v_uid and not public.is_admin()) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if v_b.kind = 'solo' then
    raise exception 'solo_cannot_change' using errcode = 'P0001';
  end if;

  select t.starts_at into v_start from public.turns t where t.id = v_b.turn_id for update;
  if v_start <= now() then raise exception 'turn_started' using errcode = 'P0001'; end if;

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  if p_seats is null or p_seats < 1 or p_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(v_b.turn_id, p_booking_id);
  if v_load.taken + p_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  update public.bookings set seats = p_seats, open_to_join = coalesce(p_open, open_to_join)
  where id = p_booking_id;
end;
$$;

-- Returns what is needed to notify the waitlist.
create function public.cancel_booking(p_booking_id uuid)
returns table (lab_id uuid, session_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_admin boolean := public.is_admin();
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' or (v_b.user_id is distinct from v_uid and not v_admin) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  update public.bookings
  set status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = case when v_b.user_id is not distinct from v_uid then 'user' else 'admin' end
  where id = p_booking_id;

  return query
    select v_b.lab_id, t.session_id, t.starts_at from public.turns t where t.id = v_b.turn_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin actions
-- ---------------------------------------------------------------------------
create function public._require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
end;
$$;

create function public.admin_reserve(p_turn_id uuid, p_lab_id uuid, p_seats int, p_open boolean, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_cap int;
  v_load record;
  v_id uuid;
begin
  perform public._require_admin();
  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.id = p_turn_id for update of t;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;
  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  select * into v_load from public._turn_load(p_turn_id);
  if p_seats < 1 or v_load.taken + p_seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;
  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- Switching a kit off cancels its future bookings and returns who to email.
create function public.set_kit_available(p_kit_id uuid, p_available boolean)
returns table (booking_id uuid, user_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.kits set available = p_available where id = p_kit_id;
  if p_available then
    return;
  end if;
  return query
    update public.bookings b
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'kit_unavailable'
    from public.turns t
    where t.id = b.turn_id and t.kit_id = p_kit_id and b.status = 'active' and t.starts_at > now()
    returning b.id, b.user_id, t.starts_at;
end;
$$;

create function public.set_session_cancelled(p_session_id uuid, p_cancelled boolean)
returns table (booking_id uuid, user_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.sessions set cancelled = p_cancelled where id = p_session_id;
  if not p_cancelled then
    return;
  end if;
  return query
    update public.bookings b
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'session_cancelled'
    from public.turns t
    where t.id = b.turn_id and t.session_id = p_session_id and b.status = 'active'
    returning b.id, b.user_id, t.starts_at;
end;
$$;

create function public.regenerate_turns(p_session_id uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total int := 0;
  v_session record;
begin
  perform public._require_admin();
  for v_session in
    select s.id from public.sessions s
    where (p_session_id is null and s.ends_at > now()) or s.id = p_session_id
  loop
    v_total := v_total + public._generate_turns(v_session.id);
  end loop;
  return v_total;
end;
$$;

-- Supply vs demand per lab, for the coordinator's capacity warning.
create function public.capacity_report()
returns table (
  lab_id uuid,
  lab_code text,
  lab_title text,
  lab_group_id uuid,
  lab_group text,
  students_registered int,
  students_covered int,
  students_left int,
  group_seats_left int,
  group_kits int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Called by admins from the app, or by the service role from the daily job.
  if auth.role() <> 'service_role' then
    perform public._require_admin();
  end if;

  return query
  with st as (select * from public.settings where id = 1),
  students as (
    select u.id from auth.users u, st
    where lower(split_part(u.email, '@', 2)) = any (st.allowed_domains)
      and lower(u.email) not in (select a.email from public.admins a)
  ),
  covered as (
    select b.lab_id, b.user_id from public.bookings b where b.status = 'active' and b.user_id is not null
    union
    select w.lab_id, w.user_id from public.walkin_done w
  ),
  supply as (
    select k.lab_group_id,
           sum(greatest(st.seats_per_turn - coalesce(agg.taken, 0), 0)
               * case when coalesce(agg.closed, false) then 0 else 1 end)::int as seats_left
    from public.turns t
    join public.kits k on k.id = t.kit_id and k.available
    join public.sessions se on se.id = t.session_id and not se.cancelled
    cross join st
    left join lateral (
      select sum(b.seats) as taken,
             bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
      from public.bookings b where b.turn_id = t.id and b.status = 'active'
    ) agg on true
    where t.starts_at > now()
      and (st.last_regular_day is null
           or (t.starts_at at time zone st.timezone)::date <= st.last_regular_day)
    group by k.lab_group_id
  )
  select l.id, l.code, l.title, g.id, g.name,
         (select count(*) from students)::int,
         (select count(distinct c.user_id) from covered c join students s on s.id = c.user_id where c.lab_id = l.id)::int,
         ((select count(*) from students)
          - (select count(distinct c.user_id) from covered c join students s on s.id = c.user_id where c.lab_id = l.id))::int,
         coalesce((select sp.seats_left from supply sp where sp.lab_group_id = g.id), 0),
         (select count(*) from public.kits k where k.lab_group_id = g.id and k.available)::int
  from public.labs l
  join public.lab_groups g on g.id = l.lab_group_id
  where l.active
  order by g.sort, l.sort;
end;
$$;

-- ---------------------------------------------------------------------------
-- Server-only helpers (service role)
-- ---------------------------------------------------------------------------
create function public.emails_for_users(p_ids uuid[])
returns table (user_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text from auth.users u where u.id = any (p_ids);
$$;

-- Fixed-window rate limiter. Returns true when the call is allowed.
create function public.rate_limit_hit(p_key text, p_limit int, p_window_seconds int)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.rate_limits%rowtype;
begin
  insert into public.rate_limits as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
    set hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning * into v_row;
  return v_row.hits <= p_limit;
end;
$$;

-- Deletes all personal data once settings.delete_after has passed (P7).
create function public.purge_personal_data(p_force boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_due date;
  v_users int;
begin
  select s.delete_after into v_due from public.settings s where s.id = 1;
  if not p_force and (v_due is null or current_date <= v_due) then
    return 'not_due';
  end if;
  delete from public.bookings;
  delete from public.waitlist;
  delete from public.walkin_done;
  delete from public.rate_limits;
  delete from auth.users u where lower(u.email) not in (select a.email from public.admins a);
  get diagnostics v_users = row_count;
  return format('purged; %s accounts deleted', v_users);
end;
$$;

create function public.cleanup_rate_limits()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.rate_limits where window_start < now() - interval '1 day';
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: deny by default, then grant exactly what is needed.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.availability(uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.public_schedule(timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.book_turn(uuid, uuid, text, int, boolean) to authenticated;
grant execute on function public.update_booking(uuid, int, boolean) to authenticated;
grant execute on function public.cancel_booking(uuid) to authenticated;
grant execute on function public.admin_reserve(uuid, uuid, int, boolean, text) to authenticated;
grant execute on function public.set_kit_available(uuid, boolean) to authenticated;
grant execute on function public.set_session_cancelled(uuid, boolean) to authenticated;
grant execute on function public.regenerate_turns(uuid) to authenticated;
grant execute on function public.capacity_report() to authenticated, service_role;

grant execute on function public.emails_for_users(uuid[]) to service_role;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
grant execute on function public.purge_personal_data(boolean) to service_role;
grant execute on function public.cleanup_rate_limits() to service_role;

alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
