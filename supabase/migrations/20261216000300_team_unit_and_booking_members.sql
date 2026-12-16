-- Hardware booking modes (solo / team_unit / seats) and booking_members co-attendees
-- for 1-person-represents-a-group bookings with duplicate-booking protection in Postgres.

alter table public.lab_groups
  add column if not exists booking_mode text not null default 'seats',
  add column if not exists max_team_size smallint not null default 5;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'lab_groups_booking_mode_check'
  ) then
    alter table public.lab_groups
      add constraint lab_groups_booking_mode_check
      check (booking_mode in ('solo', 'team_unit', 'seats'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'lab_groups_max_team_size_check'
  ) then
    alter table public.lab_groups
      add constraint lab_groups_max_team_size_check
      check (max_team_size >= 2 and max_team_size <= 50);
  end if;
end $$;

-- Existing 1-seat hardware naturally maps to 'solo' until an admin switches it to 'team_unit'.
update public.lab_groups
set booking_mode = 'solo'
where seats_per_turn = 1 and booking_mode = 'seats';

comment on column public.lab_groups.booking_mode is
  'solo = 1 person per unit; team_unit = 1 booking reserves the whole unit for a team (with booking_members); seats = open bench shared by seats_per_turn people.';
comment on column public.lab_groups.max_team_size is
  'Maximum team members (including primary booker) when booking_mode = team_unit.';

alter table public.projects
  add column if not exists notify_teammates boolean not null default true;

comment on column public.projects.notify_teammates is
  'When true, teammates added to a team_unit booking receive a short email notification with calendar and 1-click leave links.';

-- Teammates listed on a team_unit booking (emails only, auto-purged with bookings).
create table if not exists public.booking_members (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null,
  user_id uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  reminded_at timestamptz,
  constraint booking_members_email_check check (
    email = lower(btrim(email))
    and char_length(email) between 3 and 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    and position('+' in split_part(email, '@', 1)) = 0
  ),
  constraint booking_members_unique unique (booking_id, email)
);

comment on table public.booking_members is
  'Co-attendees listed on a team_unit booking so teammates see the turn, get reminders, and cannot double-book.';

create index if not exists booking_members_project_email_idx
  on public.booking_members (project_id, email);
create index if not exists booking_members_user_idx
  on public.booking_members (user_id)
  where user_id is not null;
create index if not exists booking_members_booking_idx
  on public.booking_members (booking_id);

-- Non-recursive RLS helpers (SECURITY DEFINER + search_path = '').
create or replace function public.is_booking_member(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.booking_members bm
    where bm.booking_id = p_booking_id
      and (
        bm.user_id = (select auth.uid())
        or bm.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      )
  );
$$;

create or replace function public.is_booking_owner(p_booking_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.bookings b
    where b.id = p_booking_id
      and b.user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_booking_member(uuid) from public;
grant execute on function public.is_booking_member(uuid) to authenticated, service_role;
revoke all on function public.is_booking_owner(uuid) from public;
grant execute on function public.is_booking_owner(uuid) to authenticated, service_role;

alter table public.booking_members enable row level security;

create policy "booking_members_read"
  on public.booking_members
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    or public.is_project_admin(project_id)
    or public.is_booking_owner(booking_id)
  );

revoke all on table public.booking_members from anon;
grant select on table public.booking_members to authenticated;
grant all on table public.booking_members to service_role;

-- Let listed teammates read the active booking they are attached to.
drop policy if exists "bookings_own" on public.bookings;
create policy "bookings_own"
  on public.bookings
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_project_admin(project_id)
    or public.is_booking_member(id)
  );

