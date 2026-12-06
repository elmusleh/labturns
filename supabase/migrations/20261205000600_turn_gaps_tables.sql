-- 1. A break between turns per session: Wednesday 09:45–11:15, break, 11:30–13:00.
-- 2. Wednesday room limit from the furniture: lab room 3 rows × 2 tables = 6 groups,
--    classroom C120 4 rows × 2 tables = 8 groups → 14 groups × 5 = 70 people.
--    The hardware (one group of 5 per unit) is the real limit until there are
--    more than 14 units. Fridays and Mondays: lab room only, 6 groups = 30 people.
alter table public.sessions
  add column gap_minutes smallint not null default 0 check (gap_minutes between 0 and 120);
comment on column public.sessions.gap_minutes is 'Break between consecutive turns, in minutes (e.g. 15 on Wednesdays).';

create or replace function public._generate_turns(p_session_id uuid)
returns int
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

  v_turn := make_interval(mins => coalesce(v_session.turn_minutes, (select s.turn_minutes from public.settings s where s.id = 1), 60));
  v_gap := make_interval(mins => v_session.gap_minutes);

  -- Drop turns that have no active bookings, then rebuild. Booked turns are kept.
  delete from public.turns t
  where t.session_id = p_session_id
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active');

  for v_kit in select k.id from public.kits k loop
    v_start := v_session.starts_at;
    while v_start + v_turn <= v_session.ends_at loop
      v_end := v_start + v_turn;
      -- Not enough time for another break + full turn: this turn runs to the session end.
      if v_end + v_gap + v_turn > v_session.ends_at then
        v_end := v_session.ends_at;
      end if;
      insert into public.turns (session_id, kit_id, starts_at, ends_at)
      values (p_session_id, v_kit.id, v_start, v_end)
      on conflict (kit_id, starts_at) do nothing;
      v_count := v_count + 1;
      v_start := v_end + v_gap;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public._generate_turns(uuid) from public, anon, authenticated;

-- Rebuild turns when the break changes too.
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
     or new.gap_minutes is distinct from old.gap_minutes then
    perform public._generate_turns(new.id);
  end if;
  return null;
end;
$$;

update public.sessions
set gap_minutes = 15, max_people = coalesce(max_people, 70)
where kind = 'official' and gap_minutes = 0;

select public._generate_turns(se.id) from public.sessions se where se.ends_at > now();
