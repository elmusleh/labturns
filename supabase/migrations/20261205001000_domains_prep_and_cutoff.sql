-- 1. Allow staff/professor @th-deg.de emails alongside @stud.th-deg.de.
-- 2. Populate actionable "Before your turn" prep checklists in lab_groups.note.
-- 3. Close *new* ongoing bookings in the final 15 minutes before ends_at
--    (updates and cancellations remain allowed until ends_at).

update public.settings
set allowed_domains = array_append(allowed_domains, 'th-deg.de')
where id = 1 and not ('th-deg.de' = any(allowed_domains));

update public.lab_groups
set note = 'Install Arduino IDE 2 + CH340 driver and Python (pyserial, numpy, matplotlib) before arriving. For Lab 2, bring your signed Lab 1 parameter table.'
where name like 'Pendulum cart%';

update public.lab_groups
set note = 'Install Arduino IDE 2 + CH340 driver and download the ELEGOO Tumbller code before arriving. Batteries are provided in the lab — do not charge on the robot.'
where name like 'Tumbller robot%';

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
  if v_turn.ends_at - interval '15 minutes' <= now() then raise exception 'turn_ending_soon' using errcode = 'P0001'; end if;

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
