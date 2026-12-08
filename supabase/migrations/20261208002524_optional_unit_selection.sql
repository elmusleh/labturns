-- Optional per-booking unit selection. The existing book_group() path remains
-- the automatic-assignment default; this function is only used when a student
-- explicitly chooses a free unit from a hardware type that allows unit choice.
create or replace function public.book_group_selected(
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_kit_id uuid default null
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
  v_kit record;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kit_id is null then
    return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, p_kind, p_seats, p_open);
  end if;
  if p_letter is null or p_letter !~ '^[A-Z]{1,2}$' then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  select k.id, k.lab_group_id
    into v_kit
  from public.kits k
  join public.lab_groups g on g.id = k.lab_group_id
  where k.id = p_kit_id
    and k.available
    and g.id = p_group_id
    and g.allow_unit_choice;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  -- Keep the group-letter decision and the selected unit assignment atomic.
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));

  -- Existing groups already have a physical unit. A selected unit must match it.
  select t.id, t.kit_id, k.lab_group_id
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id
    and t.starts_at = p_starts_at
    and t.letter = p_letter;
  if found then
    if v_turn.lab_group_id <> p_group_id then
      raise exception 'group_other_hardware' using errcode = 'P0001';
    end if;
    if v_turn.kit_id <> p_kit_id then
      raise exception 'specific_unit_unavailable' using errcode = 'P0001';
    end if;
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
  end if;

  if exists (
    select 1 from public.turns t
    where t.session_id = p_session_id and t.letter = p_letter
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  v_offset := public._slot_letter_offset(p_session_id, p_starts_at);
  select count(*)::int into v_units
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id
    and t.starts_at = p_starts_at
    and k.available;

  v_idx := public._letter_index(p_letter);
  if v_idx < v_offset or v_idx >= v_offset + v_units then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  select t.id into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id
    and t.starts_at = p_starts_at
    and k.id = p_kit_id
    and k.available
    and t.letter is null
    and not exists (
      select 1 from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    )
  for update of t;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
end;
$$;

revoke execute on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid) from public, anon;
grant execute on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid) to authenticated;

-- Let a student change the physical unit for a private booking without changing
-- its time, group, seats, or booking id. Shared groups stay fixed to one unit.
create or replace function public.change_booking_unit(p_booking_id uuid, p_kit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_booking record;
  v_target record;
  v_group_bookings int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select b.id, b.user_id, b.status, b.turn_id, t.session_id, t.starts_at, t.ends_at,
         t.letter, t.kit_id as current_kit_id, k.lab_group_id
    into v_booking
  from public.bookings b
  join public.turns t on t.id = b.turn_id
  join public.kits k on k.id = t.kit_id
  where b.id = p_booking_id
  for update of b;
  if not found or v_booking.status <> 'active' or v_booking.user_id is distinct from v_uid then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if v_booking.ends_at <= now() then
    raise exception 'turn_ended' using errcode = 'P0001';
  end if;
  if v_booking.current_kit_id = p_kit_id then
    return;
  end if;

  select count(*)::int into v_group_bookings
  from public.bookings b
  where b.turn_id = v_booking.turn_id and b.status = 'active';
  if v_group_bookings > 1 then
    raise exception 'unit_change_group_shared' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_booking.session_id::text, 1));
  select t.id, k.lab_group_id
    into v_target
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  where t.session_id = v_booking.session_id
    and t.starts_at = v_booking.starts_at
    and k.id = p_kit_id
    and k.available
    and k.lab_group_id = v_booking.lab_group_id
    and g.allow_unit_choice
    and t.letter is null
    and not exists (
      select 1 from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    )
  for update of t;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = null where id = v_booking.turn_id;
  update public.turns set letter = v_booking.letter where id = v_target.id;
  update public.bookings set turn_id = v_target.id where id = p_booking_id;
end;
$$;

revoke execute on function public.change_booking_unit(uuid, uuid) from public, anon;
grant execute on function public.change_booking_unit(uuid, uuid) to authenticated;
