-- Booking by hardware, with neutral group letters.
--
-- Students no longer pick a lab: they pick a hardware type (pendulum cart,
-- Tumbller robot) and a group letter. At each time there are as many groups
-- (A, B, C…) as units in service. A letter is not tied to a unit or hardware:
-- the first booking in a group takes a free unit of the chosen hardware and the
-- group keeps that hardware until it is empty again. Hardware can be used in the
-- lab, the classroom or the room next door, so the number of units is the only
-- limit (room limits are cleared).

-- ---------------------------------------------------------------------------
-- Schema
-- ---------------------------------------------------------------------------
alter table public.bookings alter column lab_id drop not null;
comment on column public.bookings.lab_id is 'Optional: older bookings named a lab; new bookings are per hardware (turn → kit → lab group).';

alter table public.turns add column letter text check (letter ~ '^[A-Z]{1,2}$');
create unique index turns_letter_uniq on public.turns (session_id, starts_at, letter) where letter is not null;
comment on column public.turns.letter is 'Group letter while this unit has active bookings at this time; null when free.';

alter table public.waitlist alter column lab_id drop not null;
alter table public.waitlist add column lab_group_id uuid references public.lab_groups (id) on delete cascade;
update public.waitlist w set lab_group_id = l.lab_group_id from public.labs l where l.id = w.lab_id and w.lab_group_id is null;
alter table public.waitlist drop constraint if exists waitlist_user_id_lab_id_session_id_key;
create unique index waitlist_user_group_session on public.waitlist (user_id, lab_group_id, session_id);
create index waitlist_group_lookup_idx on public.waitlist (lab_group_id, session_id);

-- Units are the limit, not the rooms.
update public.sessions set max_people = null;
update public.sessions set room = 'Lab room + room next door' where room = 'Lab room';

-- ---------------------------------------------------------------------------
-- Letters
-- ---------------------------------------------------------------------------
create function public._letter_index(p_letter text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case length(p_letter)
    when 1 then ascii(p_letter) - 65
    when 2 then (ascii(substr(p_letter, 1, 1)) - 64) * 26 + ascii(substr(p_letter, 2, 1)) - 65
  end;
$$;

create function public._index_letter(p_index int)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_index < 26 then chr(65 + p_index)
              else chr(64 + p_index / 26) || chr(65 + p_index % 26) end;
$$;

-- Gives a turn the lowest free letter at its time (used when staff book a unit directly).
create function public._assign_letter(p_turn_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_letter text;
  i int := 0;
begin
  select t.id, t.session_id, t.starts_at, t.letter into v_turn from public.turns t where t.id = p_turn_id;
  if v_turn.letter is not null then
    return v_turn.letter;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text || v_turn.starts_at::text, 1));
  loop
    v_letter := public._index_letter(i);
    exit when not exists (
      select 1 from public.turns t where t.session_id = v_turn.session_id and t.starts_at = v_turn.starts_at and t.letter = v_letter
    );
    i := i + 1;
  end loop;
  update public.turns set letter = v_letter where id = p_turn_id;
  return v_letter;
end;
$$;

-- An empty group gives its letter (and unit) back.
create function public.bookings_release_letter()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn uuid := coalesce(new.turn_id, old.turn_id);
begin
  if not exists (select 1 from public.bookings b where b.turn_id = v_turn and b.status = 'active') then
    update public.turns set letter = null where id = v_turn and letter is not null;
  end if;
  return null;
end;
$$;
create trigger bookings_release_letter
  after update of status or delete on public.bookings
  for each row execute function public.bookings_release_letter();

-- ---------------------------------------------------------------------------
-- book_turn: one upcoming booking per hardware type; lab optional.
-- ---------------------------------------------------------------------------
create or replace function public.book_turn(p_turn_id uuid, p_lab_id uuid, p_kind text, p_seats int default 1, p_open boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_turn record;
  v_cap int;
  v_load record;
  v_seats int := p_seats;
  v_open boolean := p_open;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kind not in ('team', 'solo') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

  -- One booking action per student at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select t.id, t.session_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.starts_at <= now() then raise exception 'turn_started' using errcode = 'P0001'; end if;

  if p_lab_id is not null and not exists (
    select 1 from public.labs l where l.id = p_lab_id and l.active and l.lab_group_id = v_turn.lab_group_id
  ) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  if p_kind = 'solo' then
    v_seats := 1;
    v_open := true;
  end if;
  if v_seats is null or v_seats < 1 or v_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  -- Fair share: one upcoming booking per hardware type.
  if exists (
    select 1 from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.user_id = v_uid and b.status = 'active' and t.ends_at > now() and k.lab_group_id = v_turn.lab_group_id
  ) then
    raise exception 'already_booked_hardware' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(p_turn_id);
  if v_load.closed then raise exception 'turn_closed' using errcode = 'P0001'; end if;
  if v_load.taken + v_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, p_lab_id, v_uid, p_kind, v_seats, v_open)
  returning id into v_id;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_group_id = v_turn.lab_group_id and w.session_id = v_turn.session_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- book_group: book group p_letter at a time with a hardware type.
