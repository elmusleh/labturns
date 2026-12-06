-- Atomic "Claim a seat" from a multi-seat team booking.
-- Lets a teammate claim 1 seat from a friend's multi-seat booking into their own
-- independent booking (total group seats stay unchanged). Original booker always
-- keeps at least 1 seat; neither person can cancel or edit the other's seat afterwards.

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

  -- Respect optional upcoming-booking cap.
  select s.max_upcoming_bookings into v_limit from public.settings s where s.id = 1;
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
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

  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join)
  values (v_src.turn_id, v_src.lab_id, v_uid, 'solo', 1, true)
  returning id into v_new_id;

  delete from public.waitlist w
  where w.user_id = v_uid
    and w.lab_group_id = v_turn.lab_group_id
    and (w.session_id = v_turn.session_id or w.session_id is null);

  return v_new_id;
end;
$$;

revoke execute on function public.claim_seat(uuid) from public, anon;
grant execute on function public.claim_seat(uuid) to authenticated;
