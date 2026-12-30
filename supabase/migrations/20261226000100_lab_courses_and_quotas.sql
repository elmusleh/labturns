-- Unified Physical Lab (projects) -> Optional Internal Courses (courses) architecture:
-- 1. public.courses + global top-level slug uniqueness across projects and courses
-- 2. public.lab_group_course_settings (optional per-course booking_mode / seats_per_turn overrides)
-- 3. public.session_hardware_quotas & session_series_hardware_quotas (dynamic pool OR per-course/per-session unit caps + optional timed auto-release)
-- 4. Physical kit non-overlap across overlapping sessions (turns unique per (session_id, kit_id, starts_at) + physical busy checks under advisory locks)
-- 5. Single-course bench enforcement + GDPR-isolated Course Staff vs Lab Admin roles
-- 6. Atomic convert_project_to_multi_course, preview_merge_projects, and merge_projects_into_courses RPCs

-- ============================================================================
-- 1. Turns uniqueness upgrade for overlapping sessions sharing physical kits
-- ============================================================================

alter table public.turns drop constraint if exists turns_kit_id_starts_at_key;
alter table public.turns add constraint turns_session_kit_starts_key unique (session_id, kit_id, starts_at);
create index if not exists turns_kit_window_idx on public.turns (kit_id, starts_at, ends_at);

-- Update _generate_turns so overlapping sessions in the same lab can both generate turns
-- for shared physical kits (physical mutual exclusion is enforced at booking time!).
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
      -- Never create overlapping turns on the same kit WITHIN the same session.
      if not exists (
        select 1 from public.turns existing
        where existing.session_id = p_session_id
          and existing.kit_id = v_kit.id
          and existing.starts_at < v_end
          and existing.ends_at > v_start
      ) then
        insert into public.turns (session_id, kit_id, project_id, starts_at, ends_at)
        values (p_session_id, v_kit.id, v_session.project_id, v_start, v_end)
        on conflict (session_id, kit_id, starts_at) do nothing;
        v_count := v_count + 1;
      end if;
      v_start := v_end + v_gap;
    end loop;
  end loop;
  return v_count;
end;
$$;
revoke all on function public._generate_turns(uuid) from public, anon, authenticated;

-- ============================================================================
-- 2. Courses table + global top-level slug uniqueness
-- ============================================================================

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$' or slug ~ '^[a-z0-9]$'),
  previous_slugs text[] not null default '{}',
  status text not null default 'open' check (status in ('draft', 'open', 'closed', 'archived')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  code text not null default '' check (char_length(code) <= 24),
  term_label text check (term_label is null or char_length(term_label) <= 40),
  lecturer_name text check (lecturer_name is null or char_length(lecturer_name) <= 120),
  coordinator_email text check (coordinator_email is null or char_length(coordinator_email) <= 160),
  description text not null default '' check (char_length(description) <= 400),
  access_mode text check (access_mode is null or access_mode in ('open', 'domains', 'invite_only')),
  allowed_domains text[],
  private_schedule boolean,
  max_upcoming_bookings smallint check (max_upcoming_bookings is null or max_upcoming_bookings between 1 and 50),
  max_bookings_per_hardware smallint check (max_bookings_per_hardware is null or max_bookings_per_hardware between 1 and 50),
  booking_window_days smallint check (booking_window_days is null or booking_window_days between 1 and 365),
  teams_mode text check (teams_mode is null or teams_mode in ('off', 'optional', 'required')),
  teams_max_size smallint check (teams_max_size is null or teams_max_size between 2 and 20),
  teams_lock_on_book boolean,
  expected_students smallint check (expected_students is null or expected_students between 1 and 2000),
  retention_mode text check (retention_mode is null or retention_mode in ('semester', 'rolling')),
  delete_after date,
  purged_at timestamptz,
  sort smallint not null default 0,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, project_id)
);

create unique index courses_slug_key on public.courses (lower(slug));
create index courses_project_idx on public.courses (project_id, sort, name);
create index courses_status_idx on public.courses (status) where status <> 'archived';

create or replace function public.enforce_unique_top_level_slug()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
  v_prev text[];
  v_all text[];
  v_s text;
  v_reserved constant text[] := array[
    'login','logout','account','admin','api','new','privacy','terms','contact',
    'impressum','legal','r','claim','auth','demo','guide','book','me','schedule',
    'help','about','settings','courses','labs'
  ];
begin
  if TG_TABLE_NAME = 'projects' then
    v_slug := lower(btrim(new.project_slug));
    v_prev := coalesce(new.previous_project_slugs, '{}'::text[]);
    new.project_slug := v_slug;
  else
    v_slug := lower(btrim(new.slug));
    v_prev := coalesce(new.previous_slugs, '{}'::text[]);
    new.slug := v_slug;
  end if;

  if v_slug = '' or v_slug = any(v_reserved) then
    raise exception 'project_code_taken' using errcode = 'P0001';
  end if;

  -- Check both current slug and any previous_slugs against every other project and course.
  v_all := array_append(v_prev, v_slug);
  foreach v_s in array v_all loop
    v_s := lower(btrim(coalesce(v_s, '')));
    if v_s = '' then
      continue;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('slug:' || v_s, 7));

    if exists (
      select 1 from public.projects p
      where (TG_TABLE_NAME <> 'projects' or p.id <> new.id)
        and (lower(p.project_slug) = v_s or v_s = any(p.previous_project_slugs))
    ) then
      raise exception 'project_code_taken' using errcode = 'P0001';
    end if;

    if exists (
      select 1 from public.courses c
      where (TG_TABLE_NAME <> 'courses' or c.id <> new.id)
        and (lower(c.slug) = v_s or v_s = any(c.previous_slugs))
    ) then
      raise exception 'project_code_taken' using errcode = 'P0001';
    end if;
  end loop;

  return new;
end;
$$;
revoke all on function public.enforce_unique_top_level_slug() from public, anon, authenticated;

drop trigger if exists projects_check_slugs on public.projects;
drop trigger if exists enforce_unique_project_slug on public.projects;
create trigger enforce_unique_project_slug
  before insert or update of project_slug, previous_project_slugs on public.projects
  for each row execute function public.enforce_unique_top_level_slug();

drop trigger if exists enforce_unique_course_slug on public.courses;
create trigger enforce_unique_course_slug
  before insert or update of slug, previous_slugs on public.courses
  for each row execute function public.enforce_unique_top_level_slug();

drop trigger if exists courses_touch on public.courses;
create trigger courses_touch
  before update on public.courses
  for each row execute function public.touch_updated_at();

-- ============================================================================
-- 3. Per-course hardware overrides (Option 1A) & session quotas (Option 4A)
-- ============================================================================

create table public.lab_group_course_settings (
  lab_group_id uuid not null,
  course_id uuid not null,
  project_id uuid not null references public.projects (id) on delete cascade,
  booking_mode text not null check (booking_mode in ('seats', 'solo', 'team_unit')),
  seats_per_turn smallint not null check (seats_per_turn between 1 and 20),
  max_team_size smallint not null default 5 check (max_team_size between 1 and 20),
  primary key (lab_group_id, course_id),
  check ((booking_mode in ('solo', 'team_unit') and seats_per_turn = 1) or booking_mode = 'seats'),
  foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id) on delete cascade,
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade
);
create index lab_group_course_settings_project_idx on public.lab_group_course_settings (project_id, course_id);

create table public.session_hardware_quotas (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  session_id uuid not null,
  lab_group_id uuid not null,
  course_id uuid null,
  max_units smallint not null check (max_units between 0 and 200),
  release_before_hours smallint null check (release_before_hours is null or release_before_hours between 1 and 168),
  foreign key (session_id, project_id) references public.sessions (id, project_id) on delete cascade,
  foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id) on delete cascade,
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade
);
create unique index session_hardware_quotas_session_uniq
  on public.session_hardware_quotas (session_id, lab_group_id) where course_id is null;
create unique index session_hardware_quotas_course_uniq
  on public.session_hardware_quotas (session_id, lab_group_id, course_id) where course_id is not null;
create index session_hardware_quotas_session_idx on public.session_hardware_quotas (session_id);

create table public.session_series_hardware_quotas (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  series_id uuid not null,
  lab_group_id uuid not null,
  course_id uuid null,
  max_units smallint not null check (max_units between 0 and 200),
  release_before_hours smallint null check (release_before_hours is null or release_before_hours between 1 and 168),
  foreign key (series_id, project_id) references public.session_series (id, project_id) on delete cascade,
  foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id) on delete cascade,
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade
);
create unique index session_series_hardware_quotas_series_uniq
  on public.session_series_hardware_quotas (series_id, lab_group_id) where course_id is null;
create unique index session_series_hardware_quotas_course_uniq
  on public.session_series_hardware_quotas (series_id, lab_group_id, course_id) where course_id is not null;
create index session_series_hardware_quotas_series_idx on public.session_series_hardware_quotas (series_id);

-- ============================================================================
-- 4. Course scoping columns on existing tables
-- ============================================================================

alter table public.lab_groups add column if not exists course_ids uuid[];
create index if not exists lab_groups_course_ids_idx on public.lab_groups using gin (course_ids);

alter table public.sessions add column if not exists course_ids uuid[];
create index if not exists sessions_course_ids_idx on public.sessions using gin (course_ids);

alter table public.session_series add column if not exists course_ids uuid[];
create index if not exists session_series_course_ids_idx on public.session_series using gin (course_ids);

alter table public.bookings add column if not exists course_id uuid;
alter table public.bookings drop constraint if exists bookings_course_project_fkey;
alter table public.bookings add constraint bookings_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete set null (course_id);
create index if not exists bookings_course_idx on public.bookings (project_id, course_id, status) where course_id is not null;

alter table public.booking_members add column if not exists course_id uuid;
alter table public.booking_members drop constraint if exists booking_members_course_project_fkey;
alter table public.booking_members add constraint booking_members_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete set null (course_id);

alter table public.project_allowlist add column if not exists id uuid default gen_random_uuid() not null;
alter table public.project_allowlist add column if not exists course_id uuid;
alter table public.project_allowlist drop constraint if exists project_allowlist_pkey;
alter table public.project_allowlist add constraint project_allowlist_pkey primary key (id);
alter table public.project_allowlist drop constraint if exists project_allowlist_course_project_fkey;
alter table public.project_allowlist add constraint project_allowlist_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
create unique index if not exists project_allowlist_lab_wide_uniq
  on public.project_allowlist (project_id, email) where course_id is null;
create unique index if not exists project_allowlist_course_uniq
  on public.project_allowlist (project_id, course_id, email) where course_id is not null;

alter table public.project_teams add column if not exists course_id uuid;
alter table public.project_teams drop constraint if exists project_teams_course_project_fkey;
alter table public.project_teams add constraint project_teams_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
create index if not exists project_teams_course_idx on public.project_teams (project_id, course_id) where course_id is not null;

alter table public.project_team_members add column if not exists course_id uuid;
alter table public.project_team_members drop constraint if exists project_team_members_course_project_fkey;
alter table public.project_team_members add constraint project_team_members_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
alter table public.project_team_members drop constraint if exists project_team_members_unique_per_project;
create unique index if not exists project_team_members_lab_uniq
  on public.project_team_members (project_id, email) where course_id is null;
create unique index if not exists project_team_members_course_uniq
  on public.project_team_members (project_id, course_id, email) where course_id is not null;

alter table public.waitlist add column if not exists course_id uuid;
alter table public.waitlist drop constraint if exists waitlist_course_project_fkey;
alter table public.waitlist add constraint waitlist_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
create index if not exists waitlist_course_idx on public.waitlist (project_id, course_id) where course_id is not null;

alter table public.walkin_done add column if not exists course_id uuid;
alter table public.walkin_done drop constraint if exists walkin_done_course_project_fkey;
alter table public.walkin_done add constraint walkin_done_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;

alter table public.project_members add column if not exists id uuid default gen_random_uuid() not null;
alter table public.project_members add column if not exists course_id uuid;
alter table public.project_members drop constraint if exists project_members_pkey;
alter table public.project_members add constraint project_members_pkey primary key (id);
alter table public.project_members drop constraint if exists project_members_course_project_fkey;
alter table public.project_members add constraint project_members_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
create unique index if not exists project_members_lab_uniq
  on public.project_members (project_id, user_id) where course_id is null;
create unique index if not exists project_members_course_uniq
  on public.project_members (project_id, course_id, user_id) where course_id is not null;

alter table public.project_staff add column if not exists id uuid default gen_random_uuid() not null;
alter table public.project_staff add column if not exists course_id uuid;
alter table public.project_staff drop constraint if exists project_staff_pkey;
alter table public.project_staff add constraint project_staff_pkey primary key (id);
alter table public.project_staff drop constraint if exists project_staff_course_project_fkey;
alter table public.project_staff add constraint project_staff_course_project_fkey
  foreign key (course_id, project_id) references public.courses (id, project_id) on delete cascade;
create unique index if not exists project_staff_lab_admin_uniq
  on public.project_staff (project_id, email) where course_id is null;
create unique index if not exists project_staff_course_staff_uniq
  on public.project_staff (project_id, course_id, email) where course_id is not null;
create index if not exists project_staff_course_idx on public.project_staff (project_id, course_id) where course_id is not null;

-- Trigger to validate course_ids arrays on lab_groups, sessions, session_series.
create or replace function public.validate_course_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean uuid[];
  v_raw_distinct int;
