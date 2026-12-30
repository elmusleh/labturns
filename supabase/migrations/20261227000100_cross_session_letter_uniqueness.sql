-- LabTurns v2: Room-unique group letters across overlapping sessions in the same physical lab
-- Keeps day-unique letters within a session (`turns_letter_uniq` on `(session_id, letter)`)
-- AND enforces cross-session uniqueness at overlapping times (`turns_project_slot_letter_uniq`).

create unique index if not exists turns_letter_uniq
  on public.turns (session_id, letter)
  where letter is not null;

create unique index if not exists turns_project_slot_letter_uniq
  on public.turns (project_id, starts_at, ends_at, letter)
  where letter is not null;

-- Pick the first free letter unused in this session AND unused in any overlapping turn of this lab.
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
      where t.id <> p_turn_id
        and t.letter = v_letter
        and (
          t.session_id = v_turn.session_id
          or (
            t.project_id = v_turn.project_id
            and t.starts_at < v_turn.ends_at
            and t.ends_at > v_turn.starts_at
          )
        )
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

-- Update book_group and book_group_selected so when a requested letter is already taken by
-- another overlapping session in the same physical lab, _assign_letter cleanly picks the next
-- room-unique free letter instead of failing with a unique violation.
create or replace function public.book_group(
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_course_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
declare
  v_offset int;
  v_units int;
  v_idx int;
  v_turn record;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_letter is null or p_letter !~ '^[A-Z]{1,2}$' then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- Canonical lock order: session -> hardware group.
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended('grp:' || p_group_id::text, 5));

  -- Existing group at this time in this session: allow joining same hardware & same course.
  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and t.letter = p_letter;

  if found then
    if v_turn.lab_group_id <> p_group_id then
      raise exception 'group_other_hardware' using errcode = 'P0001';
    end if;
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
  end if;

  if exists (
    select 1 from public.turns t where t.session_id = p_session_id and t.letter = p_letter
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  v_offset := public._slot_letter_offset(p_session_id, p_starts_at);
  select count(*)::int into v_units
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and k.available;

  v_idx := public._letter_index(p_letter);
  if v_idx < v_offset or v_idx >= v_offset + v_units then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- Pick a free physical kit that is NOT busy in any overlapping session!
  select t.id, t.project_id, t.starts_at, t.ends_at into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at
    and k.lab_group_id = p_group_id and k.available and t.letter is null
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
    and not public._kit_is_physically_busy_other_turn(t.kit_id, t.id, t.starts_at, t.ends_at, null)
  order by k.label
  limit 1
  for update of t;
  if not found then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  -- Lock project-level letter assignment and use requested letter unless another overlapping session took it.
  perform pg_advisory_xact_lock(hashtextextended(v_turn.project_id::text, 3));
  if not exists (
    select 1 from public.turns t
    where t.project_id = v_turn.project_id
      and t.id <> v_turn.id
      and t.letter = p_letter
      and t.starts_at < v_turn.ends_at
      and t.ends_at > v_turn.starts_at
  ) then
    update public.turns set letter = p_letter where id = v_turn.id;
  end if;

  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
end;
$_$;
revoke all on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) from public;
grant execute on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) to authenticated, service_role;

create or replace function public.book_group_selected(
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_kit_id uuid default null,
  p_course_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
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
    return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, p_kind, p_seats, p_open, p_course_id);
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

  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended('grp:' || p_group_id::text, 5));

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
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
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

  select t.id, t.project_id, t.starts_at, t.ends_at into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id
    and t.starts_at = p_starts_at
    and k.id = p_kit_id
    and k.available
    and t.letter is null
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
    and not public._kit_is_physically_busy_other_turn(t.kit_id, t.id, t.starts_at, t.ends_at, null)
  limit 1
  for update of t;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_turn.project_id::text, 3));
  if not exists (
    select 1 from public.turns t
    where t.project_id = v_turn.project_id
      and t.id <> v_turn.id
      and t.letter = p_letter
      and t.starts_at < v_turn.ends_at
      and t.ends_at > v_turn.starts_at
  ) then
    update public.turns set letter = p_letter where id = v_turn.id;
  end if;

  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
end;
$_$;
revoke all on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) from public;
grant execute on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) to authenticated, service_role;
