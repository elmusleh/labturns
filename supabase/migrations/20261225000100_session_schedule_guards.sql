-- Atomic Postgres guard against editing booked session schedules & overlap-safe turn generation.

create or replace function public.sessions_guard_booked_schedule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.turn_minutes is distinct from old.turn_minutes
     or new.gap_minutes is distinct from old.gap_minutes then
    -- Serialize with concurrent book_turn / book_group / admin_reserve on this session.
    perform pg_advisory_xact_lock(hashtextextended(new.id::text, 1));
    if exists (
      select 1
      from public.bookings b
      join public.turns t on t.id = b.turn_id
      where t.session_id = new.id
        and b.status = 'active'
    ) then
      raise exception 'session_has_bookings' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sessions_guard_booked_schedule() from public, anon, authenticated;

drop trigger if exists sessions_guard_booked_schedule on public.sessions;
create trigger sessions_guard_booked_schedule
  before update on public.sessions
  for each row execute function public.sessions_guard_booked_schedule();

-- Rebuild turns safely: serialize per session and never insert a turn overlapping an existing turn in this session or colliding with an active booking.
create or replace function public._generate_turns(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_turn interval;
  v_gap interval;
  v_start timestamptz;
  v_end timestamptz;
  v_count int := 0;
  v_kit record;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    return 0;
  end if;

  v_turn := make_interval(mins => coalesce(
    v_session.turn_minutes,
    (select p.turn_minutes from public.projects p where p.id = v_session.project_id),
    greatest(15, (extract(epoch from v_session.ends_at - v_session.starts_at) / 60)::int)));
  v_gap := make_interval(mins => v_session.gap_minutes);

  -- Drop turns that have no active bookings, then rebuild. Booked turns are kept.
  delete from public.turns t
  where t.session_id = p_session_id
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active');

  for v_kit in
    select k.id from public.kits k
    where k.project_id = v_session.project_id
      and (v_session.included_group_ids is null or k.lab_group_id = any(v_session.included_group_ids))
  loop
    v_start := v_session.starts_at;
    while v_start + v_turn <= v_session.ends_at loop
      v_end := v_start + v_turn;
      if v_end + v_gap + v_turn > v_session.ends_at then
        v_end := v_session.ends_at;
      end if;
      if not exists (
        select 1 from public.turns existing
        where existing.kit_id = v_kit.id
          and existing.starts_at < v_end
          and existing.ends_at > v_start
          and (
            existing.session_id = p_session_id
            or exists (
              select 1 from public.bookings b
              where b.turn_id = existing.id and b.status = 'active'
            )
          )
      ) then
        insert into public.turns (session_id, kit_id, project_id, starts_at, ends_at)
        values (p_session_id, v_kit.id, v_session.project_id, v_start, v_end)
        on conflict (kit_id, starts_at) do nothing;
        v_count := v_count + 1;
      end if;
      v_start := v_end + v_gap;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke all on function public._generate_turns(uuid) from public, anon, authenticated;