begin
  if new.course_ids is null then
    return new;
  end if;
  if cardinality(new.course_ids) = 0 then
    raise exception 'invalid_course_scope' using errcode = 'P0001';
  end if;

  select count(distinct x)::int into v_raw_distinct from unnest(new.course_ids) as x;
  select array_agg(c.id order by c.id) into v_clean
  from public.courses c
  where c.project_id = new.project_id
    and c.id = any(new.course_ids);

  if coalesce(cardinality(v_clean), 0) <> v_raw_distinct then
    raise exception 'invalid_course_scope' using errcode = 'P0001';
  end if;

  new.course_ids := v_clean;
  return new;
end;
$$;
revoke all on function public.validate_course_scope() from public, anon, authenticated;

drop trigger if exists validate_lab_groups_course_scope on public.lab_groups;
create trigger validate_lab_groups_course_scope
  before insert or update of course_ids on public.lab_groups
  for each row execute function public.validate_course_scope();

drop trigger if exists validate_sessions_course_scope on public.sessions;
create trigger validate_sessions_course_scope
  before insert or update of course_ids on public.sessions
  for each row execute function public.validate_course_scope();

drop trigger if exists validate_session_series_course_scope on public.session_series;
create trigger validate_session_series_course_scope
  before insert or update of course_ids on public.session_series
  for each row execute function public.validate_course_scope();

-- ============================================================================
-- 5. Staff role helpers, access helpers & GDPR-isolated RLS policies
-- ============================================================================

-- Lab-wide admin (course_id IS NULL) OR platform admin with active opt-in support_access_until.
create or replace function public.is_project_lab_admin(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.project_staff s
    where s.project_id = p_project_id
      and s.course_id is null
      and s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  ) or (
    public.is_platform_admin()
    and exists (
      select 1 from public.projects p
      where p.id = p_project_id
        and p.support_access_until is not null
        and p.support_access_until > now()
    )
  );
$$;
revoke all on function public.is_project_lab_admin(uuid) from public;
grant execute on function public.is_project_lab_admin(uuid) to authenticated, service_role;

-- Admin for a specific course inside a lab: true for Lab Admin OR Course Staff of p_course_id.
create or replace function public.is_course_admin(p_project_id uuid, p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_project_lab_admin(p_project_id)
    or (
      p_course_id is not null
      and exists (
        select 1 from public.project_staff s
        where s.project_id = p_project_id
          and s.course_id = p_course_id
          and s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      )
    );
$$;
revoke all on function public.is_course_admin(uuid, uuid) from public;
grant execute on function public.is_course_admin(uuid, uuid) to authenticated, service_role;

-- NULL for Lab Admin (unrestricted), array of course IDs for Course Staff, empty array otherwise.
create or replace function public.staff_course_ids(p_project_id uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when public.is_project_lab_admin(p_project_id) then null
    else coalesce((
      select array_agg(s.course_id)
      from public.project_staff s
      where s.project_id = p_project_id
        and s.course_id is not null
        and s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    ), '{}'::uuid[])
  end;
$$;
revoke all on function public.staff_course_ids(uuid) from public;
grant execute on function public.staff_course_ids(uuid) to authenticated, service_role;

-- Keep at least one Lab Admin (course_id IS NULL) on every non-archived project.
create or replace function public.keep_one_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.projects p where p.id = old.project_id and p.status <> 'archived')
     and not exists (select 1 from public.project_staff s where s.project_id = old.project_id and s.course_id is null) then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
revoke all on function public.keep_one_staff() from public, anon, authenticated;

-- Also guard UPDATE of course_id on project_staff so last Lab Admin cannot be demoted to Course Staff.
drop trigger if exists project_staff_keep_one on public.project_staff;
create constraint trigger project_staff_keep_one
  after delete or update of course_id on public.project_staff
  deferrable initially deferred
  for each row execute function public.keep_one_staff();

-- Invite check with optional course scope (lab-wide invite applies to all courses; course invite only to that course).
create or replace function public.is_course_invited(p_project_id uuid, p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_allowlist a
    where a.project_id = p_project_id
      and a.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      and (a.course_id is null or (p_course_id is not null and a.course_id = p_course_id))
  );
$$;
revoke all on function public.is_course_invited(uuid, uuid) from public;
grant execute on function public.is_course_invited(uuid, uuid) to anon, authenticated, service_role;

create or replace function public.is_project_invited(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_allowlist a
    where a.project_id = p_project_id
      and a.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;
revoke all on function public.is_project_invited(uuid) from public;
grant execute on function public.is_project_invited(uuid) to anon, authenticated, service_role;

-- Schedule read check for a project or a specific course within it.
create or replace function public.can_read_course_schedule(p_project_id uuid, p_course_id uuid default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    (select auth.role()) = 'service_role'
    or exists (
      select 1
      from public.projects p
      left join public.courses c on c.id = p_course_id and c.project_id = p.id
      where p.id = p_project_id
        and (p_course_id is null or c.id is not null)
        and (
          coalesce(c.status, p.status) <> 'draft'
          or public.is_course_admin(p.id, p_course_id)
        )
        and (
          not (coalesce(c.access_mode, p.access_mode) = 'invite_only' and coalesce(c.private_schedule, p.private_schedule))
          or public.is_course_admin(p.id, p_course_id)
          or public.is_course_invited(p.id, p_course_id)
        )
    );
$$;
revoke all on function public.can_read_course_schedule(uuid, uuid) from public;
grant execute on function public.can_read_course_schedule(uuid, uuid) to anon, authenticated, service_role;

-- Bookability check for a project or a specific course within it.
create or replace function public._require_bookable_course(p_project_id uuid, p_course_id uuid default null)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_access_mode text;
  v_domains text[];
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_domain text := split_part(v_email, '@', 2);
begin
  if p_course_id is not null then
    select coalesce(c.status, p.status),
           coalesce(c.access_mode, p.access_mode),
           coalesce(c.allowed_domains, p.allowed_domains)
      into v_status, v_access_mode, v_domains
    from public.courses c
    join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.status, p.access_mode, p.allowed_domains
      into v_status, v_access_mode, v_domains
    from public.projects p
    where p.id = p_project_id;
  end if;

  if not found then
    raise exception 'turn_not_found' using errcode = 'P0001';
  end if;
  if public.is_course_admin(p_project_id, p_course_id) then
    return;
  end if;
  if v_status <> 'open' then
    raise exception 'project_closed' using errcode = 'P0001';
  end if;
  if v_access_mode = 'invite_only' then
    if not public.is_course_invited(p_project_id, p_course_id) then
      raise exception 'invite_required' using errcode = 'P0001';
    end if;
    return;
  end if;
  if coalesce(cardinality(v_domains), 0) > 0 and not (v_domain = any(v_domains)) then
    raise exception 'domain_not_allowed' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public._require_bookable_course(uuid, uuid) from public, anon, authenticated;

create or replace function public._email_allowed_in_course(p_project_id uuid, p_course_id uuid, p_email text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $_$
declare
  v_access_mode text;
  v_domains text[];
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_domain text := split_part(v_email, '@', 2);
begin
  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return 'invalid_email';
  end if;
  if position('+' in split_part(v_email, '@', 1)) > 0 then
    return 'email_alias_not_allowed';
  end if;

  if p_course_id is not null then
    select coalesce(c.access_mode, p.access_mode),
           coalesce(c.allowed_domains, p.allowed_domains)
      into v_access_mode, v_domains
    from public.courses c
    join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.access_mode, p.allowed_domains
      into v_access_mode, v_domains
    from public.projects p where p.id = p_project_id;
  end if;

  if not found then
    return 'booking_not_found';
  end if;

  if exists (select 1 from public.platform_admins a where a.email = v_email)
     or exists (
       select 1 from public.project_staff s
       where s.project_id = p_project_id
         and s.email = v_email
         and (s.course_id is null or s.course_id = p_course_id)
     ) then
    return null;
  end if;

  if v_access_mode = 'invite_only' then
    if not exists (
      select 1 from public.project_allowlist a
      where a.project_id = p_project_id
        and a.email = v_email
        and (a.course_id is null or (p_course_id is not null and a.course_id = p_course_id))
    ) then
      return 'invite_required';
    end if;
    return null;
  end if;

  if coalesce(cardinality(v_domains), 0) > 0 and not (v_domain = any(v_domains)) then
    return 'domain_not_allowed';
  end if;

  return null;
end;
$_$;
revoke all on function public._email_allowed_in_course(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.can_participate_in_course(p_project_id uuid, p_course_id uuid default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_access_mode text;
  v_domains text[];
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_domain text := split_part(v_email, '@', 2);
begin
  if public.is_course_admin(p_project_id, p_course_id) then
    return true;
  end if;
  if p_course_id is not null then
    select coalesce(c.status, p.status),
           coalesce(c.access_mode, p.access_mode),
           coalesce(c.allowed_domains, p.allowed_domains)
      into v_status, v_access_mode, v_domains
    from public.courses c
    join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.status, p.access_mode, p.allowed_domains
      into v_status, v_access_mode, v_domains
    from public.projects p where p.id = p_project_id;
  end if;
  if not found or v_status <> 'open' or v_email = '' then
    return false;
  end if;
  if v_access_mode = 'invite_only' then
    return public.is_course_invited(p_project_id, p_course_id);
  end if;
  if coalesce(cardinality(v_domains), 0) > 0 then
    return v_domain = any(v_domains);
  end if;
  return v_domain <> '';
end;
$$;
revoke all on function public.can_participate_in_course(uuid, uuid) from public;
grant execute on function public.can_participate_in_course(uuid, uuid) to authenticated, service_role;

-- RLS on new tables
alter table public.courses enable row level security;
revoke all on public.courses from anon;
grant select, insert, update, delete on public.courses to authenticated;
grant all on public.courses to service_role;

create policy courses_read on public.courses for select to authenticated
  using (status <> 'draft' or public.is_course_admin(project_id, id));
create policy courses_lab_admin_write on public.courses for insert to authenticated
  with check (public.is_project_lab_admin(project_id));
create policy courses_lab_admin_update on public.courses for update to authenticated
  using (public.is_project_lab_admin(project_id))
  with check (public.is_project_lab_admin(project_id));
create policy courses_lab_admin_delete on public.courses for delete to authenticated
  using (public.is_project_lab_admin(project_id));

alter table public.lab_group_course_settings enable row level security;
revoke all on public.lab_group_course_settings from anon;
grant select, insert, update, delete on public.lab_group_course_settings to authenticated;
grant all on public.lab_group_course_settings to service_role;

create policy lab_group_course_settings_read on public.lab_group_course_settings for select to authenticated
  using (public.can_read_course_schedule(project_id, course_id) or public.is_project_admin(project_id));
create policy lab_group_course_settings_admin on public.lab_group_course_settings for all to authenticated
  using (public.is_project_lab_admin(project_id))
  with check (public.is_project_lab_admin(project_id));

alter table public.session_hardware_quotas enable row level security;
revoke all on public.session_hardware_quotas from anon;
grant select, insert, update, delete on public.session_hardware_quotas to authenticated;
grant all on public.session_hardware_quotas to service_role;

create policy session_hardware_quotas_read on public.session_hardware_quotas for select to authenticated
  using (public.is_project_admin(project_id));
create policy session_hardware_quotas_admin on public.session_hardware_quotas for all to authenticated
  using (public.is_project_lab_admin(project_id) or public.is_course_admin(project_id, course_id))
  with check (public.is_project_lab_admin(project_id) or public.is_course_admin(project_id, course_id));

alter table public.session_series_hardware_quotas enable row level security;
revoke all on public.session_series_hardware_quotas from anon;
grant select, insert, update, delete on public.session_series_hardware_quotas to authenticated;
grant all on public.session_series_hardware_quotas to service_role;

create policy session_series_hardware_quotas_read on public.session_series_hardware_quotas for select to authenticated
  using (public.is_project_admin(project_id));
create policy session_series_hardware_quotas_admin on public.session_series_hardware_quotas for all to authenticated
  using (public.is_project_lab_admin(project_id) or public.is_course_admin(project_id, course_id))
  with check (public.is_project_lab_admin(project_id) or public.is_course_admin(project_id, course_id));

-- Tighten GDPR-isolated RLS policies on existing tables so Course Staff ONLY see/edit their own course!
drop policy if exists bookings_own on public.bookings;
create policy bookings_own on public.bookings for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_project_lab_admin(project_id)
    or (course_id is not null and public.is_course_admin(project_id, course_id))
    or public.is_booking_member(id)
  );

drop policy if exists booking_members_read on public.booking_members;
create policy booking_members_read on public.booking_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    or public.is_project_lab_admin(project_id)
    or (course_id is not null and public.is_course_admin(project_id, course_id))
    or public.is_booking_owner(booking_id)
    or public.is_booking_member(booking_id)
  );

drop policy if exists project_allowlist_admin on public.project_allowlist;
create policy project_allowlist_admin on public.project_allowlist to authenticated
  using (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)))
  with check (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)));

drop policy if exists project_teams_admin on public.project_teams;
create policy project_teams_admin on public.project_teams to authenticated
  using (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)))
  with check (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)));

drop policy if exists project_team_members_admin on public.project_team_members;
create policy project_team_members_admin on public.project_team_members to authenticated
  using (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)))
  with check (public.is_project_lab_admin(project_id) or (course_id is not null and public.is_course_admin(project_id, course_id)));

