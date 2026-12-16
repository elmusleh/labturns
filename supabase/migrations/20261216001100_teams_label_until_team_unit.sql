-- Teams are preparation-only until hardware is switched to per-team booking (booking_mode = 'team_unit').
-- On per-person hardware (solo / seats) book_turn() still records bookings.team_id so exports can show the
-- team label, but shared caps, "team required", auto-lock and teammate attachment apply to team_unit only.
create or replace function public.book_turn(
  p_turn_id uuid,
  p_lab_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_turn record;
  v_cap int;
  v_load record;
  v_seats int := p_seats;
  v_limit int;
  v_hw_limit int;
  v_window int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid := null;
  v_team_enforced boolean := false;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kind not in ('team', 'solo') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select t.id, t.session_id, t.project_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, g.booking_mode, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  perform public._require_bookable(v_turn.project_id);
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.booking_window_days,
         p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_window, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_turn.project_id;
  v_cap := public._group_capacity(v_turn.lab_group_id);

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

  -- Resolve fixed lab team when Teams feature is enabled for this project.
  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_turn.project_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;

    if v_team_id is not null then
      -- Link user_id on first booking if admin pre-imported email before user signed up.
      update public.project_team_members
      set user_id = v_uid
      where team_id = v_team_id and email = v_email and user_id is null;
      -- Serialize concurrent bookings by any two members of the same team.
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' and v_turn.booking_mode = 'team_unit' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

  -- Teams only change booking rules on per-team hardware; elsewhere they are labels.
  v_team_enforced := v_team_id is not null and v_turn.booking_mode = 'team_unit';

  -- Overall upcoming booking cap (enforced across the whole team if caller belongs to a team).
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.project_id = v_turn.project_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (
          v_team_enforced and (
            b.team_id = v_team_id
            or exists (
              select 1 from public.project_team_members tm
              left join auth.users tu on lower(tu.email) = tm.email
              where tm.team_id = v_team_id
                and (
                  b.user_id = coalesce(tm.user_id, tu.id)
                  or exists (
                    select 1 from public.booking_members bm2
                    where bm2.booking_id = b.id
                      and (bm2.email = tm.email or bm2.user_id = coalesce(tm.user_id, tu.id))
                  )
                )
            )
          )
        )
      )
  ) >= v_limit then
    if v_team_enforced then
      raise exception 'team_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Per-hardware upcoming booking cap (enforced across the whole team if caller belongs to a team).
  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and b.project_id = v_turn.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (
          v_team_enforced and (
            b.team_id = v_team_id
            or exists (
              select 1 from public.project_team_members tm
              left join auth.users tu on lower(tu.email) = tm.email
              where tm.team_id = v_team_id
                and (
                  b.user_id = coalesce(tm.user_id, tu.id)
                  or exists (
                    select 1 from public.booking_members bm2
                    where bm2.booking_id = b.id
                      and (bm2.email = tm.email or bm2.user_id = coalesce(tm.user_id, tu.id))
                  )
                )
            )
          )
        )
      )
  ) >= v_hw_limit then
    if v_team_enforced then
      raise exception 'team_hardware_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- Prevent overlapping bookings for caller (and for their team if in a team).
  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (v_team_enforced and b.team_id = v_team_id)
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(p_turn_id);
  if v_load.closed then raise exception 'turn_closed' using errcode = 'P0001'; end if;
  if v_load.taken + v_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (p_turn_id, v_turn.project_id, p_lab_id, v_uid, p_kind, v_seats, true, v_team_id)
  returning id into v_id;

  -- Auto-lock the team on first booking (when enabled) and attach teammates to booking_members.
  if v_team_enforced then
    if v_lock_on_book then
      update public.project_teams set locked = true where id = v_team_id and not locked;
    end if;
    insert into public.booking_members (booking_id, project_id, email, user_id)
    select v_id, v_turn.project_id, tm.email, coalesce(tm.user_id, tu.id)
    from public.project_team_members tm
    left join auth.users tu on lower(tu.email) = tm.email
    where tm.team_id = v_team_id
      and tm.email <> v_email
      and (tm.user_id is null or tm.user_id <> v_uid)
    on conflict (booking_id, email) do nothing;
  end if;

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