-- Internal helper: validates whether an arbitrary email is permitted to participate in a project.
create or replace function public._email_allowed_in_project(p_project_id uuid, p_email text)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_p record;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_domain text := split_part(v_email, '@', 2);
begin
  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return 'invalid_email';
  end if;
  if position('+' in split_part(v_email, '@', 1)) > 0 then
    return 'email_alias_not_allowed';
  end if;

  select p.access_mode, p.allowed_domains into v_p
  from public.projects p where p.id = p_project_id;
  if not found then
    return 'booking_not_found';
  end if;

  if exists (select 1 from public.platform_admins a where a.email = v_email)
     or exists (select 1 from public.project_staff s where s.project_id = p_project_id and s.email = v_email) then
    return null;
  end if;

  if v_p.access_mode = 'invite_only' then
    if not exists (select 1 from public.project_allowlist a where a.project_id = p_project_id and a.email = v_email) then
      return 'invite_required';
    end if;
    return null;
  end if;

  if coalesce(cardinality(v_p.allowed_domains), 0) > 0 and not (v_domain = any (v_p.allowed_domains)) then
    return 'domain_not_allowed';
  end if;

  return null;
end;
$$;

revoke all on function public._email_allowed_in_project(uuid, text) from public;
grant execute on function public._email_allowed_in_project(uuid, text) to service_role;

-- Add a teammate email to an active team_unit booking (owner or project admin).
create or replace function public.add_booking_member(p_booking_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_turn record;
  v_is_admin boolean;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_owner_email text;
  v_err text;
  v_count int;
  v_member_uid uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_b.project_id);
  if v_b.user_id is distinct from v_uid and not v_is_admin then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  select t.id, t.starts_at, t.ends_at, g.booking_mode, g.max_team_size, se.cancelled, k.available
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  where t.id = v_b.turn_id;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;
  if v_turn.booking_mode <> 'team_unit' then
    raise exception 'not_team_unit' using errcode = 'P0001';
  end if;

  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;
  if position('+' in split_part(v_email, '@', 1)) > 0 then
    raise exception 'email_alias_not_allowed' using errcode = 'P0001';
  end if;

  if v_b.user_id is not null then
    select lower(u.email) into v_owner_email from auth.users u where u.id = v_b.user_id;
    if v_owner_email = v_email then
      raise exception 'cannot_add_self' using errcode = 'P0001';
    end if;
  end if;

  if not v_is_admin then
    v_err := public._email_allowed_in_project(v_b.project_id, v_email);
    if v_err is not null then
      raise exception '%', v_err using errcode = 'P0001';
    end if;
  end if;

  if exists (
    select 1 from public.booking_members bm
    where bm.booking_id = p_booking_id and bm.email = v_email
  ) then
    raise exception 'already_in_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_count
  from public.booking_members bm
  where bm.booking_id = p_booking_id;
  if v_count >= greatest(v_turn.max_team_size - 1, 1) then
    raise exception 'team_full' using errcode = 'P0001';
  end if;

  select u.id into v_member_uid from auth.users u where lower(u.email) = v_email limit 1;

  -- Prevent listing a teammate who already has an overlapping active booking at the same time.
  if exists (
    select 1
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and b.id <> p_booking_id
      and t.starts_at < v_turn.ends_at
      and t.ends_at > v_turn.starts_at
      and (
        (v_member_uid is not null and b.user_id = v_member_uid)
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.email = v_email or (v_member_uid is not null and bm.user_id = v_member_uid))
        )
      )
  ) then
    raise exception 'teammate_overlapping_booking' using errcode = 'P0001';
  end if;

  insert into public.booking_members (booking_id, project_id, email, user_id)
  values (p_booking_id, v_b.project_id, v_email, v_member_uid)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.add_booking_member(uuid, text) from public;
grant execute on function public.add_booking_member(uuid, text) to authenticated, service_role;

-- Remove a teammate from a booking (owner, teammate themselves, or project admin).
create or replace function public.remove_booking_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_jwt_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_row record;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select bm.id, bm.project_id, bm.email, bm.user_id, b.user_id as owner_id
    into v_row
  from public.booking_members bm
  join public.bookings b on b.id = bm.booking_id
  where bm.id = p_member_id;

  if not found then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  if v_row.owner_id is distinct from v_uid
     and v_row.user_id is distinct from v_uid
     and v_row.email <> v_jwt_email
     and not public.is_project_admin(v_row.project_id) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  delete from public.booking_members where id = p_member_id;
end;
$$;

