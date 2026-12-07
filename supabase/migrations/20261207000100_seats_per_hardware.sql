-- Students per group belongs to each hardware type, not to the whole lab.
-- The lab's seats_per_turn and turn_minutes become optional defaults for new hardware and new sessions.

alter table public.lab_groups add column seats_per_turn smallint;
update public.lab_groups g set seats_per_turn = p.seats_per_turn from public.projects p where p.id = g.project_id;
alter table public.lab_groups
  alter column seats_per_turn set not null,
  alter column seats_per_turn set default 5,
  add constraint lab_groups_seats_per_turn_check check (seats_per_turn between 1 and 50);
comment on column public.lab_groups.seats_per_turn is 'How many students share one unit of this hardware in a time slot (one group).';

-- Lab-wide values are now only what new hardware and new sessions start with; empty = set each one yourself.
alter table public.projects
  alter column seats_per_turn drop not null,
  alter column turn_minutes drop not null,
  drop constraint if exists settings_seats_per_turn_check,
  add constraint settings_seats_per_turn_check check (seats_per_turn is null or seats_per_turn between 1 and 50),
  add column default_gap_minutes smallint check (default_gap_minutes is null or default_gap_minutes between 0 and 120);
comment on column public.projects.seats_per_turn is 'Default students per group for new hardware (null: ask every time).';
comment on column public.projects.turn_minutes is 'Default turn length for new sessions (null: set it per session).';
comment on column public.projects.default_gap_minutes is 'Default break between turns for new sessions (null: none).';

create or replace function public._group_capacity(p_lab_group_id uuid) returns integer
  language sql stable security definer set search_path = ''
as $$ select g.seats_per_turn::int from public.lab_groups g where g.id = p_lab_group_id $$;

create or replace function public._turn_capacity(p_turn_id uuid) returns integer
  language sql stable security definer set search_path = ''
as $$
  select g.seats_per_turn::int
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  where t.id = p_turn_id
$$;

revoke all on function public._group_capacity(uuid) from public, anon, authenticated;
revoke all on function public._turn_capacity(uuid) from public, anon, authenticated;
grant all on function public._group_capacity(uuid) to service_role;
grant all on function public._turn_capacity(uuid) to service_role;

