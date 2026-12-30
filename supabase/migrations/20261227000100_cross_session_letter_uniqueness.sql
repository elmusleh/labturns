-- LabTurns v2: Group letters unique per session time slot across the whole physical lab
-- Decision (3): letters must be unique per time slot within a project (cross-session),
-- not just per session. Overlapping sessions sharing physical hardware must not hand out
-- the same letter to concurrent turns.

-- Replace the per-session unique index with a per-project/time-slot unique index.
drop index if exists public.turns_letter_uniq;
create unique index turns_letter_uniq
  on public.turns (project_id, starts_at, ends_at, letter)
  where letter is not null;

-- Rebuild _assign_letter so it picks the first free letter that is not used by any
-- concurrent turn in the same project (overlapping time range), across sessions.
create or replace function public._assign_letter(p_turn_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_letter text;
  i int;
begin
  select t.id, t.session_id, t.project_id, t.starts_at, t.ends_at, t.letter into v_turn
  from public.turns t where t.id = p_turn_id;

  if v_turn.letter is not null then
    return v_turn.letter;
  end if;

  -- Lock per project so overlapping sessions in the same lab cannot race on letters.
  perform pg_advisory_xact_lock(hashtextextended(v_turn.project_id::text, 3));

  i := public._slot_letter_offset(v_turn.session_id, v_turn.starts_at);
  loop
    v_letter := public._index_letter(i);
    exit when not exists (
      select 1 from public.turns t
      where t.project_id = v_turn.project_id
        and t.id <> p_turn_id
        and t.letter = v_letter
        and t.starts_at < v_turn.ends_at
        and t.ends_at > v_turn.starts_at
    );
    i := i + 1;
  end loop;

  update public.turns set letter = v_letter where id = p_turn_id;
  return v_letter;
end;
$$;

alter function public._assign_letter(uuid) owner to postgres;

revoke all on function public._assign_letter(uuid) from public, anon, authenticated;
grant execute on function public._assign_letter(uuid) to authenticated, service_role;