revoke all on function public.remove_booking_member(uuid) from public;
grant execute on function public.remove_booking_member(uuid) to authenticated, service_role;

-- Join a teammate's team_unit booking via a signed link/QR code.
create or replace function public.join_booking_team(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_b public.bookings%rowtype;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_count int;
  v_id uuid;
begin
  if v_uid is null or v_email = '' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if v_b.user_id is not distinct from v_uid then
    raise exception 'cannot_claim_own' using errcode = 'P0001';
  end if;

  perform public._require_bookable(v_b.project_id);

  select t.id, t.session_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, g.booking_mode, g.max_team_size, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  where t.id = v_b.turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;
  if v_turn.booking_mode <> 'team_unit' then
    raise exception 'not_team_unit' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.booking_members bm
    where bm.booking_id = p_booking_id and (bm.user_id = v_uid or bm.email = v_email)
  ) then
    raise exception 'already_in_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_count
  from public.booking_members bm
  where bm.booking_id = p_booking_id;
  if v_count >= greatest(v_turn.max_team_size - 1, 1) then
    raise exception 'team_full' using errcode = 'P0001';
  end if;

  select p.max_upcoming_bookings, p.max_bookings_per_hardware
    into v_limit, v_hw_limit
  from public.projects p where p.id = v_b.project_id;

  if v_limit is not null and (
    select count(*) from public.bookings b
    join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.project_id = v_b.project_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email)
        )
      )
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and b.project_id = v_b.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email)
        )
      )
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email)
        )
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  insert into public.booking_members (booking_id, project_id, email, user_id)
  values (p_booking_id, v_b.project_id, v_email, v_uid)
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

revoke all on function public.join_booking_team(uuid) from public;
grant execute on function public.join_booking_team(uuid) to authenticated, service_role;

-- Update book_turn() so teammates listed in booking_members also respect booking caps & overlap checks.
create or replace function public.book_turn(
  p_turn_id uuid,
  p_lab_id uuid,
  p_kind text,
  p_seats integer default 1,
  p_open boolean default true
)
returns uuid
language plpgsql
security definer
set search_path to ''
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
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kind not in ('team', 'solo') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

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
      )
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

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
      )
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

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
      )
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

-- Update claim_seat() to also consider booking_members for limits and overlaps.
create or replace function public.claim_seat(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_src public.bookings%rowtype;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_new_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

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
  perform public._require_bookable(v_src.project_id);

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

  select p.max_upcoming_bookings, p.max_bookings_per_hardware
    into v_limit, v_hw_limit
  from public.projects p where p.id = v_src.project_id;

  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.project_id = v_src.project_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
      )
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and b.project_id = v_src.project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
      )
  ) >= v_hw_limit then
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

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
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  update public.bookings
  set seats = v_src.seats - 1,
      kind = case when v_src.kind = 'reserved' then 'reserved' when v_src.seats - 1 > 1 then 'team' else 'solo' end
  where id = v_src.id;

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join)
  values (v_src.turn_id, v_src.project_id, v_src.lab_id, v_uid, 'solo', 1, true)
  returning id into v_new_id;

  delete from public.waitlist w
  where w.user_id = v_uid
    and w.lab_group_id = v_turn.lab_group_id
    and (
      w.session_id is null
      or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at))
    );

  return v_new_id;
end;
$$;

-- Update move_booking() to carry over booking_members when moving to a team_unit hardware group.
create or replace function public.move_booking(
  p_booking_id uuid,
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_end timestamptz;
  v_new_id uuid;
  v_target record;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' or v_b.user_id is distinct from v_uid then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.sessions s where s.id = p_session_id and s.project_id = v_b.project_id) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;
  select t.ends_at into v_end from public.turns t where t.id = v_b.turn_id;
  if v_end <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  v_new_id := public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_b.kind, v_b.seats, true);

  -- Carry over teammates if the destination hardware is also team_unit.
  select g.booking_mode, g.max_team_size into v_target
  from public.lab_groups g where g.id = p_group_id;
  if found and v_target.booking_mode = 'team_unit' then
    insert into public.booking_members (booking_id, project_id, email, user_id)
    select v_new_id, bm.project_id, bm.email, bm.user_id
    from public.booking_members bm
    where bm.booking_id = p_booking_id
    order by bm.added_at
    limit greatest(v_target.max_team_size - 1, 0)
    on conflict (booking_id, email) do nothing;
  end if;

  return v_new_id;