-- admin_move_booking: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."admin_move_booking"("p_booking_id" "uuid", "p_target_turn_id" "uuid") RETURNS TABLE("old_letter" "text", "new_letter" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_src public.bookings%rowtype;
  v_old_turn record;
  v_new_turn record;
  v_cap int;
  v_load record;
  v_new_letter text;
begin
  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if not public.is_project_admin(v_src.project_id) then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;

  if v_src.turn_id = p_target_turn_id then
    raise exception 'same_group' using errcode = 'P0001';
  end if;

  -- Lock both turns in deterministic ID order to avoid deadlocks.
  perform 1 from public.turns where id in (v_src.turn_id, p_target_turn_id) order by id for update;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.lab_group_id
    into v_old_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.id = v_src.turn_id;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.available, k.lab_group_id, se.cancelled
    into v_new_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_target_turn_id and t.project_id = v_src.project_id;

  if not found then
    raise exception 'turn_not_found' using errcode = 'P0001';
  end if;
  if v_new_turn.cancelled then
    raise exception 'session_cancelled' using errcode = 'P0001';
  end if;
  if not v_new_turn.available then
    raise exception 'kit_unavailable' using errcode = 'P0001';
  end if;
  if v_new_turn.ends_at <= now() then
    raise exception 'turn_ended' using errcode = 'P0001';
  end if;
  if v_new_turn.session_id <> v_old_turn.session_id or v_new_turn.starts_at <> v_old_turn.starts_at then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;
  if v_new_turn.lab_group_id <> v_old_turn.lab_group_id then
    raise exception 'group_other_hardware' using errcode = 'P0001';
  end if;

  -- One letter decision per session at a time.
  perform pg_advisory_xact_lock(hashtextextended(v_new_turn.session_id::text, 1));

  v_cap := public._group_capacity(v_new_turn.lab_group_id);
  select * into v_load from public._turn_load(p_target_turn_id);
  if v_load.taken + v_src.seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;

  -- Assign a group letter if moving onto an empty bench.
  perform public._assign_letter(p_target_turn_id);

  update public.bookings
  set turn_id = p_target_turn_id
  where id = p_booking_id;

  -- Free the old bench's letter if no active bookings remain on it.
  if not exists (
    select 1 from public.bookings where turn_id = v_old_turn.id and status = 'active'
  ) then
    update public.turns set letter = null where id = v_old_turn.id;
  end if;

  select t.letter into v_new_letter from public.turns t where t.id = p_target_turn_id;
  return query select v_old_turn.letter, v_new_letter;
end;
$$;

-- admin_reserve: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."admin_reserve"("p_turn_id" "uuid", "p_lab_id" "uuid", "p_seats" integer, "p_open" boolean, "p_note" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_turn record;
  v_cap int;
  v_load record;
  v_id uuid;
begin
  select t.id, t.project_id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.id = p_turn_id for update of t;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  perform public._require_project_admin(v_turn.project_id);
  if p_lab_id is not null and not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;
  v_cap := public._group_capacity(v_turn.lab_group_id);
  select * into v_load from public._turn_load(p_turn_id);
  if p_seats < 1 or v_load.taken + p_seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;
  perform public._assign_letter(p_turn_id);
  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, v_turn.project_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- availability: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."availability"("p_lab_id" "uuid", "p_from" timestamp with time zone DEFAULT "now"(), "p_to" timestamp with time zone DEFAULT ("now"() + '60 days'::interval)) RETURNS TABLE("turn_id" "uuid", "session_id" "uuid", "session_kind" "text", "session_room" "text", "session_note" "text", "kit_id" "uuid", "kit_label" "text", "kit_available" boolean, "starts_at" timestamp with time zone, "ends_at" timestamp with time zone, "seats_total" integer, "seats_taken" integer, "closed" boolean, "my_booking_id" "uuid", "my_kind" "text", "my_seats" integer, "my_open" boolean, "my_lab_id" "uuid")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with lab as (
    select l.lab_group_id, l.project_id from public.labs l where l.id = p_lab_id
  ), cap as (
    select public._group_capacity((select lab_group_id from lab)) as n
  )
  select
    t.id, se.id, se.kind, se.room, se.note,
    k.id, k.label, k.available,
    t.starts_at, t.ends_at,
    (select n from cap),
    coalesce(agg.taken, 0)::int,
    coalesce(agg.closed, false),
    mine.id, mine.kind, mine.seats::int, mine.open_to_join, mine.lab_id
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  left join lateral (
    select b.id, b.kind, b.seats, b.open_to_join, b.lab_id
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active' and b.user_id = (select auth.uid())
    limit 1
  ) mine on true
  where (select auth.uid()) is not null
    and k.lab_group_id = (select lab_group_id from lab)
    and t.project_id = (select project_id from lab)
    and not se.cancelled
    and t.ends_at > p_from
    and t.starts_at < p_to
  order by t.starts_at, k.label;
$$;

-- book_turn: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."book_turn"("p_turn_id" "uuid", "p_lab_id" "uuid", "p_kind" "text", "p_seats" integer DEFAULT 1, "p_open" boolean DEFAULT true) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_turn record;
  v_cap int;
  v_load record;
  v_seats int := p_seats;
  v_limit int;
  v_hw_limit int;
  v_window int;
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

  select t.id, t.session_id, t.project_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  perform public._require_bookable(v_turn.project_id);
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.booking_window_days
    into v_limit, v_hw_limit, v_window
  from public.projects p where p.id = v_turn.project_id;
  -- Group size belongs to the hardware type (a robot bench may seat 3, a lab visit 20).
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

  -- Optional overall upcoming-booking cap set by the coordinator, counted within this project.
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and b.project_id = v_turn.project_id and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Optional per-hardware upcoming-booking cap set by the coordinator, counted within this project.
  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.user_id = v_uid
      and b.status = 'active'
      and b.project_id = v_turn.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- A person can't be in two places at once, whichever project.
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

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join)
  values (p_turn_id, v_turn.project_id, p_lab_id, v_uid, p_kind, v_seats, true)
  returning id into v_id;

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

-- capacity_report: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."capacity_report"("p_project_id" "uuid") RETURNS TABLE("lab_id" "uuid", "lab_code" "text", "lab_title" "text", "lab_group_id" "uuid", "lab_group" "text", "students_registered" integer, "students_covered" integer, "students_left" integer, "group_seats_left" integer, "group_kits" integer)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if auth.role() <> 'service_role' then
    perform public._require_project_admin(p_project_id);
  end if;

  return query
  with st as (select * from public.projects where id = p_project_id),
  participants as (
    select m.user_id as id from public.project_members m where m.project_id = p_project_id
    union
    select b.user_id as id from public.bookings b where b.project_id = p_project_id and b.user_id is not null
    union
    select w.user_id as id from public.waitlist w where w.project_id = p_project_id
    union
    select d.user_id as id from public.walkin_done d where d.project_id = p_project_id
  ),
  students as (
    select u.id from auth.users u, st
    where (
      (coalesce(cardinality(st.allowed_domains), 0) > 0 and lower(split_part(u.email, '@', 2)) = any (st.allowed_domains))
      or (coalesce(cardinality(st.allowed_domains), 0) = 0 and u.id in (select p.id from participants p))
    )
      and lower(u.email) not in (select a.email from public.platform_admins a)
      and lower(u.email) not in (select s.email from public.project_staff s where s.project_id = p_project_id)
  ),
  visits as (
    select k.lab_group_id, b.user_id, count(*)::int as n
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active' and b.user_id is not null and b.project_id = p_project_id
    group by k.lab_group_id, b.user_id
  ),
  ranked as (
    select l.*, row_number() over (partition by l.lab_group_id order by l.sort, l.code)::int as k
    from public.labs l where l.active and l.project_id = p_project_id
  ),
  supply as (
    select k.lab_group_id,
           sum(greatest(public._group_capacity(k.lab_group_id) - coalesce(agg.taken, 0), 0)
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
    where t.project_id = p_project_id
      and t.starts_at > now()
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

-- public_schedule: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."public_schedule"("p_project_id" "uuid", "p_from" timestamp with time zone DEFAULT "date_trunc"('day'::"text", "now"()), "p_to" timestamp with time zone DEFAULT ("date_trunc"('day'::"text", "now"()) + '14 days'::interval)) RETURNS TABLE("session_id" "uuid", "session_kind" "text", "session_room" "text", "session_note" "text", "lab_group" "text", "lab_group_sort" integer, "kit_label" "text", "kit_available" boolean, "starts_at" timestamp with time zone, "ends_at" timestamp with time zone, "seats_total" integer, "seats_taken" integer, "closed" boolean, "turn_id" "uuid", "lab_group_id" "uuid", "session_max_people" integer, "session_starts_at" timestamp with time zone, "session_ends_at" timestamp with time zone, "letter" "text", "session_contact" "text", "session_title" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         g.seats_per_turn::int,
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title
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
  where t.project_id = p_project_id
    and not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

-- update_booking: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."update_booking"("p_booking_id" "uuid", "p_seats" integer, "p_open" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_cap int;
  v_load record;
  v_turn record;
begin
  select * into v_b from public.bookings where id = p_booking_id;
  if not found or v_b.status <> 'active'
     or (v_b.user_id is distinct from v_uid and not public.is_project_admin(v_b.project_id)) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  select t.starts_at, t.ends_at, t.session_id into v_turn from public.turns t where t.id = v_b.turn_id for update;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  v_cap := public._turn_capacity(v_b.turn_id);
  if p_seats is null or p_seats < 1 or p_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  select * into v_load from public._turn_load(v_b.turn_id, p_booking_id);
  if v_load.taken + p_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;
  if p_seats > v_b.seats then
    perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, p_seats, p_booking_id);
  end if;

  -- 1 seat = "just me"; more = a team booking. Student groups always stay open.
  update public.bookings
  set seats = p_seats,
      kind = case when v_b.kind = 'reserved' then 'reserved' when p_seats > 1 then 'team' else 'solo' end,
      open_to_join = case when v_b.kind = 'reserved' then coalesce(p_open, open_to_join) else true end
  where id = p_booking_id;
end;
$$;

-- _generate_turns: read the hardware's group size.
CREATE OR REPLACE FUNCTION "public"."_generate_turns"("p_session_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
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
    -- No session or lab turn length: the whole session is one turn.
    greatest(15, (extract(epoch from v_session.ends_at - v_session.starts_at) / 60)::int)));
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

-- create_project: a copied lab keeps each hardware type's group size.
CREATE OR REPLACE FUNCTION "public"."create_project"("p_slug" "text", "p_course_name" "text", "p_course_code" "text" DEFAULT ''::"text", "p_term_label" "text" DEFAULT ''::"text", "p_copy_from" "uuid" DEFAULT NULL::"uuid") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_id uuid := gen_random_uuid();
  v_cols text;
  v_group record;
  v_new_group uuid;
  v_owned int;
begin
  if v_email = '' then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;

  if not public.is_platform_admin() then
    select count(*) into v_owned
    from public.projects p
    where lower(coalesce(p.created_by, '')) = v_email
      and p.status <> 'archived';
    if v_owned >= 3 then
      raise exception 'project_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  if exists (select 1 from public.projects p where p.project_slug = p_slug or p_slug = any (p.previous_project_slugs)) then
    raise exception 'project_code_taken' using errcode = 'P0001';
  end if;

  if p_copy_from is not null then
    if not exists (select 1 from public.projects p where p.id = p_copy_from) then
      raise exception 'project_not_found' using errcode = 'P0001';
    end if;
    if not public.is_project_admin(p_copy_from) then
      raise exception 'admin_only' using errcode = '42501';
    end if;
    -- Copy every settings column except identity, status and bookkeeping.
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name not in ('id', 'project_slug', 'previous_project_slugs', 'course_name', 'course_code', 'term_label',
                              'status', 'is_default', 'created_at', 'created_by', 'purged_at', 'updated_at',
                              'capacity_alert_sent_at');
    execute format(
      'insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, %1$s)
       select $1, $2, $3, $4, $5, %2$L, $6, %1$s from public.projects where id = $7',
      v_cols, 'draft')
    using v_id, p_slug, p_course_name, p_course_code, p_term_label, v_email, p_copy_from;

    for v_group in select * from public.lab_groups g where g.project_id = p_copy_from order by g.sort loop
      insert into public.lab_groups (project_id, name, sort, note, seats_per_turn)
      values (v_id, v_group.name, v_group.sort, v_group.note, v_group.seats_per_turn)
      returning id into v_new_group;
      insert into public.labs (project_id, lab_group_id, code, title, sort, active, note)
      select v_id, v_new_group, l.code, l.title, l.sort, l.active, l.note
      from public.labs l where l.lab_group_id = v_group.id;
      insert into public.kits (project_id, lab_group_id, label, available, note)
      select v_id, v_new_group, k.label, k.available, k.note
      from public.kits k where k.lab_group_id = v_group.id;
    end loop;
    update public.labs nl
    set recommended_after = target.id
    from public.labs ol
    join public.labs prev on prev.id = ol.recommended_after
    join public.labs target on target.project_id = v_id and target.code = prev.code
    where nl.project_id = v_id and ol.project_id = p_copy_from and ol.code = nl.code;
  else
    insert into public.projects (
      id, project_slug, course_name, course_code, term_label, status, created_by,
      coordinator_email, allowed_domains, delete_after, delete_project_after
    )
    values (
      v_id, p_slug, p_course_name, p_course_code, p_term_label, 'draft', v_email,
      v_email, '{}', (current_date + interval '6 months')::date, (current_date + interval '9 months')::date
    );
  end if;

  insert into public.project_staff (project_id, email, added_by) values (v_id, v_email, v_email);
  return v_id;
end;
$_$;

ALTER FUNCTION "public"."create_project"("p_slug" "text", "p_course_name" "text", "p_course_code" "text", "p_term_label" "text", "p_copy_from" "uuid") OWNER TO "postgres";

CREATE OR REPLACE FUNCTION "public"."emails_for_users"("p_ids" "uuid"[]) RETURNS TABLE("user_id" "uuid", "email" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select u.id, u.email::text from auth.users u where u.id = any (p_ids);
$$;
