-- Per-session and per-series hardware selection.
-- NULL means "all hardware groups in the lab" (default, 100% backwards-compatible).
-- A non-empty UUID array restricts generated turns for that session to those lab_groups.

alter table public.sessions
  add column included_group_ids uuid[] null
  check (included_group_ids is null or cardinality(included_group_ids) >= 1);

comment on column public.sessions.included_group_ids is
  'NULL = include all hardware groups in the lab; otherwise only generate turns for these lab_group IDs.';

alter table public.session_series
  add column included_group_ids uuid[] null
  check (included_group_ids is null or cardinality(included_group_ids) >= 1);

comment on column public.session_series.included_group_ids is
  'NULL = include all hardware groups in the lab; copied to materialized sessions.';

-- Rebuild turns for only the included hardware groups (preserving any already-booked turns).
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
  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    return 0;
  end if;

  v_turn := make_interval(mins => coalesce(
    v_session.turn_minutes,
    (select p.turn_minutes from public.projects p where p.id = v_session.project_id),
    60));
  v_gap := make_interval(mins => v_session.gap_minutes);

  -- Drop turns that have no active bookings, then rebuild. Booked turns are kept.
  delete from public.turns t
  where t.session_id = p_session_id
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active');

  -- Only this project's hardware, optionally filtered by included_group_ids.
  for v_kit in
    select k.id from public.kits k
    where k.project_id = v_session.project_id
      and (v_session.included_group_ids is null or k.lab_group_id = any(v_session.included_group_ids))
  loop
    v_start := v_session.starts_at;
    while v_start + v_turn <= v_session.ends_at loop
      v_end := v_start + v_turn;
      -- Not enough time for another break + full turn: this turn runs to the session end.
      if v_end + v_gap + v_turn > v_session.ends_at then
        v_end := v_session.ends_at;
      end if;
      insert into public.turns (session_id, kit_id, project_id, starts_at, ends_at)
      values (p_session_id, v_kit.id, v_session.project_id, v_start, v_end)
      on conflict (kit_id, starts_at) do nothing;
      v_count := v_count + 1;
      v_start := v_end + v_gap;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public._generate_turns(uuid) from public, anon, authenticated;

-- Also rebuild turns when included_group_ids changes on a session.
create or replace function public.sessions_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     or new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.turn_minutes is distinct from old.turn_minutes
     or new.gap_minutes is distinct from old.gap_minutes
     or new.included_group_ids is distinct from old.included_group_ids then
    perform public._generate_turns(new.id);
  end if;
  return null;
end;
$$;