drop policy if exists waitlist_own_read on public.waitlist;
create policy waitlist_own_read on public.waitlist for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_project_lab_admin(project_id)
    or (course_id is not null and public.is_course_admin(project_id, course_id))
  );

drop policy if exists waitlist_own_insert on public.waitlist;
create policy waitlist_own_insert on public.waitlist for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_participate_in_course(project_id, course_id)
  );

drop policy if exists walkin_own_insert on public.walkin_done;
create policy walkin_own_insert on public.walkin_done for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_participate_in_course(project_id, course_id)
  );

drop policy if exists project_staff_insert on public.project_staff;
create policy project_staff_insert on public.project_staff for insert to authenticated
  with check (public.is_project_lab_admin(project_id));

drop policy if exists project_staff_delete on public.project_staff;
create policy project_staff_delete on public.project_staff for delete to authenticated
  using (public.is_project_lab_admin(project_id));

drop policy if exists project_staff_update on public.project_staff;
create policy project_staff_update on public.project_staff for update to authenticated
  using (
    public.is_project_lab_admin(project_id)
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  )
  with check (
    public.is_project_lab_admin(project_id)
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );

-- Hardware & Lab settings write access stays Lab-Admin only; Course Staff can still read them.
drop policy if exists lab_groups_admin on public.lab_groups;
create policy lab_groups_admin on public.lab_groups to authenticated
  using (public.is_project_lab_admin(project_id))
  with check (public.is_project_lab_admin(project_id));

drop policy if exists kits_admin on public.kits;
create policy kits_admin on public.kits to authenticated
  using (public.is_project_lab_admin(project_id))
  with check (public.is_project_lab_admin(project_id));

drop policy if exists projects_update on public.projects;
create policy projects_update on public.projects for update to authenticated
  using (public.is_project_lab_admin(id))
  with check (public.is_project_lab_admin(id));

drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated
  using (public.is_project_lab_admin(id));

-- Course Staff can manage sessions scoped exclusively to their own course(s); Lab Admins can manage all sessions.
drop policy if exists sessions_admin on public.sessions;
create policy sessions_admin on public.sessions to authenticated
  using (
    public.is_project_lab_admin(project_id)
    or (
      course_ids is not null
      and cardinality(course_ids) > 0
      and course_ids <@ coalesce(public.staff_course_ids(project_id), '{}'::uuid[])
    )
  )
  with check (
    public.is_project_lab_admin(project_id)
    or (
      course_ids is not null
      and cardinality(course_ids) > 0
      and course_ids <@ coalesce(public.staff_course_ids(project_id), '{}'::uuid[])
    )
  );

drop policy if exists session_series_admin on public.session_series;
create policy session_series_admin on public.session_series to authenticated
  using (
    public.is_project_lab_admin(project_id)
    or (
      course_ids is not null
      and cardinality(course_ids) > 0
      and course_ids <@ coalesce(public.staff_course_ids(project_id), '{}'::uuid[])
    )
  )
  with check (
    public.is_project_lab_admin(project_id)
    or (
      course_ids is not null
      and cardinality(course_ids) > 0
      and course_ids <@ coalesce(public.staff_course_ids(project_id), '{}'::uuid[])
    )
  );

-- Update booking_owner_email for GDPR isolation
create or replace function public.booking_owner_email(p_booking_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select u.email::text
  from public.bookings b
  join auth.users u on u.id = b.user_id
  where b.id = p_booking_id
    and (
      public.is_booking_owner(b.id)
      or public.is_booking_member(b.id)
      or public.is_course_admin(b.project_id, b.course_id)
    )
  limit 1;
$$;
revoke all on function public.booking_owner_email(uuid) from public;
grant execute on function public.booking_owner_email(uuid) to authenticated, service_role;

-- ============================================================================
-- 6. Physical kit busy checks, effective hardware config & quota helpers
-- ============================================================================

-- Effective (booking_mode, seats_per_turn, max_team_size) for a hardware group + optional course override (Option 1A).
create or replace function public._effective_group_config(p_lab_group_id uuid, p_course_id uuid default null)
returns table (booking_mode text, seats_per_turn int, max_team_size int)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(o.booking_mode, g.booking_mode),
    coalesce(o.seats_per_turn, g.seats_per_turn)::int,
    coalesce(o.max_team_size, g.max_team_size)::int
  from public.lab_groups g
  left join public.lab_group_course_settings o
    on o.lab_group_id = g.id and o.course_id = p_course_id
  where g.id = p_lab_group_id;
$$;
revoke all on function public._effective_group_config(uuid, uuid) from public, anon, authenticated;

-- True when p_kit_id has an active booking in ANY OTHER overlapping turn (across all sessions in the lab).
create or replace function public._kit_is_physically_busy_other_turn(
  p_kit_id uuid,
  p_turn_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_ignore_booking_id uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    where t.kit_id = p_kit_id
      and t.id <> p_turn_id
      and b.status = 'active'
      and (p_ignore_booking_id is null or b.id <> p_ignore_booking_id)
      and t.starts_at < p_ends_at
      and t.ends_at > p_starts_at
  );
$$;
revoke all on function public._kit_is_physically_busy_other_turn(uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- Non-throwing quota inspector used by BOTH public_schedule() AND booking RPCs!
-- Returns NULL remaining when no quota applies (or when release_before_hours has already passed).
create or replace function public._quota_info(
  p_session_id uuid,
  p_lab_group_id uuid,
  p_course_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_ignore_booking_id uuid default null
)
returns table (remaining int, effective_cap int, release_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_session_start timestamptz;
  v_sess_q record;
  v_course_q record;
  v_sess_used int := 0;
  v_course_used int := 0;
  v_sess_rem int := null;
  v_course_rem int := null;
  v_sess_rel timestamptz := null;
  v_course_rel timestamptz := null;
  v_cap int := null;
  v_rem int := null;
  v_rel timestamptz := null;
begin
  select s.starts_at into v_session_start from public.sessions s where s.id = p_session_id;
  if not found then
    return query select null::int, null::int, null::timestamptz;
    return;
  end if;

  select q.max_units::int as max_units, q.release_before_hours
    into v_sess_q
  from public.session_hardware_quotas q
  where q.session_id = p_session_id
    and q.lab_group_id = p_lab_group_id
    and q.course_id is null
  limit 1;

  if v_sess_q.max_units is not null then
    if v_sess_q.release_before_hours is not null then
      v_sess_rel := v_session_start - make_interval(hours => v_sess_q.release_before_hours);
    end if;
    if v_sess_rel is null or now() < v_sess_rel then
      select count(distinct t.kit_id)::int into v_sess_used
      from public.bookings b
      join public.turns t on t.id = b.turn_id
      join public.kits k on k.id = t.kit_id
      where t.session_id = p_session_id
        and k.lab_group_id = p_lab_group_id
        and b.status = 'active'
        and (p_ignore_booking_id is null or b.id <> p_ignore_booking_id)
        and t.starts_at < p_ends_at
        and t.ends_at > p_starts_at;
      v_sess_rem := greatest(v_sess_q.max_units - v_sess_used, 0);
    end if;
  end if;

  if p_course_id is not null then
    select q.max_units::int as max_units, q.release_before_hours
      into v_course_q
    from public.session_hardware_quotas q
    where q.session_id = p_session_id
      and q.lab_group_id = p_lab_group_id
      and q.course_id = p_course_id
    limit 1;

    if v_course_q.max_units is not null then
      if v_course_q.release_before_hours is not null then
        v_course_rel := v_session_start - make_interval(hours => v_course_q.release_before_hours);
      end if;
      if v_course_rel is null or now() < v_course_rel then
        select count(distinct t.kit_id)::int into v_course_used
        from public.bookings b
        join public.turns t on t.id = b.turn_id
        join public.kits k on k.id = t.kit_id
        where t.session_id = p_session_id
          and k.lab_group_id = p_lab_group_id
          and b.status = 'active'
          and b.course_id = p_course_id
          and (p_ignore_booking_id is null or b.id <> p_ignore_booking_id)
          and t.starts_at < p_ends_at
          and t.ends_at > p_starts_at;
        v_course_rem := greatest(v_course_q.max_units - v_course_used, 0);
      end if;
    end if;
  end if;

  if v_sess_rem is not null and v_course_rem is not null then
    v_rem := least(v_sess_rem, v_course_rem);
    v_cap := least(v_sess_q.max_units, v_course_q.max_units);
    v_rel := coalesce(v_course_rel, v_sess_rel);
  elsif v_course_rem is not null then
    v_rem := v_course_rem;
    v_cap := v_course_q.max_units;
    v_rel := v_course_rel;
  elsif v_sess_rem is not null then
    v_rem := v_sess_rem;
    v_cap := v_sess_q.max_units;
    v_rel := v_sess_rel;
  end if;

  return query select v_rem, v_cap, v_rel;
end;
$$;
revoke all on function public._quota_info(uuid, uuid, uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- ============================================================================
-- 7. public_schedule (Option 1A + 2A + 3C + 4A + physical busy detection)
-- ============================================================================

drop function if exists public.public_schedule(uuid, timestamptz, timestamptz);
drop function if exists public.public_schedule(uuid, timestamptz, timestamptz, uuid);

create function public.public_schedule(
  p_project_id uuid,
  p_from timestamptz default date_trunc('day', now()),
  p_to timestamptz default date_trunc('day', now()) + interval '14 days',
  p_course_id uuid default null
)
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
  letter text,
  session_contact text,
  session_title text,
  booking_mode text,
  max_team_size int,
  is_other_course boolean,
  physically_busy boolean,
  quota_remaining int,
  quota_cap int,
  quota_release_at timestamptz,
  is_shared_session boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with course_cnt as (
    select count(*)::int as n
    from public.courses c
    where c.project_id = p_project_id and c.status <> 'archived'
  )
  select
    se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
    t.starts_at, t.ends_at,
    eff.seats_per_turn,
    coalesce(agg.taken, 0)::int,
    coalesce(agg.closed, false),
    t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title,
    eff.booking_mode,
    eff.max_team_size,
    (p_course_id is not null and agg.booked_course_id is not null and agg.booked_course_id <> p_course_id) as is_other_course,
    public._kit_is_physically_busy_other_turn(t.kit_id, t.id, t.starts_at, t.ends_at, null) as physically_busy,
    q.remaining as quota_remaining,
    q.effective_cap as quota_cap,
    q.release_at as quota_release_at,
    ((select n from course_cnt) >= 2 and (se.course_ids is null or cardinality(se.course_ids) > 1)) as is_shared_session
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select
      sum(b.seats) as taken,
      bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed,
      (array_agg(b.course_id) filter (where b.course_id is not null))[1] as booked_course_id
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  cross join lateral public._effective_group_config(g.id, coalesce(agg.booked_course_id, p_course_id)) eff
  cross join lateral public._quota_info(se.id, g.id, p_course_id, t.starts_at, t.ends_at, null) q
  where t.project_id = p_project_id
    and public.can_read_course_schedule(p_project_id, p_course_id)
    and not se.cancelled
    and (p_course_id is null or se.course_ids is null or p_course_id = any(se.course_ids))
    and (
      p_course_id is null
      or g.course_ids is null
      or p_course_id = any(g.course_ids)
      -- Keep already-booked other-course benches on shared hardware visible only when this group is in scope
    )
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;
revoke all on function public.public_schedule(uuid, timestamptz, timestamptz, uuid) from public;
grant execute on function public.public_schedule(uuid, timestamptz, timestamptz, uuid) to anon, authenticated, service_role;

-- ============================================================================
-- 8. Core booking, moving, team & seat-claiming RPCs (backwards-compatible!)
-- ============================================================================

drop function if exists public.book_turn(uuid, uuid, text, int, boolean);
create or replace function public.book_turn(
  p_turn_id uuid,
  p_lab_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_course_id uuid default null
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
  v_eff record;
  v_quota record;
  v_cap int;
  v_load record;
  v_existing_course uuid;
  v_seats int := p_seats;
  v_limit int;
  v_hw_limit int;
  v_window int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid := null;
  v_team_enforced boolean := false;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if p_kind not in ('team', 'solo') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

  select t.id, t.session_id, t.project_id, t.kit_id, t.starts_at, t.ends_at,
         k.available, k.lab_group_id, g.course_ids as group_course_ids,
         se.cancelled, se.course_ids as session_course_ids
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;

  -- Canonical lock order (deadlock-free): session -> hardware group -> user -> turn row.
  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended('grp:' || v_turn.lab_group_id::text, 5));
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  perform 1 from public.turns where id = p_turn_id for update;

  -- Validate course belongs to this project and is allowed on both session and hardware group.
  if p_course_id is not null then
    if not exists (select 1 from public.courses c where c.id = p_course_id and c.project_id = v_turn.project_id) then
      raise exception 'turn_not_found' using errcode = 'P0001';
    end if;
    if v_turn.session_course_ids is not null and not (p_course_id = any(v_turn.session_course_ids)) then
      raise exception 'course_not_allowed_in_session' using errcode = 'P0001';
    end if;
    if v_turn.group_course_ids is not null and not (p_course_id = any(v_turn.group_course_ids)) then
      raise exception 'course_not_allowed_on_hardware' using errcode = 'P0001';
    end if;
  end if;

  perform public._require_bookable_course(v_turn.project_id, p_course_id);
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  -- Option 2A: keep each booked bench/robot single-course!
  select b.course_id into v_existing_course
  from public.bookings b
  where b.turn_id = p_turn_id and b.status = 'active' and b.course_id is not null
  limit 1;
  if found and v_existing_course is distinct from p_course_id then
    raise exception 'group_other_course' using errcode = 'P0001';
  end if;
  if p_course_id is not null and exists (
    select 1 from public.bookings b where b.turn_id = p_turn_id and b.status = 'active' and b.course_id is null
  ) then
    raise exception 'group_other_course' using errcode = 'P0001';
  end if;

  -- Physical kit mutual exclusion across ALL overlapping sessions in this lab!
  if public._kit_is_physically_busy_other_turn(v_turn.kit_id, p_turn_id, v_turn.starts_at, v_turn.ends_at, null) then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  -- Effective hardware config (Option 1A per-course override -> lab_groups default).
  select * into v_eff from public._effective_group_config(v_turn.lab_group_id, p_course_id);
  v_cap := v_eff.seats_per_turn;

  -- Effective course/project booking rules.
  if p_course_id is not null then
    select coalesce(c.max_upcoming_bookings, p.max_upcoming_bookings),
           coalesce(c.max_bookings_per_hardware, p.max_bookings_per_hardware),
           coalesce(c.booking_window_days, p.booking_window_days),
           coalesce(c.teams_mode, p.teams_mode),
           coalesce(c.teams_lock_on_book, p.teams_lock_on_book)
      into v_limit, v_hw_limit, v_window, v_teams_mode, v_lock_on_book
    from public.courses c
    join public.projects p on p.id = c.project_id
    where c.id = p_course_id;
  else
    select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.booking_window_days,
           p.teams_mode, p.teams_lock_on_book
      into v_limit, v_hw_limit, v_window, v_teams_mode, v_lock_on_book
    from public.projects p where p.id = v_turn.project_id;
  end if;

  if v_window is not null and v_turn.starts_at > now() + make_interval(days => v_window) then
    raise exception 'booking_too_early' using errcode = 'P0001';
  end if;

  if p_lab_id is not null and not exists (
    select 1 from public.labs l where l.id = p_lab_id and l.active and l.lab_group_id = v_turn.lab_group_id
  ) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  if p_kind = 'solo' or v_eff.booking_mode in ('solo', 'team_unit') then
    v_seats := 1;
  end if;
  if v_seats is null or v_seats < 1 or v_seats > v_cap then
    raise exception 'invalid_seats' using errcode = 'P0001';
  end if;

  -- Check per-session / per-course hardware quota (only when starting a brand-new unit, not joining an already-open seat bench).
  select * into v_load from public._turn_load(p_turn_id);
  if v_load.taken = 0 then
    select * into v_quota from public._quota_info(v_turn.session_id, v_turn.lab_group_id, p_course_id, v_turn.starts_at, v_turn.ends_at, null);
    if v_quota.remaining is not null and v_quota.remaining <= 0 then
      raise exception 'hardware_quota_full' using errcode = 'P0001';
    end if;
  end if;

  -- Resolve fixed team scoped to (project_id, course_id).
  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_turn.project_id
      and m.course_id is not distinct from p_course_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;

    if v_team_id is not null then
      update public.project_team_members
      set user_id = v_uid
      where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' and v_eff.booking_mode = 'team_unit' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

  v_team_enforced := v_team_id is not null and v_eff.booking_mode = 'team_unit';

  -- Per-course (or per-project) upcoming booking cap.
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and b.project_id = v_turn.project_id
      and b.course_id is not distinct from p_course_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (
          v_team_enforced and (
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
    if v_team_enforced then raise exception 'team_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Per-hardware upcoming booking cap (scoped to this course).
  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and b.project_id = v_turn.project_id
      and b.course_id is not distinct from p_course_id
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
          v_team_enforced and (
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
    if v_team_enforced then raise exception 'team_hardware_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- Prevent overlapping bookings for caller globally across all courses & labs!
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
        or (v_team_enforced and b.team_id = v_team_id)
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  if v_load.closed then raise exception 'turn_closed' using errcode = 'P0001'; end if;
  if v_load.taken + v_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, project_id, course_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (p_turn_id, v_turn.project_id, p_course_id, p_lab_id, v_uid, p_kind, v_seats, true, v_team_id)
  returning id into v_id;

  if v_team_enforced then
    if v_lock_on_book then
      update public.project_teams set locked = true where id = v_team_id and not locked;
    end if;
    insert into public.booking_members (booking_id, project_id, course_id, email, user_id)
    select v_id, v_turn.project_id, p_course_id, tm.email, coalesce(tm.user_id, tu.id)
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
    and w.course_id is not distinct from p_course_id
    and (
      w.session_id is null
      or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at))
    );

  return v_id;
end;
$$;
revoke all on function public.book_turn(uuid, uuid, text, int, boolean, uuid) from public;
grant execute on function public.book_turn(uuid, uuid, text, int, boolean, uuid) to authenticated, service_role;

drop function if exists public.book_group(uuid, timestamptz, text, uuid, text, int, boolean);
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

  -- Existing group at this time: allow joining same hardware & same course.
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
  select t.id into v_turn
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

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
end;
$_$;
revoke all on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) from public;
grant execute on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) to authenticated, service_role;

drop function if exists public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid);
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

  select t.id into v_turn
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

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_course_id);
end;
$_$;
revoke all on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) from public;
grant execute on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) to authenticated, service_role;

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
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_end timestamptz;
  v_new_id uuid;
  v_target record;
  v_new_turn record;
  v_move_seats int;
  v_move_kind text;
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

  select * into v_target from public._effective_group_config(p_group_id, v_b.course_id);

  v_move_seats := case
    when found and v_target.booking_mode in ('solo', 'team_unit') then 1
    when found then least(v_b.seats, v_target.seats_per_turn)
    else v_b.seats
  end;
  v_move_kind := case when v_move_seats > 1 then 'team' else 'solo' end;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  v_new_id := public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_move_kind, v_move_seats, true, v_b.course_id);

  if found and v_target.booking_mode = 'team_unit' then
    select t.starts_at, t.ends_at into v_new_turn
    from public.bookings nb
    join public.turns t on t.id = nb.turn_id
    where nb.id = v_new_id;

    insert into public.booking_members (booking_id, project_id, course_id, email, user_id)
    select v_new_id, bm.project_id, v_b.course_id, bm.email, bm.user_id
    from public.booking_members bm
    where bm.booking_id = p_booking_id
      and not exists (
        select 1
        from public.bookings ob
        join public.turns ot on ot.id = ob.turn_id
        where ob.status = 'active'
          and ob.id <> v_new_id
          and ot.starts_at < v_new_turn.ends_at
          and ot.ends_at > v_new_turn.starts_at
          and (
            (bm.user_id is not null and ob.user_id = bm.user_id)
            or exists (
              select 1 from public.booking_members obm
              where obm.booking_id = ob.id
                and (obm.email = bm.email or (bm.user_id is not null and obm.user_id = bm.user_id))
            )
          )
      )
    order by bm.added_at
    limit greatest(v_target.max_team_size - 1, 0)
    on conflict (booking_id, email) do nothing;
  end if;

  return v_new_id;