end;
$$;

-- Extend public_schedule() with booking_mode and max_team_size appended at the end (backwards-compatible).
drop function if exists public.public_schedule(uuid, timestamptz, timestamptz);

create function public.public_schedule(
  p_project_id uuid,
  p_from timestamptz default date_trunc('day', now()),
  p_to timestamptz default (date_trunc('day', now()) + interval '14 days')
)
returns table(
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort integer,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total integer,
  seats_taken integer,
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people integer,
  session_starts_at timestamptz,
  session_ends_at timestamptz,
  letter text,
  session_contact text,
  session_title text,
  booking_mode text,
  max_team_size integer
)
language sql
stable
security definer
set search_path to ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         g.seats_per_turn::int,
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title,
         g.booking_mode, g.max_team_size::int
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  join public.projects p on p.id = t.project_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where t.project_id = p_project_id
    and (
      not (p.access_mode = 'invite_only' and p.private_schedule)
      or (select auth.role()) = 'service_role'
      or public.is_project_admin(p_project_id)
      or public.is_project_invited(p_project_id)
    )
    and not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

revoke all on function public.public_schedule(uuid, timestamptz, timestamptz) from public;
grant execute on function public.public_schedule(uuid, timestamptz, timestamptz) to anon, authenticated, service_role;

-- Update my_home_dashboard() so listed teammates also see upcoming team turns on /.
create or replace function public.my_home_dashboard(p_user_id uuid, p_email text)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select jsonb_build_object(
    'staff_project_ids', coalesce((
      select jsonb_agg(project_id)
      from public.project_staff
      where email = lower(p_email)
    ), '[]'::jsonb),
    'member_project_ids', coalesce((
      select jsonb_agg(project_id)
      from public.project_members
      where user_id = p_user_id
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'project_id', b.project_id,
          'seats', b.seats,
          'turn_id', b.turn_id,
          'starts_at', t.starts_at,
          'ends_at', t.ends_at,
          'letter', t.letter,
          'hardware_name', lg.name,
          'project_slug', p.project_slug,
          'course_code', p.course_code,
          'course_name', p.course_name,
          'timezone', p.timezone,
          'is_teammate', (b.user_id is distinct from p_user_id)
        )
        order by t.starts_at asc
      )
      from public.bookings b
      join public.turns t on t.id = b.turn_id
      join public.kits k on k.id = t.kit_id
      join public.lab_groups lg on lg.id = k.lab_group_id
      join public.projects p on p.id = b.project_id
      where b.status = 'active'
        and (
          b.user_id = p_user_id
          or exists (
            select 1 from public.booking_members bm
            where bm.booking_id = b.id
              and (bm.user_id = p_user_id or bm.email = lower(p_email))
          )
        )
    ), '[]'::jsonb)
  );
$$;

