-- Allow a private booking to release its current unit and take any available
-- unit of the same hardware type.
drop function if exists public.change_booking_unit(uuid, uuid);

create function public.change_booking_unit(p_booking_id uuid, p_kit_id text)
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
  if p_kit_id <> '' and v_booking.current_kit_id = p_kit_id::uuid then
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
    and (p_kit_id = '' or k.id = p_kit_id::uuid)
    and k.available
    and k.lab_group_id = v_booking.lab_group_id
    and g.allow_unit_choice
    and t.letter is null
    and not exists (
      select 1 from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    )
  order by k.label, k.id
  limit 1
  for update of t;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = null where id = v_booking.turn_id;
  update public.turns set letter = v_booking.letter where id = v_target.id;
  update public.bookings set turn_id = v_target.id where id = p_booking_id;
end;
$$;

revoke execute on function public.change_booking_unit(uuid, text) from public, anon;
grant execute on function public.change_booking_unit(uuid, text) to authenticated;