end;
$$;
revoke all on function public.move_booking(uuid, uuid, timestamptz, text, uuid) from public;
grant execute on function public.move_booking(uuid, uuid, timestamptz, text, uuid) to authenticated, service_role;

drop function if exists public.admin_reserve(uuid, uuid, int, boolean, text);
create or replace function public.admin_reserve(
  p_turn_id uuid,
  p_lab_id uuid,
  p_seats int,
  p_open boolean,
  p_note text,
  p_course_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_turn record;
  v_eff record;
  v_load record;
  v_existing_course uuid;
  v_id uuid;
begin
  select t.id, t.project_id, t.session_id, t.kit_id, t.starts_at, t.ends_at, k.lab_group_id, k.available, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;

  if not public.is_course_admin(v_turn.project_id, p_course_id) then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended('grp:' || v_turn.lab_group_id::text, 5));
  perform 1 from public.turns where id = p_turn_id for update;

  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;
  if p_lab_id is not null and not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;

  if public._kit_is_physically_busy_other_turn(v_turn.kit_id, p_turn_id, v_turn.starts_at, v_turn.ends_at, null) then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  select b.course_id into v_existing_course
  from public.bookings b
  where b.turn_id = p_turn_id and b.status = 'active' and b.course_id is not null
  limit 1;
  if found and v_existing_course is distinct from p_course_id then
    raise exception 'group_other_course' using errcode = 'P0001';
  end if;

  select * into v_eff from public._effective_group_config(v_turn.lab_group_id, p_course_id);
  select * into v_load from public._turn_load(p_turn_id);
  if p_seats < 1 or v_load.taken + p_seats > v_eff.seats_per_turn then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;
  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, p_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, project_id, course_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, v_turn.project_id, p_course_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.admin_reserve(uuid, uuid, int, boolean, text, uuid) from public;
grant execute on function public.admin_reserve(uuid, uuid, int, boolean, text, uuid) to authenticated, service_role;

create or replace function public.admin_move_booking(p_booking_id uuid, p_target_turn_id uuid)
returns table (old_letter text, new_letter text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src public.bookings%rowtype;
  v_old_turn record;
  v_new_turn record;
  v_eff record;
  v_load record;
  v_existing_course uuid;
  v_new_letter text;
begin
  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  if not public.is_course_admin(v_src.project_id, v_src.course_id) then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;
  if v_src.turn_id = p_target_turn_id then
    raise exception 'same_group' using errcode = 'P0001';
  end if;

  perform 1 from public.turns where id in (v_src.turn_id, p_target_turn_id) order by id for update;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.lab_group_id
    into v_old_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.id = v_src.turn_id;

  select t.id, t.session_id, t.kit_id, t.starts_at, t.ends_at, t.letter, k.available, k.lab_group_id, se.cancelled
    into v_new_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_target_turn_id and t.project_id = v_src.project_id;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_new_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_new_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_new_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;
  if v_new_turn.session_id <> v_old_turn.session_id or v_new_turn.starts_at <> v_old_turn.starts_at then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;
  if v_new_turn.lab_group_id <> v_old_turn.lab_group_id then
    raise exception 'group_other_hardware' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_new_turn.session_id::text, 1));
  perform pg_advisory_xact_lock(hashtextextended('grp:' || v_new_turn.lab_group_id::text, 5));

  if public._kit_is_physically_busy_other_turn(v_new_turn.kit_id, p_target_turn_id, v_new_turn.starts_at, v_new_turn.ends_at, p_booking_id) then
    raise exception 'hardware_unavailable' using errcode = 'P0001';
  end if;

  select b.course_id into v_existing_course
  from public.bookings b
  where b.turn_id = p_target_turn_id and b.status = 'active' and b.course_id is not null
  limit 1;
  if found and v_existing_course is distinct from v_src.course_id then
    raise exception 'group_other_course' using errcode = 'P0001';
  end if;

  select * into v_eff from public._effective_group_config(v_new_turn.lab_group_id, v_src.course_id);
  select * into v_load from public._turn_load(p_target_turn_id);
  if v_load.taken + v_src.seats > v_eff.seats_per_turn then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;

  perform public._assign_letter(p_target_turn_id);
  update public.bookings set turn_id = p_target_turn_id where id = p_booking_id;

  if not exists (select 1 from public.bookings where turn_id = v_old_turn.id and status = 'active') then
    update public.turns set letter = null where id = v_old_turn.id;
  end if;

  select t.letter into v_new_letter from public.turns t where t.id = p_target_turn_id;
  return query select v_old_turn.letter, v_new_letter;
end;
$$;
revoke all on function public.admin_move_booking(uuid, uuid) from public;
grant execute on function public.admin_move_booking(uuid, uuid) to authenticated, service_role;