-- Update capacity_report() to account for team_unit (dividing expected students by max_team_size) and booking_members.
create or replace function public.capacity_report(p_project_id uuid)
returns table(
  lab_id uuid,
  lab_code text,
  lab_title text,
  lab_group_id uuid,
  lab_group text,
  students_registered integer,
  students_covered integer,
  students_left integer,
  group_seats_left integer,
  group_kits integer
)
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if auth.role() <> 'service_role' then
    perform public._require_project_admin(p_project_id);
  end if;

  return query
  with st as (
    select * from public.projects where id = p_project_id
  ),
  observed_emails as (
    select lower(u.email) as email
    from auth.users u
    where u.id in (
      select m.user_id from public.project_members m where m.project_id = p_project_id
      union
      select b.user_id from public.bookings b where b.project_id = p_project_id and b.user_id is not null
      union
      select w.user_id from public.waitlist w where w.project_id = p_project_id
    )
    union
    select bm.email from public.booking_members bm where bm.project_id = p_project_id
    union
    select a.email from public.project_allowlist a where a.project_id = p_project_id
  ),
  observed_count as (
    select count(*)::int as n
    from observed_emails oe
    where oe.email not in (select a.email from public.platform_admins a)
      and oe.email not in (select s.email from public.project_staff s where s.project_id = p_project_id)
  ),
  target_base as (
    select coalesce(st.expected_students, (select n from observed_count))::int as n
    from st
  ),
  covered as (
    select k.lab_group_id,
           coalesce(sum(b.seats), 0)::int as seats_booked,
           count(b.id)::int as turns_booked
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and b.project_id = p_project_id
    group by k.lab_group_id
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
      from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    ) agg on true
    where t.project_id = p_project_id
      and t.starts_at > now()
      and (st.last_regular_day is null
           or (t.starts_at at time zone st.timezone)::date <= st.last_regular_day)
    group by k.lab_group_id
  ),
  calc as (
    select
      g.id,
      g.booking_mode,
      g.name,
      g.sort,
      case
        when g.booking_mode = 'team_unit'
          then (ceil((select n from target_base)::numeric / greatest(g.max_team_size, 1))::int * g.turns_needed)
        else ((select n from target_base) * g.turns_needed)
      end as needed,
      case
        when g.booking_mode = 'team_unit'
          then coalesce(c.turns_booked, 0)
        else coalesce(c.seats_booked, 0)
      end as done,
      coalesce(sp.seats_left, 0) as seats_left,
      (select count(*) from public.kits k where k.lab_group_id = g.id and k.available)::int as kits_avail
    from public.lab_groups g
    left join covered c on c.lab_group_id = g.id
    left join supply sp on sp.lab_group_id = g.id
    where g.project_id = p_project_id
  )
  select
    calc.id,
    calc.booking_mode,
    calc.name,
    calc.id,
    calc.name,
    calc.needed::int,
    calc.done::int,
    greatest(calc.needed - calc.done, 0)::int,
    calc.seats_left::int,
    calc.kits_avail::int
  from calc
  order by calc.sort, calc.name;
end;
$$;

-- Update create_project() so cloning copies booking_mode, max_team_size, allow_unit_choice, and turns_needed.
create or replace function public.create_project(
  p_slug text,
  p_course_name text,
  p_course_code text default ''::text,
  p_term_label text default ''::text,
  p_copy_from uuid default null::uuid
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $_$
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
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name not in ('id', 'project_slug', 'previous_project_slugs', 'course_name', 'course_code', 'term_label',
                              'status', 'is_default', 'created_at', 'created_by', 'purged_at', 'updated_at',
                              'capacity_alert_sent_at', 'purge_warning_sent_for');
    execute format(
      'insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, %1$s)
       select $1, $2, $3, $4, $5, %2$L, $6, %1$s from public.projects where id = $7',
      v_cols, 'draft')
    using v_id, p_slug, p_course_name, p_course_code, p_term_label, v_email, p_copy_from;

    for v_group in select * from public.lab_groups g where g.project_id = p_copy_from order by g.sort loop
      insert into public.lab_groups (project_id, name, sort, note, seats_per_turn, allow_unit_choice, booking_mode, max_team_size, turns_needed)
      values (v_id, v_group.name, v_group.sort, v_group.note, v_group.seats_per_turn, v_group.allow_unit_choice, v_group.booking_mode, v_group.max_team_size, v_group.turns_needed)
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

-- Update purge_personal_data() to clean up booking_members cleanly alongside bookings.
create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null::uuid)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_project record;
  v_cutoff timestamptz;
  v_projects int := 0;
  v_rolling_bookings int := 0;
  v_deleted_projects int := 0;
  v_abandoned_drafts int := 0;
  v_users int;
  v_rows int;