-- An existing group keeps its hardware; an empty one takes a free unit.
-- ---------------------------------------------------------------------------
create function public.book_group(
  p_session_id uuid, p_starts_at timestamptz, p_letter text, p_group_id uuid,
  p_kind text, p_seats int default 1, p_open boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_units int;
  v_turn record;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_letter is null or p_letter !~ '^[A-Z]{1,2}$' then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  -- One letter decision per time slot at a time.
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text || p_starts_at::text, 1));

  select count(*) into v_units
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and k.available;
  if public._letter_index(p_letter) >= v_units then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and t.letter = p_letter;

  if found then
    if v_turn.lab_group_id <> p_group_id then
      raise exception 'group_other_hardware' using errcode = 'P0001';
    end if;
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
  end if;

  -- Empty group: take a free unit of the chosen hardware.
  select t.id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at
    and k.lab_group_id = p_group_id and k.available and t.letter is null
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
  order by k.label
  limit 1
  for update of t;
  if not found then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open);
end;
$$;

-- admin_reserve: lab optional; the reserved unit gets a letter too.
create or replace function public.admin_reserve(p_turn_id uuid, p_lab_id uuid, p_seats int, p_open boolean, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_cap int;
  v_load record;
  v_id uuid;
begin
  perform public._require_admin();
  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.id = p_turn_id for update of t;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if p_lab_id is not null and not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;
  select s.seats_per_turn into v_cap from public.settings s where s.id = 1;
  select * into v_load from public._turn_load(p_turn_id);
  if p_seats < 1 or v_load.taken + p_seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;
  perform public._assign_letter(p_turn_id);
  insert into public.bookings (turn_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- capacity_report: visits per hardware. Labs sharing hardware each need one
-- visit, so the k-th lab of a hardware type counts students with ≥ k visits.
-- Same columns as before.
-- ---------------------------------------------------------------------------
create or replace function public.capacity_report()
returns table (
  lab_id uuid,
  lab_code text,
  lab_title text,
  lab_group_id uuid,
  lab_group text,
  students_registered int,
  students_covered int,
  students_left int,
  group_seats_left int,
  group_kits int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.role() <> 'service_role' then
    perform public._require_admin();
  end if;

  return query
  with st as (select * from public.settings where id = 1),
  students as (
    select u.id from auth.users u, st
    where lower(split_part(u.email, '@', 2)) = any (st.allowed_domains)
      and lower(u.email) not in (select a.email from public.admins a)
  ),
  visits as (
    select k.lab_group_id, b.user_id, count(*)::int as n
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active' and b.user_id is not null
    group by k.lab_group_id, b.user_id
  ),
  ranked as (
    select l.*, row_number() over (partition by l.lab_group_id order by l.sort, l.code)::int as k
    from public.labs l where l.active
  ),
  supply as (
    select k.lab_group_id,
           sum(greatest(st.seats_per_turn - coalesce(agg.taken, 0), 0)
               * case when coalesce(agg.closed, false) then 0 else 1 end)::int as seats_left
    from public.turns t
    join public.kits k on k.id = t.kit_id and k.available
    join public.sessions se on se.id = t.session_id and not se.cancelled
    cross join st
    left join lateral (
      select sum(b.seats) as taken,
             bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
      from public.bookings b where b.turn_id = t.id and b.status = 'active'
    ) agg on true
    where t.starts_at > now()
      and (st.last_regular_day is null
           or (t.starts_at at time zone st.timezone)::date <= st.last_regular_day)
    group by k.lab_group_id
  )
  select r.id, r.code, r.title, g.id, g.name,
         (select count(*) from students)::int,
         (select count(*) from visits v join students s on s.id = v.user_id where v.lab_group_id = g.id and v.n >= r.k)::int,
         ((select count(*) from students)
          - (select count(*) from visits v join students s on s.id = v.user_id where v.lab_group_id = g.id and v.n >= r.k))::int,
         coalesce((select sp.seats_left from supply sp where sp.lab_group_id = g.id), 0),
         (select count(*) from public.kits k where k.lab_group_id = g.id and k.available)::int
  from ranked r
  join public.lab_groups g on g.id = r.lab_group_id
  order by g.sort, r.sort;
end;
$$;

-- ---------------------------------------------------------------------------
-- public_schedule: add the group letter.
-- ---------------------------------------------------------------------------
drop function public.public_schedule(timestamptz, timestamptz);
create function public.public_schedule(p_from timestamptz default date_trunc('day', now()), p_to timestamptz default date_trunc('day', now()) + interval '14 days')
returns table (
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort int,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total int,
  seats_taken int,
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people int,
  session_starts_at timestamptz,
  session_ends_at timestamptz,
  letter text
)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         (select s.seats_per_turn::int from public.settings s where s.id = 1),
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

-- Existing active bookings get letters.
select public._assign_letter(t.id)
from public.turns t
where t.letter is null and exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
order by t.starts_at;

revoke execute on function public._letter_index(text) from public, anon, authenticated;
revoke execute on function public._index_letter(int) from public, anon, authenticated;
revoke execute on function public._assign_letter(uuid) from public, anon, authenticated;
revoke execute on function public.bookings_release_letter() from public, anon, authenticated;
revoke execute on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean) from public, anon;
grant execute on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean) to authenticated;
revoke execute on function public.public_schedule(timestamptz, timestamptz) from public;
grant execute on function public.public_schedule(timestamptz, timestamptz) to anon, authenticated;
