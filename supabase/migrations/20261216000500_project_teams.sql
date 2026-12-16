-- Opt-in Fixed Lab Teams (project_teams + project_team_members) to prevent team cap circumvention
-- while giving students self-service team formation and giving admins full enable/disable/lock/manage control.
-- 100% additive: defaults to teams_mode = 'off' on all existing projects with zero effect on existing bookings.

alter table public.projects
  add column if not exists teams_mode text not null default 'off'
    check (teams_mode in ('off', 'optional', 'required')),
  add column if not exists teams_max_size int not null default 4
    check (teams_max_size between 2 and 20),
  add column if not exists teams_lock_on_book boolean not null default true;

create table if not exists public.project_teams (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  join_code text not null,
  locked boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint project_teams_name_len check (char_length(trim(name)) between 1 and 60),
  constraint project_teams_code_unique unique (project_id, join_code)
);

create index if not exists project_teams_project_idx on public.project_teams (project_id);

create table if not exists public.project_team_members (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  team_id uuid not null references public.project_teams(id) on delete cascade,
  email text not null,
  user_id uuid references auth.users(id) on delete set null,
  joined_at timestamptz not null default now(),
  constraint project_team_members_email_lower check (email = lower(email)),
  constraint project_team_members_unique_per_project unique (project_id, email)
);

create index if not exists project_team_members_team_idx on public.project_team_members (team_id);
create index if not exists project_team_members_user_idx on public.project_team_members (user_id) where user_id is not null;

alter table public.bookings
  add column if not exists team_id uuid references public.project_teams(id) on delete set null;

create index if not exists bookings_team_idx on public.bookings (team_id) where team_id is not null;

-- Non-recursive RLS helper: avoids querying project_team_members inside its own policy.
create or replace function public.is_project_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_team_members m
    where m.team_id = p_team_id
      and (
        m.user_id = auth.uid()
        or m.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      )
  );
$$;

alter table public.project_teams enable row level security;
alter table public.project_team_members enable row level security;

drop policy if exists project_teams_admin on public.project_teams;
create policy project_teams_admin on public.project_teams
  for all
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

drop policy if exists project_teams_member_select on public.project_teams;
create policy project_teams_member_select on public.project_teams
  for select
  using (public.is_project_team_member(id));

drop policy if exists project_team_members_admin on public.project_team_members;
create policy project_team_members_admin on public.project_team_members
  for all
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

drop policy if exists project_team_members_member_select on public.project_team_members;
create policy project_team_members_member_select on public.project_team_members
  for select
  using (public.is_project_team_member(team_id));