create or replace function public.cancel_booking(p_booking_id uuid)
returns table (lab_id uuid, session_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active'
     or (v_b.user_id is distinct from v_uid and not public.is_course_admin(v_b.project_id, v_b.course_id)) then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  update public.bookings
  set status = 'cancelled',
      cancelled_at = now(),
      cancel_reason = case when v_b.user_id is not distinct from v_uid then 'user' else 'admin' end
  where id = p_booking_id;

  return query
    select v_b.lab_id, t.session_id, t.starts_at from public.turns t where t.id = v_b.turn_id;
end;
$$;
revoke all on function public.cancel_booking(uuid) from public;
grant execute on function public.cancel_booking(uuid) to authenticated, service_role;

create or replace function public.add_booking_member(p_booking_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_turn record;
  v_eff record;
  v_is_admin boolean;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_owner_email text;
  v_err text;
  v_count int;
  v_member_uid uuid;
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' then raise exception 'booking_not_found' using errcode = 'P0001'; end if;

  v_is_admin := public.is_course_admin(v_b.project_id, v_b.course_id);
  if v_b.user_id is distinct from v_uid and not v_is_admin then raise exception 'booking_not_found' using errcode = 'P0001'; end if;

  select t.id, t.starts_at, t.ends_at, k.lab_group_id, se.cancelled, k.available
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = v_b.turn_id;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select * into v_eff from public._effective_group_config(v_turn.lab_group_id, v_b.course_id);
  if v_eff.booking_mode <> 'team_unit' then raise exception 'not_team_unit' using errcode = 'P0001'; end if;

  if v_email = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email' using errcode = 'P0001'; end if;
  if position('+' in split_part(v_email, '@', 1)) > 0 then raise exception 'email_alias_not_allowed' using errcode = 'P0001'; end if;

  if v_b.user_id is not null then
    select lower(u.email) into v_owner_email from auth.users u where u.id = v_b.user_id;
    if v_owner_email = v_email then raise exception 'cannot_add_self' using errcode = 'P0001'; end if;
  end if;

  if not v_is_admin then
    v_err := public._email_allowed_in_course(v_b.project_id, v_b.course_id, v_email);
    if v_err is not null then raise exception '%', v_err using errcode = 'P0001'; end if;
  end if;

  if exists (select 1 from public.booking_members bm where bm.booking_id = p_booking_id and bm.email = v_email) then
    raise exception 'already_in_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_count from public.booking_members bm where bm.booking_id = p_booking_id;
  if v_count >= greatest(v_eff.max_team_size - 1, 1) then raise exception 'team_full' using errcode = 'P0001'; end if;

  select u.id into v_member_uid from auth.users u where lower(u.email) = v_email limit 1;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.id <> p_booking_id
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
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

  insert into public.booking_members (booking_id, project_id, course_id, email, user_id)
  values (p_booking_id, v_b.project_id, v_b.course_id, v_email, v_member_uid)
  returning id into v_id;

  return v_id;
end;
$_$;
revoke all on function public.add_booking_member(uuid, text) from public;
grant execute on function public.add_booking_member(uuid, text) to authenticated, service_role;

create or replace function public.join_booking_team(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_b public.bookings%rowtype;
  v_turn record;
  v_eff record;
  v_limit int;
  v_hw_limit int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid;
  v_count int;
  v_id uuid;
begin
  if v_uid is null or v_email = '' then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' then raise exception 'booking_not_found' using errcode = 'P0001'; end if;
  if v_b.user_id is not distinct from v_uid then raise exception 'cannot_claim_own' using errcode = 'P0001'; end if;

  perform public._require_bookable_course(v_b.project_id, v_b.course_id);

  select t.id, t.session_id, t.starts_at, t.ends_at, k.available, k.lab_group_id, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = v_b.turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select * into v_eff from public._effective_group_config(v_turn.lab_group_id, v_b.course_id);
  if v_eff.booking_mode <> 'team_unit' then raise exception 'not_team_unit' using errcode = 'P0001'; end if;

  if exists (
    select 1 from public.booking_members bm
    where bm.booking_id = p_booking_id and (bm.user_id = v_uid or bm.email = v_email)
  ) then
    raise exception 'already_in_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_count from public.booking_members bm where bm.booking_id = p_booking_id;
  if v_count >= greatest(v_eff.max_team_size - 1, 1) then raise exception 'team_full' using errcode = 'P0001'; end if;

  if v_b.course_id is not null then
    select coalesce(c.max_upcoming_bookings, p.max_upcoming_bookings),
           coalesce(c.max_bookings_per_hardware, p.max_bookings_per_hardware),
           coalesce(c.teams_mode, p.teams_mode),
           coalesce(c.teams_lock_on_book, p.teams_lock_on_book)
      into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
    from public.courses c join public.projects p on p.id = c.project_id where c.id = v_b.course_id;
  else
    select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
      into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
    from public.projects p where p.id = v_b.project_id;
  end if;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_b.project_id
      and m.course_id is not distinct from v_b.course_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;
    if v_team_id is not null then
      update public.project_team_members set user_id = v_uid where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.project_id = v_b.project_id
      and b.course_id is not distinct from v_b.course_id
      and b.id <> p_booking_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email))
        or (v_team_id is not null and b.team_id = v_team_id)
      )
  ) >= v_limit then
    if v_team_id is not null then raise exception 'team_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id join public.kits k on k.id = t.kit_id
    where b.status = 'active' and b.project_id = v_b.project_id
      and b.course_id is not distinct from v_b.course_id
      and b.id <> p_booking_id and k.lab_group_id = v_turn.lab_group_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email))
        or (v_team_id is not null and b.team_id = v_team_id)
      )
  ) >= v_hw_limit then
    if v_team_id is not null then raise exception 'team_hardware_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.id <> p_booking_id
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or bm.email = v_email))
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  insert into public.booking_members (booking_id, project_id, course_id, email, user_id)
  values (p_booking_id, v_b.project_id, v_b.course_id, v_email, v_uid)
  returning id into v_id;

  if v_team_id is not null and v_lock_on_book then
    update public.project_teams set locked = true where id = v_team_id and not locked;
  end if;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_group_id = v_turn.lab_group_id and w.course_id is not distinct from v_b.course_id
    and (w.session_id is null or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at)));

  return v_id;
end;
$$;
revoke all on function public.join_booking_team(uuid) from public;
grant execute on function public.join_booking_team(uuid) to authenticated, service_role;

