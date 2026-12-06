-- Date-first booking by hardware type, and room capacity per session.
--
-- 1. Students no longer pick a lab first: they pick a day, a time and a hardware
--    type ("Pendulum cart", "Tumbller robot"); book_slot() assigns a free unit.
-- 2. sessions.max_people caps how many people can be booked at the same time in
--    a session (e.g. 30 in the lab room on Fridays and Mondays). Null = only the
--    hardware limits it (Wednesdays use the lab room and classroom C120).
-- 3. Hardware names from the lab sheets (Lab 1–2: tloinny pendulum cart on an
--    Arduino Uno; Lab 3: ELEGOO Tumbller on an Arduino Nano).

-- ---------------------------------------------------------------------------
-- Room capacity
-- ---------------------------------------------------------------------------
alter table public.sessions
  add column max_people smallint check (max_people between 1 and 500);
comment on column public.sessions.max_people is
  'Most people booked at the same time in this session across all hardware (room size). Null = no room limit.';

-- ---------------------------------------------------------------------------
-- Names that match the lab sheets (only rows still carrying the seeded names)
-- ---------------------------------------------------------------------------
update public.lab_groups set name = 'Pendulum cart · Labs 1–2',
  note = 'tloinny pendulum cart: cart on a rail, 12 V motor, Arduino Uno with motor shield. Used in Lab 1 and Lab 2.'
where name = 'Labs 1–2';
update public.lab_groups set name = 'Tumbller robot · Lab 3',
  note = 'ELEGOO Tumbller self-balancing robot (Arduino Nano, MPU-6050). Used in Lab 3.'
where name = 'Lab 3';

update public.kits k set label = 'Cart ' || v.n
from (values ('Kit A', '1'), ('Kit B', '2'), ('Kit C', '3'), ('Kit D', '4')) as v(old, n)
where k.label = v.old;
update public.kits set label = replace(label, 'Robot ', 'Tumbller ') where label like 'Robot %';

update public.sessions set room = 'Lab room + classroom C120' where room = 'C120 / lab';
update public.sessions set room = 'Lab room', max_people = coalesce(max_people, 30) where room = 'Lab';

-- ---------------------------------------------------------------------------
-- Room check used by book_turn() and update_booking()
-- ---------------------------------------------------------------------------
create function public._room_check(p_session_id uuid, p_start timestamptz, p_end timestamptz, p_add int, p_exclude uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max int;
  v_taken int;
begin
  -- Locking the session row serialises room checks for that session.
  select se.max_people into v_max from public.sessions se where se.id = p_session_id for update;
  if v_max is null then
    return;
  end if;
  select coalesce(sum(b.seats), 0)::int into v_taken
  from public.bookings b
  join public.turns t on t.id = b.turn_id
  where t.session_id = p_session_id
    and b.status = 'active'
    and t.starts_at < p_end and t.ends_at > p_start
    and (p_exclude is null or b.id <> p_exclude);
  if v_taken + p_add > v_max then
    raise exception 'room_full' using errcode = 'P0001';
  end if;
end;
$$;

-- book_turn: unchanged rules plus the room check.
create or replace function public.book_turn(p_turn_id uuid, p_lab_id uuid, p_kind text, p_seats int default 1, p_open boolean default true)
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

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);

  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, p_lab_id, v_uid, p_kind, v_seats, v_open)
  returning id into v_id;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_id = p_lab_id and w.session_id = v_turn.session_id;

  return v_id;
end;
$$;

-- update_booking: unchanged rules plus the room check when a team grows.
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
  if v_b.kind = 'solo' then
    raise exception 'solo_cannot_change' using errcode = 'P0001';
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

  update public.bookings set seats = p_seats, open_to_join = coalesce(p_open, open_to_join)
  where id = p_booking_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- book_slot: book a hardware type at a time; the database picks the unit.
-- Teams get the emptiest unit; single seats join a unit that already has
-- people (so half-empty turns fill up) before opening an empty one.
-- ---------------------------------------------------------------------------
create function public.book_slot(
  p_session_id uuid, p_group_id uuid, p_starts_at timestamptz,
  p_lab_id uuid, p_kind text, p_seats int default 1, p_open boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cand record;
  v_msg text;
  v_last text := 'slot_full';
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  for v_cand in
    select t.id as tid, coalesce(l.taken, 0) as taken, coalesce(l.closed, false) as closed
    from public.turns t
    join public.kits k on k.id = t.kit_id
    left join lateral (
      select sum(b.seats)::int as taken,
             bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
      from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    ) l on true
    where t.session_id = p_session_id
      and k.lab_group_id = p_group_id
      and t.starts_at = p_starts_at
      and k.available
    order by
      case when p_kind = 'solo' and coalesce(l.taken, 0) > 0 then 0 else 1 end,
      case when p_kind = 'solo' then -coalesce(l.taken, 0) else coalesce(l.taken, 0) end,
      k.label
  loop
    continue when v_cand.closed;
    begin
      return public.book_turn(v_cand.tid, p_lab_id, p_kind, p_seats, p_open);
    exception when sqlstate 'P0001' then
      get stacked diagnostics v_msg = message_text;
      if v_msg in ('not_enough_seats', 'turn_closed') then
        v_last := 'not_enough_seats';
      else
        raise;
      end if;
    end;
  end loop;

  raise exception '%', v_last using errcode = 'P0001';
end;
$$;

-- ---------------------------------------------------------------------------
-- public_schedule: add turn id, hardware group id and the room limit.
-- ---------------------------------------------------------------------------
drop function public.public_schedule(timestamptz, timestamptz);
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
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people int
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
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int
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
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

revoke execute on function public._room_check(uuid, timestamptz, timestamptz, int, uuid) from public, anon, authenticated;
revoke execute on function public.book_slot(uuid, uuid, timestamptz, uuid, text, int, boolean) from public, anon;
revoke execute on function public.public_schedule(timestamptz, timestamptz) from public;
grant execute on function public.book_slot(uuid, uuid, timestamptz, uuid, text, int, boolean) to authenticated;
grant execute on function public.public_schedule(timestamptz, timestamptz) to anon, authenticated;
