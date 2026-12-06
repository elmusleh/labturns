-- Ongoing bookings & day-unique group letters (owner decisions 2026-12-04):
-- 1. Turns remain bookable, resizable, and movable while in progress (until ends_at),
--    so students can spontaneously join an ongoing lab session. Only turns that have
--    ended (ends_at <= now()) are rejected with 'turn_ended'.
-- 2. Group letters continue sequentially across all turns in a session (e.g. turn 1
--    uses A–G, turn 2 uses H–N) so a group letter uniquely identifies both hardware
--    and time on that day, preventing teammates from booking the same letter in
--    different time slots.

-- ---------------------------------------------------------------------------
-- Per-session letter offset helper
-- ---------------------------------------------------------------------------
create function public._slot_letter_offset(p_session_id uuid, p_starts_at timestamptz)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id
    and t.starts_at < p_starts_at
    and k.available;
$$;

revoke execute on function public._slot_letter_offset(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Re-number any existing active bookings in later turns before tightening index
-- ---------------------------------------------------------------------------
drop index if exists public.turns_letter_uniq;

do $$
declare
  v_row record;
  v_offset int;
  v_idx int;
  v_letter text;
begin
  -- Clear letters on turns that are not in the first time slot of their session
  -- and re-assign starting from their slot offset so no two turns in one session share a letter.
  for v_row in
    select t.id, t.session_id, t.starts_at, t.letter
    from public.turns t
    where t.letter is not null
      and t.starts_at > (
        select min(t2.starts_at) from public.turns t2 where t2.session_id = t.session_id
      )
    order by t.session_id, t.starts_at, public._letter_index(t.letter)
  loop
    v_offset := public._slot_letter_offset(v_row.session_id, v_row.starts_at);
    v_idx := v_offset + public._letter_index(v_row.letter);
    -- Ensure uniqueness within the session.
    loop
      v_letter := public._index_letter(v_idx);
      exit when not exists (
        select 1 from public.turns t2
        where t2.session_id = v_row.session_id and t2.id <> v_row.id and t2.letter = v_letter
      );
      v_idx := v_idx + 1;
    end loop;
    update public.turns set letter = v_letter where id = v_row.id;
  end loop;
end;
$$;

create unique index turns_letter_uniq on public.turns (session_id, letter) where letter is not null;
comment on column public.turns.letter is 'Group letter while this unit has active bookings (unique per session); null when free.';

-- ---------------------------------------------------------------------------
-- _assign_letter: lowest free letter starting at this slot's session offset
-- ---------------------------------------------------------------------------
create or replace function public._assign_letter(p_turn_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_letter text;
  i int;
begin
  select t.id, t.session_id, t.starts_at, t.letter into v_turn from public.turns t where t.id = p_turn_id;
  if v_turn.letter is not null then
    return v_turn.letter;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text, 1));
  i := public._slot_letter_offset(v_turn.session_id, v_turn.starts_at);
  loop
    v_letter := public._index_letter(i);
    exit when not exists (
      select 1 from public.turns t where t.session_id = v_turn.session_id and t.letter = v_letter
    );
    i := i + 1;
  end loop;
  update public.turns set letter = v_letter where id = p_turn_id;
  return v_letter;
end;
$$;

revoke execute on function public._assign_letter(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- book_turn: allow booking while in progress (reject only when ends_at <= now())
-- ---------------------------------------------------------------------------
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
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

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

-- ---------------------------------------------------------------------------
-- book_group: validate letter within the slot's [offset, offset + units) range
-- ---------------------------------------------------------------------------
create or replace function public.book_group(
  p_session_id uuid, p_starts_at timestamptz, p_letter text, p_group_id uuid,
  p_kind text, p_seats int default 1, p_open boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offset int;
  v_units int;
  v_idx int;
  v_turn record;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_letter is null or p_letter !~ '^[A-Z]{1,2}$' then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- One letter decision per session at a time.
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));

  -- Existing group at this time: allow joining even if unit count changed later.
  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and t.letter = p_letter;

  if found then
    if v_turn.lab_group_id <> p_group_id then
      raise exception 'group_other_hardware' using errcode = 'P0001';
    end if;
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
  end if;

  -- Reject if the letter is already used by another time in this session.
  if exists (
    select 1 from public.turns t where t.session_id = p_session_id and t.letter = p_letter
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  v_offset := public._slot_letter_offset(p_session_id, p_starts_at);
  select count(*)::int into v_units
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and k.available;

  v_idx := public._letter_index(p_letter);
  if v_idx < v_offset or v_idx >= v_offset + v_units then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- Empty group: take a free unit of the chosen hardware.
  select t.id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at
    and k.lab_group_id = p_group_id and k.available and t.letter is null
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
  order by k.label
  limit 1
  for update of t;
  if not found then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
end;
$$;

-- ---------------------------------------------------------------------------
-- update_booking & move_booking: allow changes while in progress (until ends_at)
-- ---------------------------------------------------------------------------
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
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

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

create or replace function public.move_booking(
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
  v_end timestamptz;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' or v_b.user_id is distinct from v_uid then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  select t.ends_at into v_end from public.turns t where t.id = v_b.turn_id;
  if v_end <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_b.kind, v_b.seats, true);
end;
$$;