create or replace function public.claim_seat(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_src public.bookings%rowtype;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid;
  v_new_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then raise exception 'booking_not_found' using errcode = 'P0001'; end if;
  if v_src.user_id is not distinct from v_uid then raise exception 'cannot_claim_own' using errcode = 'P0001'; end if;
  if v_src.seats < 2 then raise exception 'no_claimable_seat' using errcode = 'P0001'; end if;

  perform public._require_bookable_course(v_src.project_id, v_src.course_id);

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

  if v_src.course_id is not null then
    select coalesce(c.max_upcoming_bookings, p.max_upcoming_bookings),
           coalesce(c.max_bookings_per_hardware, p.max_bookings_per_hardware),
           coalesce(c.teams_mode, p.teams_mode),
           coalesce(c.teams_lock_on_book, p.teams_lock_on_book)
      into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
    from public.courses c join public.projects p on p.id = c.project_id where c.id = v_src.course_id;
  else
    select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
      into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
    from public.projects p where p.id = v_src.project_id;
  end if;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_src.project_id
      and m.course_id is not distinct from v_src.course_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;
    if v_team_id is not null then
      update public.project_team_members set user_id = v_uid where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and b.project_id = v_src.project_id
      and b.course_id is not distinct from v_src.course_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email)))
        or (v_team_id is not null and b.id <> v_src.id and b.team_id = v_team_id)
      )
  ) >= v_limit then
    if v_team_id is not null then raise exception 'team_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id join public.kits k on k.id = t.kit_id
    where b.status = 'active' and b.project_id = v_src.project_id
      and b.course_id is not distinct from v_src.course_id
      and k.lab_group_id = v_turn.lab_group_id and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email)))
        or (v_team_id is not null and b.id <> v_src.id and b.team_id = v_team_id)
      )
  ) >= v_hw_limit then
    if v_team_id is not null then raise exception 'team_hardware_booking_limit' using errcode = 'P0001'; end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active' and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
      and (
        b.user_id = v_uid
        or exists (select 1 from public.booking_members bm where bm.booking_id = b.id and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email)))
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  update public.bookings
  set seats = v_src.seats - 1,
      kind = case when v_src.kind = 'reserved' then 'reserved' when v_src.seats - 1 > 1 then 'team' else 'solo' end
  where id = v_src.id;

  insert into public.bookings (turn_id, project_id, course_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (v_src.turn_id, v_src.project_id, v_src.course_id, v_src.lab_id, v_uid, 'solo', 1, true, v_team_id)
  returning id into v_new_id;

  if v_team_id is not null and v_lock_on_book then
    update public.project_teams set locked = true where id = v_team_id and not locked;
  end if;

  delete from public.waitlist w
  where w.user_id = v_uid and w.lab_group_id = v_turn.lab_group_id and w.course_id is not distinct from v_src.course_id
    and (w.session_id is null or (w.session_id = v_turn.session_id and (w.slot_starts_at is null or w.slot_starts_at = v_turn.starts_at)));

  return v_new_id;
end;
$$;
revoke all on function public.claim_seat(uuid) from public;
grant execute on function public.claim_seat(uuid) to authenticated, service_role;

-- Update project team RPCs with optional p_course_id default null so teams isolate cleanly per course!
drop function if exists public.create_my_team(uuid, text, boolean);
create or replace function public.create_my_team(
  p_project_id uuid,
  p_name text default null,
  p_open_to_join boolean default false,
  p_course_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_mode text;
  v_name text;
  v_max_num int;
  v_team_id uuid;
begin
  if v_uid is null or v_email = '' then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform public._require_bookable_course(p_project_id, p_course_id);

  if p_course_id is not null then
    select coalesce(c.teams_mode, p.teams_mode) into v_mode
    from public.courses c join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.teams_mode into v_mode from public.projects p where p.id = p_project_id;
  end if;
  if v_mode is null or v_mode = 'off' then raise exception 'teams_disabled' using errcode = 'P0001'; end if;

  perform pg_advisory_xact_lock(hashtextextended('team_create:' || p_project_id::text || ':' || coalesce(p_course_id::text, ''), 0));

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id
      and m.course_id is not distinct from p_course_id
      and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    select coalesce(max((regexp_match(t.name, '^Team ([0-9]+)$'))[1]::int), 0)
      into v_max_num
    from public.project_teams t
    where t.project_id = p_project_id and t.course_id is not distinct from p_course_id;
    v_name := 'Team ' || (v_max_num + 1)::text;
  else
    v_name := left(v_name, 60);
  end if;

  insert into public.project_teams (project_id, course_id, name, join_code, locked, open_to_join, created_by)
  values (p_project_id, p_course_id, v_name, public._generate_team_code(p_project_id), false, coalesce(p_open_to_join, false), v_uid)
  returning id into v_team_id;

  insert into public.project_team_members (project_id, course_id, team_id, email, user_id)
  values (p_project_id, p_course_id, v_team_id, v_email, v_uid);

  return v_team_id;
end;
$_$;
revoke all on function public.create_my_team(uuid, text, boolean, uuid) from public;
grant execute on function public.create_my_team(uuid, text, boolean, uuid) to authenticated, service_role;

drop function if exists public.join_project_team(uuid, text);
create or replace function public.join_project_team(
  p_project_id uuid,
  p_code text,
  p_course_id uuid default null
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
  if v_uid is null or v_email = '' then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform public._require_bookable_course(p_project_id, p_course_id);

  if p_course_id is not null then
    select coalesce(c.teams_mode, p.teams_mode), coalesce(c.teams_max_size, p.teams_max_size)
      into v_mode, v_max_size
    from public.courses c join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.teams_mode, p.teams_max_size into v_mode, v_max_size from public.projects p where p.id = p_project_id;
  end if;
  if v_mode is null or v_mode = 'off' then raise exception 'teams_disabled' using errcode = 'P0001'; end if;

  select t.* into v_team
  from public.project_teams t
  where t.project_id = p_project_id
    and t.course_id is not distinct from p_course_id
    and upper(t.join_code) = upper(trim(coalesce(p_code, '')))
  for update;
  if not found then raise exception 'team_code_not_found' using errcode = 'P0001'; end if;
  if v_team.locked then raise exception 'team_locked' using errcode = 'P0001'; end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and m.course_id is not distinct from p_course_id
      and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_cnt from public.project_team_members m where m.team_id = v_team.id;
  if v_cnt >= v_max_size then raise exception 'team_full' using errcode = 'P0001'; end if;

  insert into public.project_team_members (project_id, course_id, team_id, email, user_id)
  values (p_project_id, p_course_id, v_team.id, v_email, v_uid);

  return v_team.id;
end;
$$;
revoke all on function public.join_project_team(uuid, text, uuid) from public;
grant execute on function public.join_project_team(uuid, text, uuid) to authenticated, service_role;

drop function if exists public.join_open_project_team(uuid, uuid);
create or replace function public.join_open_project_team(
  p_project_id uuid,
  p_team_id uuid,
  p_course_id uuid default null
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
  v_team public.project_teams%rowtype;
  v_cnt int;
begin
  if v_uid is null or v_email = '' then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform public._require_bookable_course(p_project_id, p_course_id);

  if p_course_id is not null then
    select coalesce(c.teams_mode, p.teams_mode), coalesce(c.teams_max_size, p.teams_max_size)
      into v_mode, v_max_size
    from public.courses c join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.teams_mode, p.teams_max_size into v_mode, v_max_size from public.projects p where p.id = p_project_id;
  end if;
  if v_mode is null or v_mode = 'off' then raise exception 'teams_disabled' using errcode = 'P0001'; end if;

  select * into v_team
  from public.project_teams t
  where t.id = p_team_id and t.project_id = p_project_id and t.course_id is not distinct from p_course_id
  for update;
  if not found or not v_team.open_to_join then raise exception 'team_not_open' using errcode = 'P0001'; end if;
  if v_team.locked then raise exception 'team_locked' using errcode = 'P0001'; end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and m.course_id is not distinct from p_course_id
      and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_cnt from public.project_team_members m where m.team_id = v_team.id;
  if v_cnt >= v_max_size then raise exception 'team_full' using errcode = 'P0001'; end if;

  insert into public.project_team_members (project_id, course_id, team_id, email, user_id)
  values (p_project_id, p_course_id, v_team.id, v_email, v_uid);

  return v_team.id;
end;
$$;
revoke all on function public.join_open_project_team(uuid, uuid, uuid) from public;
grant execute on function public.join_open_project_team(uuid, uuid, uuid) to authenticated, service_role;

create or replace function public.add_project_team_member(p_team_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_target_email text := lower(btrim(coalesce(p_email, '')));
  v_team public.project_teams%rowtype;
  v_is_admin boolean;
  v_max_size int;
  v_mode text;
  v_err text;
  v_cnt int;
  v_target_uid uuid;
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then raise exception 'team_not_found' using errcode = 'P0001'; end if;

  v_is_admin := public.is_course_admin(v_team.project_id, v_team.course_id);
  if v_team.course_id is not null then
    select coalesce(c.teams_mode, p.teams_mode), coalesce(c.teams_max_size, p.teams_max_size)
      into v_mode, v_max_size
    from public.courses c join public.projects p on p.id = c.project_id where c.id = v_team.course_id;
  else
    select p.teams_mode, p.teams_max_size into v_mode, v_max_size from public.projects p where p.id = v_team.project_id;
  end if;

  if v_is_admin then
    if v_target_email = '' or v_target_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email' using errcode = 'P0001'; end if;
    if position('+' in split_part(v_target_email, '@', 1)) > 0 then raise exception 'email_alias_not_allowed' using errcode = 'P0001'; end if;
  else
    if v_mode = 'off' then raise exception 'teams_disabled' using errcode = 'P0001'; end if;
    if not exists (
      select 1 from public.project_team_members m
      where m.team_id = p_team_id and (m.user_id = v_uid or m.email = v_caller_email)
    ) then
      raise exception 'team_not_found' using errcode = 'P0001';
    end if;
    if v_team.locked then raise exception 'team_locked' using errcode = 'P0001'; end if;
    v_err := public._email_allowed_in_course(v_team.project_id, v_team.course_id, v_target_email);
    if v_err is not null then raise exception '%', v_err using errcode = 'P0001'; end if;
    select count(*)::int into v_cnt from public.project_team_members m where m.team_id = p_team_id;
    if v_cnt >= v_max_size then raise exception 'team_full' using errcode = 'P0001'; end if;
  end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = v_team.project_id
      and m.course_id is not distinct from v_team.course_id
      and m.email = v_target_email
  ) then
    raise exception 'member_already_in_team' using errcode = 'P0001';
  end if;

  select u.id into v_target_uid from auth.users u where lower(u.email) = v_target_email limit 1;

  insert into public.project_team_members (project_id, course_id, team_id, email, user_id)
  values (v_team.project_id, v_team.course_id, p_team_id, v_target_email, v_target_uid)
  returning id into v_id;

  return v_id;
end;
$_$;
revoke all on function public.add_project_team_member(uuid, text) from public;
grant execute on function public.add_project_team_member(uuid, text) to authenticated, service_role;

drop function if exists public.public_project_teams(uuid);
create or replace function public.public_project_teams(p_project_id uuid, p_course_id uuid default null)
returns table (team_id uuid, team_name text, member_count int, max_size int, open_to_join boolean, locked boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_max_size int;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = 'P0001'; end if;
  perform public._require_bookable_course(p_project_id, p_course_id);

  if p_course_id is not null then
    select coalesce(c.teams_mode, p.teams_mode), coalesce(c.teams_max_size, p.teams_max_size)
      into v_mode, v_max_size
    from public.courses c join public.projects p on p.id = c.project_id
    where c.id = p_course_id and c.project_id = p_project_id;
  else
    select p.teams_mode, p.teams_max_size into v_mode, v_max_size from public.projects p where p.id = p_project_id;
  end if;
  if v_mode is null or v_mode = 'off' then return; end if;

  return query
  select t.id, t.name, count(m.id)::int, v_max_size, t.open_to_join, t.locked
  from public.project_teams t
  left join public.project_team_members m on m.team_id = t.id
  where t.project_id = p_project_id and t.course_id is not distinct from p_course_id
  group by t.id, t.name, t.open_to_join, t.locked, t.created_at
  order by t.created_at, t.name;
end;
$$;
revoke all on function public.public_project_teams(uuid, uuid) from public;
grant execute on function public.public_project_teams(uuid, uuid) to authenticated, service_role;

-- ============================================================================
-- 9. Home dashboard & GDPR retention purge (per-course + per-project)
-- ============================================================================

create or replace function public.my_home_dashboard(p_user_id uuid, p_email text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'staff_project_ids', coalesce((
      select jsonb_agg(distinct project_id)
      from public.project_staff
      where email = lower(p_email)
    ), '[]'::jsonb),
    'staff_course_ids', coalesce((
      select jsonb_agg(distinct course_id) filter (where course_id is not null)
      from public.project_staff
      where email = lower(p_email)
    ), '[]'::jsonb),
    'member_project_ids', coalesce((
      select jsonb_agg(distinct project_id)
      from public.project_members
      where user_id = p_user_id
    ), '[]'::jsonb),
    'member_course_ids', coalesce((
      select jsonb_agg(distinct course_id) filter (where course_id is not null)
      from public.project_members
      where user_id = p_user_id
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'project_id', b.project_id,
          'course_id', b.course_id,
          'seats', b.seats,
          'turn_id', b.turn_id,
          'starts_at', t.starts_at,
          'ends_at', t.ends_at,
          'letter', t.letter,
          'hardware_name', lg.name,
          'project_slug', coalesce(c.slug, p.project_slug),
          'course_code', coalesce(nullif(c.code, ''), p.course_code),
          'course_name', coalesce(c.name, p.course_name),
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
      left join public.courses c on c.id = b.course_id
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
revoke all on function public.my_home_dashboard(uuid, text) from public;
grant execute on function public.my_home_dashboard(uuid, text) to service_role;

create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project record;
  v_course record;
  v_cutoff timestamptz;
  v_projects int := 0;
  v_courses int := 0;
  v_rolling_bookings int := 0;
  v_deleted_projects int := 0;
  v_abandoned_drafts int := 0;
  v_users int;
  v_rows int;
begin
  -- Step 1a: semester-mode projects past delete_after (only when not a live multi-course lab with unpurged active courses).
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
    update public.courses set purged_at = now(), status = 'archived' where project_id = v_project.id and purged_at is null;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
  end loop;

  -- Step 1b: per-course semester retention (purges finished course PII while keeping physical lab inventory & other active courses intact!).
  for v_course in
    select c.id, c.project_id
    from public.courses c
    join public.projects p on p.id = c.project_id
    where c.purged_at is null
      and coalesce(c.retention_mode, p.retention_mode) = 'semester'
      and c.delete_after is not null
      and (p_project_id is null or c.project_id = p_project_id)
      and (p_force or current_date > c.delete_after)
  loop
    delete from public.booking_members bm
    where bm.booking_id in (select b.id from public.bookings b where b.course_id = v_course.id);
    delete from public.bookings b where b.course_id = v_course.id;
    delete from public.project_team_members tm where tm.course_id = v_course.id;
    delete from public.project_teams pt where pt.course_id = v_course.id;
    delete from public.waitlist w where w.course_id = v_course.id;
    delete from public.walkin_done w where w.course_id = v_course.id;
    delete from public.project_members m where m.course_id = v_course.id;
    delete from public.project_allowlist a where a.course_id = v_course.id;
    update public.courses set purged_at = now(), status = 'archived' where id = v_course.id;
    v_courses := v_courses + 1;
  end loop;

  -- Step 1c: rolling-mode active projects -> purge only old past records.
  for v_project in
    select p.id, p.rolling_retention_days from public.projects p
    where p.retention_mode = 'rolling'
      and p.status <> 'archived'
      and (p_project_id is null or p.id = p_project_id)
  loop
    v_cutoff := now() - make_interval(days => v_project.rolling_retention_days);

    delete from public.bookings b
    where b.project_id = v_project.id
      and exists (select 1 from public.turns t where t.id = b.turn_id and t.ends_at < v_cutoff);
    get diagnostics v_rows = row_count;
    v_rolling_bookings := v_rolling_bookings + v_rows;

    delete from public.waitlist w
    where w.project_id = v_project.id
      and (
        (w.session_id is not null and exists (select 1 from public.sessions s where s.id = w.session_id and s.ends_at < v_cutoff))
        or (w.session_id is null and w.created_at < v_cutoff)
      );

    delete from public.walkin_done w where w.project_id = v_project.id and w.created_at < v_cutoff;

    delete from public.kit_loans l
    where l.project_id = v_project.id
      and l.status in ('returned', 'declined', 'requested')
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

  -- Step 2b: reclaim untouched empty drafts older than 30 days.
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

  -- Step 4: keep email_usage tidy.
  delete from public.email_usage where day < current_date - 90;

  if v_projects = 0 and v_courses = 0 and v_rolling_bookings = 0 and v_deleted_projects = 0 and v_abandoned_drafts = 0 and v_users = 0 then
    return 'not_due';
  end if;
  if v_courses > 0 then
    return format(
      'purged %s project(s), %s course(s); %s rolling booking(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
      v_projects, v_courses, v_rolling_bookings, v_deleted_projects, v_abandoned_drafts, v_users
    );
  end if;
  return format(
    'purged %s project(s); %s rolling booking(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
    v_projects, v_rolling_bookings, v_deleted_projects, v_abandoned_drafts, v_users
  );
end;
$$;
revoke all on function public.purge_personal_data(boolean, uuid) from public;
grant execute on function public.purge_personal_data(boolean, uuid) to service_role;

-- Dedicated single-course purge RPC (Lab Admin action from Admin -> Courses).
create or replace function public.purge_course_data(p_course_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course public.courses%rowtype;
  v_bookings int := 0;
begin
  select * into v_course from public.courses where id = p_course_id for update;
  if not found then raise exception 'course_not_found' using errcode = 'P0001'; end if;
  if not public.is_project_lab_admin(v_course.project_id) then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  delete from public.booking_members bm
  where bm.booking_id in (select b.id from public.bookings b where b.course_id = v_course.id);
  delete from public.bookings b where b.course_id = v_course.id;
  get diagnostics v_bookings = row_count;
  delete from public.project_team_members tm where tm.course_id = v_course.id;
  delete from public.project_teams pt where pt.course_id = v_course.id;
  delete from public.waitlist w where w.course_id = v_course.id;
  delete from public.walkin_done w where w.course_id = v_course.id;
  delete from public.project_members m where m.course_id = v_course.id;
  delete from public.project_allowlist a where a.course_id = v_course.id;
  update public.courses set purged_at = now(), status = 'archived' where id = v_course.id;

  return jsonb_build_object('course_id', v_course.id, 'deleted_bookings', v_bookings);
end;
$$;
revoke all on function public.purge_course_data(uuid) from public;
grant execute on function public.purge_course_data(uuid) to authenticated, service_role;

-- ============================================================================
-- 10. Convert single-course lab -> multi-course workspace + atomic Lab Merger
-- ============================================================================

create or replace function public.convert_project_to_multi_course(
  p_project_id uuid,
  p_workspace_slug text,
  p_course_name text default null,
  p_course_code text default null,
  p_course_slug text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_project public.projects%rowtype;
  v_old_slug text;
  v_old_prev text[];
  v_ws_slug text := lower(btrim(coalesce(p_workspace_slug, '')));
  v_course_slug text;
  v_course_id uuid;
begin
  if auth.uid() is null and (select auth.role()) <> 'service_role' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if (select auth.role()) <> 'service_role' and not public.is_project_lab_admin(p_project_id) then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  select * into v_project from public.projects where id = p_project_id for update;
  if not found then raise exception 'project_not_found' using errcode = 'P0001'; end if;
  if exists (select 1 from public.courses where project_id = p_project_id) then
    raise exception 'project_already_multi_course' using errcode = 'P0001';
  end if;

  v_old_slug := v_project.project_slug;
  v_old_prev := coalesce(v_project.previous_project_slugs, '{}'::text[]);
  v_course_slug := lower(btrim(coalesce(nullif(p_course_slug, ''), v_old_slug)));

  if v_ws_slug = '' or v_ws_slug = v_course_slug then
    raise exception 'invalid_workspace_slug' using errcode = 'P0001';
  end if;

  -- Step 1: Move project workspace onto p_workspace_slug FIRST (clearing previous_project_slugs so Course 1 inherits old redirects!).
  update public.projects
  set project_slug = v_ws_slug,
      previous_project_slugs = '{}'::text[]
  where id = p_project_id;

  -- Step 2: Create Course 1 preserving the original top-level URL & previous slugs (zero broken QR codes!).
  insert into public.courses (
    project_id, slug, previous_slugs, name, code, term_label, lecturer_name, coordinator_email,
    description, status, access_mode, allowed_domains, private_schedule,
    max_upcoming_bookings, max_bookings_per_hardware, booking_window_days,
    teams_mode, teams_max_size, teams_lock_on_book,
    expected_students, retention_mode, delete_after, sort, created_by
  )
  values (
    p_project_id,
    v_course_slug,
    case when v_course_slug = v_old_slug then v_old_prev else '{}'::text[] end,
    coalesce(nullif(btrim(p_course_name), ''), v_project.course_name),
    coalesce(nullif(btrim(p_course_code), ''), v_project.course_code),
    v_project.term_label,
    v_project.lecturer_name,
    v_project.coordinator_email,
    v_project.description,
    v_project.status,
    v_project.access_mode,
    v_project.allowed_domains,
    v_project.private_schedule,
    v_project.max_upcoming_bookings,
    v_project.max_bookings_per_hardware,
    v_project.booking_window_days,
    v_project.teams_mode,
    v_project.teams_max_size,
    v_project.teams_lock_on_book,
    v_project.expected_students,
    v_project.retention_mode,
    v_project.delete_after,
    0,
    nullif(v_email, '')
  )
  returning id into v_course_id;

  -- Step 3: Tag all existing course-level records with Course 1 (keep lab_groups.course_ids = NULL so hardware stays shared!).
  update public.bookings set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.booking_members set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.project_teams set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.project_team_members set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.project_allowlist set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.waitlist set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.walkin_done set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.project_members set course_id = v_course_id where project_id = p_project_id and course_id is null;
  update public.sessions set course_ids = array[v_course_id] where project_id = p_project_id and course_ids is null;
  update public.session_series set course_ids = array[v_course_id] where project_id = p_project_id and course_ids is null;

  return v_course_id;
end;
$$;
revoke all on function public.convert_project_to_multi_course(uuid, text, text, text, text) from public;
grant execute on function public.convert_project_to_multi_course(uuid, text, text, text, text) to authenticated, service_role;

-- Dry-run preview of merging source project into target project as a new course (Option 5: shared by CLI + UI wizard!).
create or replace function public.preview_merge_projects(
  p_target_project_id uuid,
  p_source_project_id uuid,
  p_group_map jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_target public.projects%rowtype;
  v_source public.projects%rowtype;
  v_target_has_courses boolean;
  v_source_has_courses boolean;
  v_sessions int;
  v_active_bookings int;
  v_invites int;
  v_teams int;
  v_warnings jsonb := '[]'::jsonb;
  v_map_key text;
  v_target_gid uuid;
  v_src_gid uuid;
  v_target_units int;
  v_target_name text;
  v_conflict record;
begin
  if p_target_project_id = p_source_project_id then
    raise exception 'same_project' using errcode = 'P0001';
  end if;
  if (select auth.role()) <> 'service_role' then
    if not public.is_project_lab_admin(p_target_project_id) or not public.is_project_lab_admin(p_source_project_id) then
      raise exception 'admin_only' using errcode = '42501';
    end if;
  end if;

  select * into v_target from public.projects where id = p_target_project_id;
  select * into v_source from public.projects where id = p_source_project_id;
  if v_target.id is null or v_source.id is null then
    raise exception 'project_not_found' using errcode = 'P0001';
  end if;

  v_target_has_courses := exists (select 1 from public.courses where project_id = p_target_project_id);
  v_source_has_courses := exists (select 1 from public.courses where project_id = p_source_project_id);
  if v_source_has_courses then
    raise exception 'source_already_multi_course' using errcode = 'P0001';
  end if;

  select count(*)::int into v_sessions from public.sessions where project_id = p_source_project_id;
  select count(*)::int into v_active_bookings
  from public.bookings b join public.turns t on t.id = b.turn_id
  where b.project_id = p_source_project_id and b.status = 'active' and t.ends_at > now();
  select count(*)::int into v_invites from public.project_allowlist where project_id = p_source_project_id;
  select count(*)::int into v_teams from public.project_teams where project_id = p_source_project_id;

  -- Check every mapped hardware group for existing overlapping active bookings that exceed target's physical unit count.
  for v_map_key in select jsonb_object_keys(coalesce(p_group_map, '{}'::jsonb)) loop
    v_src_gid := v_map_key::uuid;
    if nullif(btrim(coalesce(p_group_map ->> v_map_key, '')), '') is null then
      continue;
    end if;
    v_target_gid := (p_group_map ->> v_map_key)::uuid;

    select g.name, count(k.id) filter (where k.available)::int
      into v_target_name, v_target_units
    from public.lab_groups g
    left join public.kits k on k.lab_group_id = g.id
    where g.id = v_target_gid and g.project_id = p_target_project_id
    group by g.id, g.name;

    if v_target_name is null then
      continue;
    end if;

    for v_conflict in
      select
        st.starts_at,
        st.ends_at,
        count(distinct st.kit_id)::int as source_used,
        (
          select count(distinct tt.kit_id)::int
          from public.bookings tb
          join public.turns tt on tt.id = tb.turn_id
          join public.kits tk on tk.id = tt.kit_id
          where tb.project_id = p_target_project_id
            and tb.status = 'active'
            and tk.lab_group_id = v_target_gid
            and tt.starts_at < st.ends_at
            and tt.ends_at > st.starts_at
        ) as target_used
      from public.bookings sb
      join public.turns st on st.id = sb.turn_id
      join public.kits sk on sk.id = st.kit_id
      where sb.project_id = p_source_project_id
        and sb.status = 'active'
        and sk.lab_group_id = v_src_gid
        and st.ends_at > now()
      group by st.starts_at, st.ends_at
    loop
      if v_conflict.source_used + v_conflict.target_used > greatest(v_target_units, 0) then
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'hardware', v_target_name,
          'starts_at', v_conflict.starts_at,
          'ends_at', v_conflict.ends_at,
          'combined_units', v_conflict.source_used + v_conflict.target_used,
          'available_units', v_target_units
        ));
      end if;
    end loop;
  end loop;

  return jsonb_build_object(
    'target_needs_conversion', not v_target_has_courses,
    'target_slug', v_target.project_slug,
    'source_slug', v_source.project_slug,
    'source_name', v_source.course_name,
    'sessions_count', v_sessions,
    'active_upcoming_bookings', v_active_bookings,
    'invites_count', v_invites,
    'teams_count', v_teams,
    'overlap_warnings', v_warnings
  );
end;
$$;
revoke all on function public.preview_merge_projects(uuid, uuid, jsonb) from public;
grant execute on function public.preview_merge_projects(uuid, uuid, jsonb) to authenticated, service_role;

-- Atomic transactional merge of two existing labs into one multi-course lab (ZERO bookings cancelled, BOTH URLs preserved!).
create or replace function public.merge_projects_into_courses(
  p_target_project_id uuid,
  p_source_project_id uuid,
  p_workspace_slug text default null,
  p_first_course_name text default null,
  p_first_course_code text default null,
  p_group_map jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_target public.projects%rowtype;
  v_source public.projects%rowtype;
  v_first_course_id uuid;
  v_new_course_id uuid;
  v_source_slug text;
  v_source_prev text[];
  v_next_sort smallint;
  v_grp record;
  v_target_gid uuid;
  v_target_grp public.lab_groups%rowtype;
  v_src_kit record;
  v_tgt_kits uuid[];
  v_tgt_kit_id uuid;
  v_k_idx int;
  v_turn record;
  v_used_kits uuid[];
  v_chosen_kit uuid;
  v_sess record;
  v_new_included uuid[];
  v_moved_sessions int := 0;
  v_moved_bookings int := 0;
  v_mapped_groups int := 0;
  v_moved_groups int := 0;
  v_ws_slug text;
begin
  if p_target_project_id = p_source_project_id then
    raise exception 'same_project' using errcode = 'P0001';
  end if;
  if (select auth.role()) <> 'service_role' then
    if not public.is_project_lab_admin(p_target_project_id) or not public.is_project_lab_admin(p_source_project_id) then
      raise exception 'admin_only' using errcode = '42501';
    end if;
  end if;

  -- Lock both projects in canonical ID order to prevent deadlocks.
  perform 1 from public.projects where id in (p_target_project_id, p_source_project_id) order by id for update;

  select * into v_target from public.projects where id = p_target_project_id;
  select * into v_source from public.projects where id = p_source_project_id;
  if v_target.id is null or v_source.id is null then
    raise exception 'project_not_found' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.courses where project_id = p_source_project_id) then
    raise exception 'source_already_multi_course' using errcode = 'P0001';
  end if;

  -- Step 1: If target is still a single-course lab, convert it first so its original URL moves onto Course 1.
  if not exists (select 1 from public.courses where project_id = p_target_project_id) then
    v_ws_slug := lower(btrim(coalesce(nullif(p_workspace_slug, ''), left(v_target.project_slug, 52) || '-lab')));
    v_first_course_id := public.convert_project_to_multi_course(
      p_target_project_id,
      v_ws_slug,
      p_first_course_name,
      p_first_course_code,
      v_target.project_slug
    );
    select * into v_target from public.projects where id = p_target_project_id;
  end if;

  -- Step 2: Free the source project's exact slug & previous slugs so Course 2 can inherit them cleanly!
  v_source_slug := v_source.project_slug;
  v_source_prev := coalesce(v_source.previous_project_slugs, '{}'::text[]);
  update public.projects
  set project_slug = 'tmp-merge-' || replace(v_source.id::text, '-', ''),
      previous_project_slugs = '{}'::text[],
      is_default = false,
      status = 'archived'
  where id = p_source_project_id;

  select coalesce(max(sort), 0) + 1 into v_next_sort from public.courses where project_id = p_target_project_id;

  insert into public.courses (
    project_id, slug, previous_slugs, name, code, term_label, lecturer_name, coordinator_email,
    description, status, access_mode, allowed_domains, private_schedule,
    max_upcoming_bookings, max_bookings_per_hardware, booking_window_days,
    teams_mode, teams_max_size, teams_lock_on_book,
    expected_students, retention_mode, delete_after, sort, created_by
  )
  values (
    p_target_project_id,
    v_source_slug,
    v_source_prev,
    v_source.course_name,
    v_source.course_code,
    v_source.term_label,
    v_source.lecturer_name,
    v_source.coordinator_email,
    v_source.description,
    case when v_source.status = 'archived' then 'archived' else v_source.status end,
    v_source.access_mode,
    v_source.allowed_domains,
    v_source.private_schedule,
    v_source.max_upcoming_bookings,
    v_source.max_bookings_per_hardware,
    v_source.booking_window_days,
    v_source.teams_mode,
    v_source.teams_max_size,
    v_source.teams_lock_on_book,
    v_source.expected_students,
    v_source.retention_mode,
    v_source.delete_after,
    v_next_sort,
    nullif(v_email, '')
  )
  returning id into v_new_course_id;

  -- Step 3: Build temp mapping tables for lab_groups, kits, labs, sessions, session_series, teams.
  create temp table _merge_group_map (src_id uuid primary key, tgt_id uuid not null, was_mapped boolean not null) on commit drop;
  create temp table _merge_kit_map (src_id uuid primary key, tgt_id uuid not null) on commit drop;
  create temp table _merge_lab_map (src_id uuid primary key, tgt_id uuid not null) on commit drop;
  create temp table _merge_series_map (src_id uuid primary key, tgt_id uuid not null) on commit drop;
  create temp table _merge_session_map (src_id uuid primary key, tgt_id uuid not null) on commit drop;
  create temp table _merge_team_map (src_id uuid primary key, tgt_id uuid not null) on commit drop;

  -- Step 4: Handle hardware groups & kits (either mapped onto target's shared hardware OR copied as Course-2-exclusive hardware!).
  for v_grp in
    select * from public.lab_groups where project_id = p_source_project_id order by sort, name
  loop
    v_target_gid := nullif(btrim(coalesce(p_group_map ->> v_grp.id::text, '')), '')::uuid;
    if v_target_gid is not null then
      select * into v_target_grp from public.lab_groups where id = v_target_gid and project_id = p_target_project_id;
    else
      v_target_grp.id := null;
    end if;

    if v_target_grp.id is not null then
      -- Mapped onto existing physical hardware group in target!
      insert into _merge_group_map values (v_grp.id, v_target_grp.id, true);
      v_mapped_groups := v_mapped_groups + 1;

      -- Ensure Course 2 has access to this shared hardware group.
      if v_target_grp.course_ids is not null and not (v_new_course_id = any(v_target_grp.course_ids)) then
        update public.lab_groups
        set course_ids = array_append(course_ids, v_new_course_id)
        where id = v_target_grp.id;
      end if;

      -- Option 1A: if source used different booking_mode / seats_per_turn / max_team_size, preserve via course override!
      if v_grp.booking_mode <> v_target_grp.booking_mode
         or v_grp.seats_per_turn <> v_target_grp.seats_per_turn
         or v_grp.max_team_size <> v_target_grp.max_team_size then
        insert into public.lab_group_course_settings (lab_group_id, course_id, project_id, booking_mode, seats_per_turn, max_team_size)
        values (v_target_grp.id, v_new_course_id, p_target_project_id, v_grp.booking_mode, v_grp.seats_per_turn, v_grp.max_team_size)
        on conflict (lab_group_id, course_id) do update
          set booking_mode = excluded.booking_mode,
              seats_per_turn = excluded.seats_per_turn,
              max_team_size = excluded.max_team_size;
      end if;

      -- Map source kits to target kits by label first, then round-robin across target kits.
      select array_agg(k.id order by k.label) into v_tgt_kits
      from public.kits k where k.lab_group_id = v_target_grp.id;

      v_k_idx := 0;
      for v_src_kit in select * from public.kits where lab_group_id = v_grp.id order by label loop
        select k.id into v_tgt_kit_id
        from public.kits k
        where k.lab_group_id = v_target_grp.id and lower(k.label) = lower(v_src_kit.label)
        limit 1;
        if v_tgt_kit_id is null and coalesce(cardinality(v_tgt_kits), 0) > 0 then
          v_k_idx := v_k_idx + 1;
          v_tgt_kit_id := v_tgt_kits[1 + ((v_k_idx - 1) % cardinality(v_tgt_kits))];
        end if;
        if v_tgt_kit_id is not null then
          insert into _merge_kit_map values (v_src_kit.id, v_tgt_kit_id);
        end if;
      end loop;
    else
      -- Unmapped hardware group: clone into target project scoped exclusively to Course 2!
      declare
        v_new_gid uuid;
        v_new_name text := v_grp.name;
        v_new_kid uuid;
      begin
        if exists (select 1 from public.lab_groups where project_id = p_target_project_id and name = v_new_name) then
          v_new_name := left(v_grp.name, 55) || ' (' || coalesce(nullif(v_source.course_code, ''), v_source_slug) || ')';
        end if;
        insert into public.lab_groups (
          project_id, name, sort, note, seats_per_turn, booking_mode, max_team_size,
          turns_needed, allow_unit_choice, course_ids
        )
        values (
          p_target_project_id, v_new_name, v_grp.sort + 100, v_grp.note, v_grp.seats_per_turn,
          v_grp.booking_mode, v_grp.max_team_size, v_grp.turns_needed, v_grp.allow_unit_choice, array[v_new_course_id]
        )
        returning id into v_new_gid;

        insert into _merge_group_map values (v_grp.id, v_new_gid, false);
        v_moved_groups := v_moved_groups + 1;

        for v_src_kit in select * from public.kits where lab_group_id = v_grp.id order by label loop
          insert into public.kits (project_id, lab_group_id, label, available, asset_tag, note)
          values (p_target_project_id, v_new_gid, v_src_kit.label, v_src_kit.available, v_src_kit.asset_tag, v_src_kit.note)
          returning id into v_new_kid;
          insert into _merge_kit_map values (v_src_kit.id, v_new_kid);
        end loop;
      end;
    end if;
  end loop;

  -- Step 5: Copy labs rows (handling code uniqueness cleanly).
  declare
    v_lab record;
    v_new_lid uuid;
    v_code text;
    v_tgt_gid2 uuid;
  begin
    for v_lab in select * from public.labs where project_id = p_source_project_id order by sort, code loop
      select tgt_id into v_tgt_gid2 from _merge_group_map where src_id = v_lab.lab_group_id;
      if v_tgt_gid2 is null then continue; end if;
      v_code := v_lab.code;
      if exists (select 1 from public.labs where project_id = p_target_project_id and code = v_code) then
        v_code := left(coalesce(nullif(v_source.course_code, ''), 'C2'), 8) || '-' || v_lab.code;
      end if;
      insert into public.labs (project_id, lab_group_id, code, title, note, sort, active)
      values (p_target_project_id, v_tgt_gid2, v_code, v_lab.title, v_lab.note, v_lab.sort + 100, v_lab.active)
      returning id into v_new_lid;
      insert into _merge_lab_map values (v_lab.id, v_new_lid);
    end loop;
  end;

  -- Step 6: Clone session_series & sessions into target scoped to Course 2!
  declare
    v_sr record;
    v_new_srid uuid;
  begin
    for v_sr in select * from public.session_series where project_id = p_source_project_id loop
      select array_agg(distinct gm.tgt_id) into v_new_included
      from unnest(v_sr.included_group_ids) as sid
      join _merge_group_map gm on gm.src_id = sid;

      insert into public.session_series (
        project_id, title, kind, room, note, contact, max_people, turn_minutes, gap_minutes,
        start_time, end_time, freq, interval_n, weekdays, monthly_mode,
        start_date, ends_type, ends_on, ends_count, included_group_ids, course_ids
      )
      values (
        p_target_project_id, v_sr.title, v_sr.kind, v_sr.room, v_sr.note, v_sr.contact,
        v_sr.max_people, v_sr.turn_minutes, v_sr.gap_minutes,
        v_sr.start_time, v_sr.end_time, v_sr.freq, v_sr.interval_n, v_sr.weekdays, v_sr.monthly_mode,
        v_sr.start_date, v_sr.ends_type, v_sr.ends_on, v_sr.ends_count,
        case when v_sr.included_group_ids is null then null else v_new_included end,
        array[v_new_course_id]
      )
      returning id into v_new_srid;
      insert into _merge_series_map values (v_sr.id, v_new_srid);
    end loop;
  end;

  for v_sess in select * from public.sessions where project_id = p_source_project_id order by starts_at loop
    declare
      v_new_sid uuid;
      v_mapped_sr uuid := null;
    begin
      if v_sess.series_id is not null then
        select tgt_id into v_mapped_sr from _merge_series_map where src_id = v_sess.series_id;
      end if;
      if v_sess.included_group_ids is not null then
        select array_agg(distinct gm.tgt_id) into v_new_included
        from unnest(v_sess.included_group_ids) as sid
        join _merge_group_map gm on gm.src_id = sid;
      else
        -- Restrict to groups that existed in the source project so Course 2 doesn't pick up Course 1's exclusive hardware on old sessions!
        select array_agg(distinct gm.tgt_id) into v_new_included from _merge_group_map gm;
      end if;

      insert into public.sessions (
        project_id, starts_at, ends_at, kind, room, note, max_people, turn_minutes, gap_minutes,
        cancelled, contact, title, series_id, series_occurrence_date, included_group_ids, course_ids
      )
      values (
        p_target_project_id, v_sess.starts_at, v_sess.ends_at, v_sess.kind, v_sess.room, v_sess.note,
        v_sess.max_people, v_sess.turn_minutes, v_sess.gap_minutes,
        v_sess.cancelled, v_sess.contact, v_sess.title, v_mapped_sr, v_sess.series_occurrence_date,
        v_new_included, array[v_new_course_id]
      )
      returning id into v_new_sid;

      insert into _merge_session_map values (v_sess.id, v_new_sid);
      v_moved_sessions := v_moved_sessions + 1;
    end;
  end loop;

  -- Step 7: Copy teams & team members into target scoped to Course 2.
  declare
    v_tm record;
    v_new_tid uuid;
  begin
    for v_tm in select * from public.project_teams where project_id = p_source_project_id loop
      insert into public.project_teams (project_id, course_id, name, join_code, locked, open_to_join, created_by)
      values (p_target_project_id, v_new_course_id, v_tm.name, public._generate_team_code(p_target_project_id), v_tm.locked, v_tm.open_to_join, v_tm.created_by)
      returning id into v_new_tid;
      insert into _merge_team_map values (v_tm.id, v_new_tid);

      insert into public.project_team_members (project_id, course_id, team_id, email, user_id)
      select p_target_project_id, v_new_course_id, v_new_tid, m.email, m.user_id
      from public.project_team_members m where m.team_id = v_tm.id
      on conflict do nothing;
    end loop;
  end;

  -- Step 8: Transfer ALL bookings (active & past, ZERO cancellations!) & booking_members onto the newly created target turns!
  for v_turn in
    select t.*, sm.tgt_id as new_session_id, km.tgt_id as mapped_kit_id, k.lab_group_id as src_group_id, gm.tgt_id as tgt_group_id
    from public.turns t
    join _merge_session_map sm on sm.src_id = t.session_id
    join public.kits k on k.id = t.kit_id
    join _merge_group_map gm on gm.src_id = k.lab_group_id
    left join _merge_kit_map km on km.src_id = t.kit_id
    where t.project_id = p_source_project_id
      and exists (select 1 from public.bookings b where b.turn_id = t.id)
    order by t.starts_at, t.letter nulls last, t.id
  loop
    declare
      v_new_turn_id uuid;
      v_bk record;
      v_new_bk_id uuid;
      v_mapped_lab uuid;
      v_mapped_team uuid;
    begin
      -- Pick mapped kit if not already carrying an active booking in this target session+slot; else pick another free kit in target group.
      v_chosen_kit := v_turn.mapped_kit_id;
      if v_chosen_kit is null or exists (
        select 1 from public.turns nt
        join public.bookings nb on nb.turn_id = nt.id and nb.status = 'active'
        where nt.session_id = v_turn.new_session_id and nt.kit_id = v_chosen_kit and nt.starts_at = v_turn.starts_at
      ) then
        select nt.kit_id into v_chosen_kit
        from public.turns nt
        join public.kits nk on nk.id = nt.kit_id
        where nt.session_id = v_turn.new_session_id
          and nt.starts_at = v_turn.starts_at
          and nk.lab_group_id = v_turn.tgt_group_id
          and not exists (select 1 from public.bookings nb where nb.turn_id = nt.id and nb.status = 'active')
        order by nk.label
        limit 1;
      end if;

      -- Fallback: if even all mapped kits had turns, keep original mapped kit (target session has unique (session_id, kit_id, starts_at)).
      v_chosen_kit := coalesce(v_chosen_kit, v_turn.mapped_kit_id);
      if v_chosen_kit is null then continue; end if;

      insert into public.turns (session_id, kit_id, project_id, starts_at, ends_at, letter)
      values (v_turn.new_session_id, v_chosen_kit, p_target_project_id, v_turn.starts_at, v_turn.ends_at, v_turn.letter)
      on conflict (session_id, kit_id, starts_at) do update
        set letter = coalesce(public.turns.letter, excluded.letter)
      returning id into v_new_turn_id;

      for v_bk in select * from public.bookings where turn_id = v_turn.id loop
        v_mapped_lab := null;
        if v_bk.lab_id is not null then
          select tgt_id into v_mapped_lab from _merge_lab_map where src_id = v_bk.lab_id;
        end if;
        v_mapped_team := null;
        if v_bk.team_id is not null then
          select tgt_id into v_mapped_team from _merge_team_map where src_id = v_bk.team_id;
        end if;

        insert into public.bookings (
          turn_id, project_id, course_id, lab_id, user_id, kind, seats, open_to_join,
          admin_note, status, cancel_reason, created_at, cancelled_at, reminded_at, team_id
        )
        values (
          v_new_turn_id, p_target_project_id, v_new_course_id, v_mapped_lab, v_bk.user_id,
          v_bk.kind, v_bk.seats, v_bk.open_to_join, v_bk.admin_note, v_bk.status,
          v_bk.cancel_reason, v_bk.created_at, v_bk.cancelled_at, v_bk.reminded_at, v_mapped_team
        )
        returning id into v_new_bk_id;
        v_moved_bookings := v_moved_bookings + 1;

        insert into public.booking_members (booking_id, project_id, course_id, email, user_id, added_at)
        select v_new_bk_id, p_target_project_id, v_new_course_id, bm.email, bm.user_id, bm.added_at
        from public.booking_members bm where bm.booking_id = v_bk.id
        on conflict (booking_id, email) do nothing;
      end loop;
    end;
  end loop;

  -- Step 9: Transfer allowlist, waitlist, members, holidays, kit loans, and staff (non-Lab-Admin source staff become Course Staff!).
  insert into public.project_allowlist (project_id, course_id, email, added_at)
  select p_target_project_id, v_new_course_id, a.email, a.added_at
  from public.project_allowlist a where a.project_id = p_source_project_id
  on conflict do nothing;

  insert into public.project_members (project_id, course_id, user_id, added_at)
  select p_target_project_id, v_new_course_id, m.user_id, m.added_at
  from public.project_members m where m.project_id = p_source_project_id
  on conflict do nothing;

  insert into public.waitlist (project_id, course_id, user_id, lab_id, lab_group_id, session_id, slot_starts_at, min_seats, created_at, notified_at)
  select p_target_project_id, v_new_course_id, w.user_id, lm.tgt_id, gm.tgt_id, sm.tgt_id, w.slot_starts_at, w.min_seats, w.created_at, w.notified_at
  from public.waitlist w
  left join _merge_lab_map lm on lm.src_id = w.lab_id
  left join _merge_group_map gm on gm.src_id = w.lab_group_id
  left join _merge_session_map sm on sm.src_id = w.session_id
  where w.project_id = p_source_project_id
  on conflict do nothing;

  insert into public.kit_loans (
    project_id, kit_id, user_id, borrower_email, kind, status, due_at, location, note, staff_note, approved_at, returned_at, created_at
  )
  select p_target_project_id, km.tgt_id, l.user_id, l.borrower_email, l.kind, l.status, l.due_at, l.location, l.note, l.staff_note, l.approved_at, l.returned_at, l.created_at
  from public.kit_loans l
  join _merge_kit_map km on km.src_id = l.kit_id
  where l.project_id = p_source_project_id
    and not (l.status = 'active' and exists (select 1 from public.kit_loans ex where ex.kit_id = km.tgt_id and ex.status = 'active'));

  -- Staff who are not already Lab Admins on target become Course Staff scoped exclusively to Course 2 (GDPR isolated!).
  insert into public.project_staff (project_id, course_id, email, added_by, title, room, show_on_contact)
  select p_target_project_id, v_new_course_id, s.email, s.added_by, s.title, s.room, s.show_on_contact
  from public.project_staff s
  where s.project_id = p_source_project_id
    and not exists (
      select 1 from public.project_staff ts
      where ts.project_id = p_target_project_id and ts.email = s.email and ts.course_id is null
    )
  on conflict do nothing;

  -- Step 10: Remove the now-empty source shell project.
  delete from public.projects where id = p_source_project_id;

  return jsonb_build_object(
    'target_project_id', p_target_project_id,
    'workspace_slug', v_target.project_slug,
    'first_course_id', v_first_course_id,
    'new_course_id', v_new_course_id,
    'new_course_slug', v_source_slug,
    'moved_sessions', v_moved_sessions,
    'moved_bookings', v_moved_bookings,
    'mapped_groups', v_mapped_groups,
    'moved_groups', v_moved_groups
  );
end;
$$;
revoke all on function public.merge_projects_into_courses(uuid, uuid, text, text, text, jsonb) from public;
grant execute on function public.merge_projects_into_courses(uuid, uuid, text, text, text, jsonb) to authenticated, service_role;
