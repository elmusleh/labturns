-- Optional per-hardware upcoming booking cap (`projects.max_bookings_per_hardware`).
-- Prevents one student from holding multiple upcoming turns on the same scarce kit
-- while still letting them book different hardware types freely. Enforced atomically
-- inside `book_turn` (which also backs `book_group` and `move_booking`) and `claim_seat`.

alter table public.projects
  add column if not exists max_bookings_per_hardware smallint
  check (max_bookings_per_hardware is null or max_bookings_per_hardware between 1 and 20);

comment on column public.projects.max_bookings_per_hardware is
  'Optional cap on upcoming active bookings one student may hold for the same hardware type (lab_group); null = no per-hardware cap.';

create or replace function public.book_turn(
  p_turn_id uuid,
  p_lab_id uuid,
  p_kind text,
  p_seats integer default 1,
  p_open boolean default true
)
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
  v_hw_limit int;
  v_window int;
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

  select t.id, t.session_id, t.project_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  perform public._require_bookable(v_turn.project_id);
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select p.seats_per_turn, p.max_upcoming_bookings, p.max_bookings_per_hardware, p.booking_window_days
    into v_cap, v_limit, v_hw_limit, v_window
  from public.projects p where p.id = v_turn.project_id;

  if v_window is not null and v_turn.starts_at > now() + make_interval(days => v_window) then
    raise exception 'booking_too_early' using errcode = 'P0001';
  end if;

  if p_lab_id is not null and not exists (
    select 1 from public.labs l where l.id = p_lab_id and l.active and l.lab_group_id = v_turn.lab_group_id
  ) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  if p_kind = 'solo' then
    v_seats := 1;
  end if;
  if v_seats is null or v_seats < 1 or v_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  -- Optional overall upcoming-booking cap set by the coordinator, counted within this project.
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and b.project_id = v_turn.project_id and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Optional per-hardware upcoming-booking cap set by the coordinator, counted within this project.
  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.user_id = v_uid
      and b.status = 'active'
      and b.project_id = v_turn.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- A person can't be in two places at once, whichever project.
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

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, v_turn.project_id, p_lab_id, v_uid, p_kind, v_seats, true)
  returning id into v_id;

  delete from public.waitlist w
  where w.user_id = v_uid
    and w.lab_group_id = v_turn.lab_group_id
    and (
      w.session_id is null
      or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at))
    );

  return v_id;
end;
$$;

create or replace function public.claim_seat(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.bookings%rowtype;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_new_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  -- One booking action per claimant at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if v_src.user_id is not distinct from v_uid then
    raise exception 'cannot_claim_own' using errcode = 'P0001';
  end if;
  if v_src.seats < 2 then
    raise exception 'no_claimable_seat' using errcode = 'P0001';
  end if;
  perform public._require_bookable(v_src.project_id);

  select t.id, t.session_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = v_src.turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  -- Respect the project's optional overall and per-hardware upcoming-booking caps.
  select p.max_upcoming_bookings, p.max_bookings_per_hardware
    into v_limit, v_hw_limit
  from public.projects p where p.id = v_src.project_id;

  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and b.project_id = v_src.project_id and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.user_id = v_uid
      and b.status = 'active'
      and b.project_id = v_src.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- Claimant cannot already hold a booking at this time (including in this same group).
  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  -- Atomically transfer 1 seat from the team booking to the claimant's own booking.
  update public.bookings
  set seats = v_src.seats - 1,
      kind = case when v_src.kind = 'reserved' then 'reserved' when v_src.seats - 1 > 1 then 'team' else 'solo' end
  where id = v_src.id;

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join)
  values (v_src.turn_id, v_src.project_id, v_src.lab_id, v_uid, 'solo', 1, true)
  returning id into v_new_id;

  delete from public.waitlist w
  where w.user_id = v_uid
    and w.lab_group_id = v_turn.lab_group_id
    and (
      w.session_id is null
      or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at))
    );

  return v_new_id;
end;
$$;

notify pgrst, 'reload schema';
