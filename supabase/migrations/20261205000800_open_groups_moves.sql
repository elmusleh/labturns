-- Simpler, fairer booking rules (owner decisions 2026-12-05):
-- 1. Students may hold as many upcoming bookings as they need. The coordinator can
--    set a cap later (settings.max_upcoming_bookings, null = no cap). Overlapping
--    bookings stay impossible: nobody can be in two groups at once.
-- 2. Groups are always open until they hold 5 people: students no longer close a
--    group (p_open is ignored for student bookings).
-- 3. A booking's size can change either way (1 ↔ team).
-- 4. move_booking(): free a booking and take another in one step.

alter table public.settings add column max_upcoming_bookings smallint check (max_upcoming_bookings between 1 and 50);
comment on column public.settings.max_upcoming_bookings is 'Most upcoming bookings one student may hold; null = no limit.';

-- Existing closed student bookings become open.
update public.bookings set open_to_join = true where kind in ('team', 'solo') and not open_to_join;

-- p_open is kept in the signature for compatibility but ignored: groups stay open.
create or replace function public.book_turn(p_turn_id uuid, p_lab_id uuid, p_kind text, p_seats int default 1, p_open boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_turn record;
  v_cap int;
  v_load record;
  v_seats int := p_seats;
  v_limit int;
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

  if p_lab_id is not null and not exists (
    select 1 from public.labs l where l.id = p_lab_id and l.active and l.lab_group_id = v_turn.lab_group_id
  ) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  if p_kind = 'solo' then
    v_seats := 1;
  end if;
  if v_seats is null or v_seats < 1 or v_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  -- Optional cap set by the coordinator (null = as many bookings as needed).
  select s.max_upcoming_bookings into v_limit from public.settings s where s.id = 1;
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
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

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, p_lab_id, v_uid, p_kind, v_seats, true)
  returning id into v_id;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_group_id = v_turn.lab_group_id and w.session_id = v_turn.session_id;

  return v_id;
end;
$$;

create or replace function public.update_booking(p_booking_id uuid, p_seats int, p_open boolean)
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
  v_turn record;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found or v_b.status <> 'active' or (v_b.user_id is distinct from v_uid and not public.is_admin()) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  select t.starts_at, t.ends_at, t.session_id into v_turn from public.turns t where t.id = v_b.turn_id for update;
  if v_turn.starts_at <= now() then raise exception 'turn_started' using errcode = 'P0001'; end if;

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  if p_seats is null or p_seats < 1 or p_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(v_b.turn_id, p_booking_id);
  if v_load.taken + p_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;
  if p_seats > v_b.seats then
    perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, p_seats, p_booking_id);
  end if;

  -- 1 seat = "just me"; more = a team booking. Student groups always stay open.
  update public.bookings
  set seats = p_seats,
      kind = case when v_b.kind = 'reserved' then 'reserved' when p_seats > 1 then 'team' else 'solo' end,
      open_to_join = case when v_b.kind = 'reserved' then coalesce(p_open, open_to_join) else true end
  where id = p_booking_id;
end;
$$;

-- Move a booking to another time, group or hardware in one transaction:
-- if the new booking fails, the old one is kept.
create function public.move_booking(
  p_booking_id uuid, p_session_id uuid, p_starts_at timestamptz, p_letter text, p_group_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_start timestamptz;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' or v_b.user_id is distinct from v_uid then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  select t.starts_at into v_start from public.turns t where t.id = v_b.turn_id;
  if v_start <= now() then raise exception 'turn_started' using errcode = 'P0001'; end if;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_b.kind, v_b.seats, true);
end;
$$;

revoke execute on function public.move_booking(uuid, uuid, timestamptz, text, uuid) from public, anon;
grant execute on function public.move_booking(uuid, uuid, timestamptz, text, uuid) to authenticated;