-- Helper to generate a clean, readable 6-character join code (no 0/O/1/I ambiguity).
create or replace function public._generate_team_code(p_project_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chars constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_try int := 0;
  v_i int;
begin
  loop
    v_try := v_try + 1;
    v_code := '';
    for v_i in 1..6 loop
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    if not exists (
      select 1 from public.project_teams t
      where t.project_id = p_project_id and t.join_code = v_code
    ) then
      return v_code;
    end if;
    if v_try >= 20 then
      raise exception 'unknown' using errcode = 'P0001';
    end if;
  end loop;
end;
$$;

-- Student RPC: create a new team in a lab and become its first member.
create or replace function public.create_my_team(
  p_project_id uuid,
  p_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_mode text;
  v_name text;
  v_next_num int;
  v_team_id uuid;
begin
  if v_uid is null or v_email = '' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode into v_mode from public.projects p where p.id = p_project_id;
  if v_mode is null or v_mode = 'off' then
    raise exception 'teams_disabled' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('team_create:' || p_project_id::text || ':' || v_email, 0));

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    select count(*)::int + 1 into v_next_num
    from public.project_teams t where t.project_id = p_project_id;
    v_name := 'Team ' || v_next_num::text;
  else
    v_name := left(v_name, 60);
  end if;

  insert into public.project_teams (project_id, name, join_code, locked, created_by)
  values (p_project_id, v_name, public._generate_team_code(p_project_id), false, v_uid)
  returning id into v_team_id;

  insert into public.project_team_members (project_id, team_id, email, user_id)
  values (p_project_id, v_team_id, v_email, v_uid);

  return v_team_id;
end;
$$;

-- Student RPC: join an existing unlocked team using its 6-character join code.
create or replace function public.join_project_team(
  p_project_id uuid,
  p_code text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_mode text;
  v_max_size int;
  v_team record;
  v_cnt int;
begin
  if v_uid is null or v_email = '' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode, p.teams_max_size into v_mode, v_max_size
  from public.projects p where p.id = p_project_id;
  if v_mode is null or v_mode = 'off' then
    raise exception 'teams_disabled' using errcode = 'P0001';
  end if;

  select t.* into v_team
  from public.project_teams t
  where t.project_id = p_project_id
    and upper(t.join_code) = upper(trim(coalesce(p_code, '')))
  for update;

  if not found then
    raise exception 'team_code_not_found' using errcode = 'P0001';
  end if;

  if v_team.locked then
    raise exception 'team_locked' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_cnt
  from public.project_team_members m where m.team_id = v_team.id;
  if v_cnt >= v_max_size then
    raise exception 'team_full' using errcode = 'P0001';
  end if;

  insert into public.project_team_members (project_id, team_id, email, user_id)
  values (p_project_id, v_team.id, v_email, v_uid);

  return v_team.id;
end;
$$;

-- Student or Admin RPC: add a teammate email to a team (students only while unlocked & within max size).
create or replace function public.add_project_team_member(
  p_team_id uuid,
  p_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_target_email text := lower(trim(coalesce(p_email, '')));
  v_team public.project_teams%rowtype;
  v_is_admin boolean;
  v_max_size int;
  v_mode text;
  v_cnt int;
  v_target_uid uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if v_target_email = '' or position('@' in v_target_email) <= 1 or position('+' in split_part(v_target_email, '@', 1)) > 0 then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  select p.teams_mode, p.teams_max_size into v_mode, v_max_size
  from public.projects p where p.id = v_team.project_id;

  if not v_is_admin then
    if v_mode = 'off' then
      raise exception 'teams_disabled' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.project_team_members m
      where m.team_id = p_team_id and (m.user_id = v_uid or m.email = v_caller_email)
    ) then
      raise exception 'team_not_found' using errcode = 'P0001';
    end if;
    if v_team.locked then
      raise exception 'team_locked' using errcode = 'P0001';
    end if;
    select count(*)::int into v_cnt
    from public.project_team_members m where m.team_id = p_team_id;
    if v_cnt >= v_max_size then
      raise exception 'team_full' using errcode = 'P0001';
    end if;
  end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = v_team.project_id and m.email = v_target_email
  ) then
    raise exception 'member_already_in_team' using errcode = 'P0001';
  end if;

  select u.id into v_target_uid from auth.users u where lower(u.email) = v_target_email limit 1;

  insert into public.project_team_members (project_id, team_id, email, user_id)
  values (v_team.project_id, p_team_id, v_target_email, v_target_uid)
  returning id into v_id;

  return v_id;
end;
$$;

-- Student or Admin RPC: remove a member (or leave); students only while unlocked. Deletes empty unlocked team.
create or replace function public.remove_project_team_member(
  p_team_id uuid,
  p_member_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_team public.project_teams%rowtype;
  v_is_admin boolean;
  v_left int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  if not v_is_admin then
    if not exists (
      select 1 from public.project_team_members m
      where m.team_id = p_team_id and (m.user_id = v_uid or m.email = v_caller_email)
    ) then
      raise exception 'team_not_found' using errcode = 'P0001';
    end if;
    if v_team.locked then
      raise exception 'team_locked' using errcode = 'P0001';
    end if;
  end if;

  delete from public.project_team_members where id = p_member_id and team_id = p_team_id;

  if not v_is_admin then
    select count(*)::int into v_left from public.project_team_members where team_id = p_team_id;
    if v_left = 0 then
      delete from public.project_teams where id = p_team_id;
    end if;
  end if;
end;
$$;

-- Student or Admin RPC: rename a team (students only while unlocked).
create or replace function public.rename_project_team(
  p_team_id uuid,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_team public.project_teams%rowtype;
  v_name text := left(trim(coalesce(p_name, '')), 60);
  v_is_admin boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if v_name = '' then
    raise exception 'invalid_team_name' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  if not v_is_admin then
    if not exists (
      select 1 from public.project_team_members m
      where m.team_id = p_team_id and (m.user_id = v_uid or m.email = v_caller_email)
    ) then
      raise exception 'team_not_found' using errcode = 'P0001';
    end if;
    if v_team.locked then
      raise exception 'team_locked' using errcode = 'P0001';
    end if;
  end if;

  update public.project_teams set name = v_name where id = p_team_id;
end;
$$;

-- Upgrade book_turn(): enforce team-level caps across all team members when teams_mode <> 'off',
-- require team membership when teams_mode = 'required', lock team on first booking when teams_lock_on_book = true,
-- and auto-attach team members to booking_members so reminders, My bookings, Excel, and Table Cards include everyone.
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
    elsif v_teams_mode = 'required' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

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
          v_team_id is not null and (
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
    if v_team_id is not null then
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
          v_team_id is not null and (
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
    if v_team_id is not null then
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
        or (v_team_id is not null and b.team_id = v_team_id)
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
  if v_team_id is not null then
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

-- Also update purge_personal_data() to wipe project_team_members and project_teams on semester purge.
create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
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
    delete from public.project_team_members tm where tm.project_id = v_project.id;
    delete from public.project_teams pt where pt.project_id = v_project.id;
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
      and not exists (select 1 from public.project_team_members tm where tm.project_id = v_project.id and tm.user_id = m.user_id)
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
    and not exists (select 1 from public.project_team_members tm where tm.user_id = u.id or tm.email = lower(u.email))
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

grant execute on function public.create_my_team(uuid, text) to authenticated;
grant execute on function public.join_project_team(uuid, text) to authenticated;
grant execute on function public.add_project_team_member(uuid, text) to authenticated;
grant execute on function public.remove_project_team_member(uuid, uuid) to authenticated;
grant execute on function public.rename_project_team(uuid, text) to authenticated;
grant execute on function public.is_project_team_member(uuid) to authenticated;
revoke all on function public._generate_team_code(uuid) from public;
