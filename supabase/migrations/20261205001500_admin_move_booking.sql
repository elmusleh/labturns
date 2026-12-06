-- Atomic admin action to move an active booking to another group/bench
-- at the same session, time, and hardware (e.g. consolidating fragmented benches).
-- Preserves the booking ID (so existing manage/calendar links keep working) and
-- clears the old turn's group letter if it becomes empty.

create or replace function public.admin_move_booking(
  p_booking_id uuid,
  p_target_turn_id uuid
)
returns table(old_letter text, new_letter text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src public.bookings%rowtype;
  v_old_turn record;
  v_new_turn record;
  v_cap int;
  v_load record;
  v_new_letter text;
begin
  if not public.is_admin() then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;

  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  if v_src.turn_id = p_target_turn_id then
    raise exception 'same_group' using errcode = 'P0001';
  end if;

  -- Lock both turns in deterministic ID order to avoid deadlocks.
  perform 1 from public.turns where id in (v_src.turn_id, p_target_turn_id) order by id for update;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.lab_group_id
    into v_old_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.id = v_src.turn_id;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.available, k.lab_group_id, se.cancelled
    into v_new_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_target_turn_id;

  if not found then
    raise exception 'turn_not_found' using errcode = 'P0001';
  end if;
  if v_new_turn.cancelled then
    raise exception 'session_cancelled' using errcode = 'P0001';
  end if;
  if not v_new_turn.available then
    raise exception 'kit_unavailable' using errcode = 'P0001';
  end if;
  if v_new_turn.ends_at <= now() then
    raise exception 'turn_ended' using errcode = 'P0001';
  end if;
  if v_new_turn.session_id <> v_old_turn.session_id or v_new_turn.starts_at <> v_old_turn.starts_at then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;
  if v_new_turn.lab_group_id <> v_old_turn.lab_group_id then
    raise exception 'group_other_hardware' using errcode = 'P0001';
  end if;

  -- One letter decision per session at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_new_turn.session_id::text, 1));

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  select * into v_load from public._turn_load(p_target_turn_id);
  if v_load.taken + v_src.seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;

  -- Assign a group letter if moving onto an empty bench.
  perform public._assign_letter(p_target_turn_id);

  update public.bookings
  set turn_id = p_target_turn_id
  where id = p_booking_id;

  -- Free the old bench's letter if no active bookings remain on it.
  if not exists (
    select 1 from public.bookings where turn_id = v_old_turn.id and status = 'active'
  ) then
    update public.turns set letter = null where id = v_old_turn.id;
  end if;

  select t.letter into v_new_letter from public.turns t where t.id = p_target_turn_id;
  return query select v_old_turn.letter, v_new_letter;
end;
$$;

revoke execute on function public.admin_move_booking(uuid, uuid) from public, anon;
grant execute on function public.admin_move_booking(uuid, uuid) to authenticated;
