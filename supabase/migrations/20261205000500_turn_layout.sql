-- Turn layout that matches the timetable students see:
-- 1. The last turn of a session runs to the session end when the time left is
--    shorter than a full turn (Friday 09:45–12:00 → 09:45–10:45, 10:45–12:00),
--    so no session shows an end time earlier than the real one.
-- 2. Official Wednesday sessions use two 90-minute turns, as in the lab sheets:
--    09:45–11:15 and 11:15–13:00 (the last 15 minutes are a wrap-up buffer).
create or replace function public._generate_turns(p_session_id uuid)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.sessions%rowtype;
  v_minutes int;
  v_turn interval;
  v_start timestamptz;
  v_end timestamptz;
  v_count int := 0;
  v_kit record;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    return 0;
  end if;

  v_minutes := coalesce(v_session.turn_minutes, (select s.turn_minutes from public.settings s where s.id = 1), 60);
  v_turn := make_interval(mins => v_minutes);

  -- Drop turns that have no active bookings, then rebuild the grid. Turns that
  -- hold bookings are kept even if the turn length changed.
  delete from public.turns t
  where t.session_id = p_session_id
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active');

  for v_kit in select k.id from public.kits k loop
    v_start := v_session.starts_at;
    while v_start + v_turn <= v_session.ends_at loop
      v_end := v_start + v_turn;
      -- Too little time left for another full turn: this turn takes it.
      if v_end + v_turn > v_session.ends_at then
        v_end := v_session.ends_at;
      end if;
      insert into public.turns (session_id, kit_id, starts_at, ends_at)
      values (p_session_id, v_kit.id, v_start, v_end)
      on conflict (kit_id, starts_at) do nothing;
      v_count := v_count + 1;
      v_start := v_end;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public._generate_turns(uuid) from public, anon, authenticated;

-- Wednesdays: 90-minute turns (only where nobody chose a length yet).
update public.sessions set turn_minutes = 90 where kind = 'official' and turn_minutes is null;

-- Rebuild turns of sessions that haven't ended (booked turns are kept).
select public._generate_turns(se.id) from public.sessions se where se.ends_at > now();