begin
  -- Step 1a: semester-mode projects past delete_after -> purge all personal data and archive.
  for v_project in
    select p.id from public.projects p
    where p.purged_at is null
      and p.retention_mode = 'semester'
      and (p_project_id is null or p.id = p_project_id)
      and (p_force or current_date > p.delete_after)
  loop
    delete from public.booking_members bm where bm.project_id = v_project.id;
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    delete from public.project_members m where m.project_id = v_project.id;
    delete from public.project_allowlist a where a.project_id = v_project.id;
    delete from public.kit_loans l where l.project_id = v_project.id;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
  end loop;

  -- Step 1b: rolling-mode active projects -> purge only old past records, keep lab & upcoming bookings alive.
  for v_project in
    select p.id, p.rolling_retention_days from public.projects p
    where p.retention_mode = 'rolling'
      and p.status <> 'archived'
      and (p_project_id is null or p.id = p_project_id)
  loop
    v_cutoff := now() - make_interval(days => v_project.rolling_retention_days);

    delete from public.bookings b
    where b.project_id = v_project.id
      and exists (
        select 1 from public.turns t
        where t.id = b.turn_id
          and t.ends_at < v_cutoff
      );
    get diagnostics v_rows = row_count;
    v_rolling_bookings := v_rolling_bookings + v_rows;

    delete from public.waitlist w
    where w.project_id = v_project.id
      and (
        (w.session_id is not null and exists (
          select 1 from public.sessions s
          where s.id = w.session_id
            and s.ends_at < v_cutoff
        ))
        or (w.session_id is null and w.created_at < v_cutoff)
      );

    delete from public.walkin_done w
    where w.project_id = v_project.id
      and w.created_at < v_cutoff;

    delete from public.kit_loans l
    where l.project_id = v_project.id
      and l.status in ('returned', 'declined')
      and coalesce(l.returned_at, l.created_at) < v_cutoff;

    delete from public.project_members m
    where m.project_id = v_project.id
      and m.added_at < v_cutoff
      and not exists (select 1 from public.bookings b where b.project_id = v_project.id and b.user_id = m.user_id)
      and not exists (select 1 from public.booking_members bm where bm.project_id = v_project.id and bm.user_id = m.user_id)
      and not exists (select 1 from public.waitlist w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (select 1 from public.walkin_done w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (
        select 1 from auth.users u
        join public.project_staff ps on ps.project_id = v_project.id and lower(ps.email) = lower(u.email)
        where u.id = m.user_id
      );
  end loop;

  -- Step 2: delete already-purged projects past delete_project_after.
  delete from public.projects p
  where p.purged_at is not null
    and p.delete_project_after is not null
    and (p_project_id is null or p.id = p_project_id)
    and current_date > p.delete_project_after;
  get diagnostics v_deleted_projects = row_count;

  -- Step 2b: on scheduled runs, reclaim untouched empty drafts older than 30 days.
  if p_project_id is null and not p_force then
    delete from public.projects p
    where p.status = 'draft'
      and not p.is_default
      and p.updated_at < now() - interval '30 days'
      and not exists (select 1 from public.sessions s where s.project_id = p.id)
      and not exists (select 1 from public.bookings b where b.project_id = p.id);
    get diagnostics v_abandoned_drafts = row_count;
  end if;

  -- Step 3: remove accounts with no remaining data anywhere after 30 days of inactivity.
  delete from auth.users u
  where lower(u.email) not in (select a.email from public.platform_admins a)
    and lower(u.email) not in (select s.email from public.project_staff s)
    and not exists (select 1 from public.bookings b where b.user_id = u.id)
    and not exists (select 1 from public.booking_members bm where bm.user_id = u.id or bm.email = lower(u.email))
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and not exists (select 1 from public.kit_loans l where l.user_id = u.id and l.status in ('requested', 'active'))
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  -- Step 4: keep email_usage tidy (keep last 90 days of daily counters).
  delete from public.email_usage where day < current_date - 90;

  if v_projects = 0 and v_rolling_bookings = 0 and v_deleted_projects = 0 and v_abandoned_drafts = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format(
    'purged %s project(s); %s rolling booking(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
    v_projects, v_rolling_bookings, v_deleted_projects, v_abandoned_drafts, v_users
  );
end;
$$;
