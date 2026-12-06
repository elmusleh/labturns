-- Multiple projects (docs/MULTI_PROJECT_PLAN.md Steps 4–5).
--
-- * `settings` (one row) becomes `projects` (one row per course run / lab); the
--   current row moves over as the default project with a fixed id.
-- * Every data table gets `project_id`. Composite foreign keys make it
--   impossible for a row to point into another project (a kit of project A
--   can never get a turn in a session of project B). Child rows get their
--   project_id filled from the parent automatically.
-- * `admins` becomes `platform_admins` (may create projects, administer all);
--   `project_staff` lists the admins of one project.
-- * Every function, policy and trigger that read `settings` or `is_admin()`
--   now works per project.

-- ------------------------------------------------------------------ projects
create table public.projects (like public.settings including defaults including constraints);

do $$
declare c record;
begin
  -- Drop the singleton check (id = 1) copied from settings.
  for c in select conname from pg_constraint where conrelid = 'public.projects'::regclass and contype = 'c'
           and pg_get_constraintdef(oid) ilike '%(id = 1)%' loop
    execute format('alter table public.projects drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.projects alter column id drop default;
alter table public.projects alter column id type uuid using gen_random_uuid();
alter table public.projects alter column id set default gen_random_uuid();
alter table public.projects add primary key (id);

alter table public.projects
  add column status text not null default 'draft' check (status in ('draft', 'open', 'closed', 'archived')),
  add column is_default boolean not null default false,
  add column description text not null default '' check (char_length(description) <= 500),
  add column created_at timestamptz not null default now(),
  add column created_by text,
  add column purged_at timestamptz;

create unique index projects_slug_key on public.projects (project_slug);
create unique index projects_one_default on public.projects (is_default) where is_default;
create index projects_status_idx on public.projects (status);

comment on table public.projects is 'One row per project (a course run or lab), e.g. MRO-M-1 Fall 2026/2027. URL code = project_slug.';
comment on column public.projects.status is 'draft = only staff see it; open = bookable; closed = visible, not bookable; archived = hidden from the home page.';
comment on column public.projects.is_default is 'Old un-prefixed links (/book, /me, …) redirect into this project.';

-- Move the current settings row over (production). A fresh database has no row; the seed creates the project.
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
  from information_schema.columns
  where table_schema = 'public' and table_name = 'settings' and column_name <> 'id';
  execute format(
    'insert into public.projects (id, %1$s, status, is_default) select %2$L::uuid, %1$s, %3$L, true from public.settings where id = 1',
    v_cols, '00000000-0000-4000-8000-000000000001', 'open');
end $$;

-- A code (current or former) belongs to exactly one project.
create function public.projects_check_slugs()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.projects p
    where p.id <> new.id
      and (new.project_slug = any (p.previous_project_slugs) or p.project_slug = any (new.previous_project_slugs))
  ) then
    raise exception 'project_code_taken' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger projects_check_slugs before insert or update of project_slug, previous_project_slugs on public.projects
  for each row execute function public.projects_check_slugs();
create trigger projects_touch before update on public.projects for each row execute function public.touch_updated_at();

-- ------------------------------------------------------------- staff/admins
alter table public.admins rename to platform_admins;
alter trigger admins_keep_one on public.platform_admins rename to platform_admins_keep_one;
comment on table public.platform_admins is 'Platform owners: create projects and administer every project.';

create table public.project_staff (
  project_id uuid not null references public.projects (id) on delete cascade,
  email text not null check (email = lower(email) and email like '%@%'),
  role text not null default 'admin' check (role in ('admin')),
  added_at timestamptz not null default now(),
  added_by text,
  primary key (project_id, email)
);
create index project_staff_email_idx on public.project_staff (email);
comment on table public.project_staff is 'Admins of one project (Admin pages, bookings, staff list of that project only).';

insert into public.project_staff (project_id, email, added_by)
select p.id, a.email, 'migration'
from public.platform_admins a cross join public.projects p
where p.is_default
on conflict do nothing;

-- --------------------------------------------------------------- project_id
alter table public.lab_groups add column project_id uuid references public.projects (id) on delete cascade;
alter table public.sessions add column project_id uuid references public.projects (id) on delete cascade;
update public.lab_groups set project_id = (select id from public.projects where is_default);
update public.sessions set project_id = (select id from public.projects where is_default);
alter table public.lab_groups alter column project_id set not null;
alter table public.sessions alter column project_id set not null;
alter table public.lab_groups add constraint lab_groups_id_project_key unique (id, project_id);
alter table public.sessions add constraint sessions_id_project_key unique (id, project_id);

alter table public.kits add column project_id uuid;
alter table public.labs add column project_id uuid;
update public.kits k set project_id = g.project_id from public.lab_groups g where g.id = k.lab_group_id;
update public.labs l set project_id = g.project_id from public.lab_groups g where g.id = l.lab_group_id;
alter table public.kits alter column project_id set not null;
alter table public.labs alter column project_id set not null;
alter table public.kits add constraint kits_group_project_fkey foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id);
alter table public.labs add constraint labs_group_project_fkey foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id);
alter table public.kits add constraint kits_id_project_key unique (id, project_id);
alter table public.labs add constraint labs_id_project_key unique (id, project_id);

alter table public.turns add column project_id uuid;
update public.turns t set project_id = s.project_id from public.sessions s where s.id = t.session_id;
alter table public.turns alter column project_id set not null;
alter table public.turns add constraint turns_session_project_fkey foreign key (session_id, project_id) references public.sessions (id, project_id) on delete cascade;
alter table public.turns add constraint turns_kit_project_fkey foreign key (kit_id, project_id) references public.kits (id, project_id) on delete cascade;
alter table public.turns add constraint turns_id_project_key unique (id, project_id);

alter table public.bookings add column project_id uuid;
update public.bookings b set project_id = t.project_id from public.turns t where t.id = b.turn_id;
alter table public.bookings alter column project_id set not null;
alter table public.bookings add constraint bookings_turn_project_fkey foreign key (turn_id, project_id) references public.turns (id, project_id) on delete cascade;
alter table public.bookings add constraint bookings_lab_project_fkey foreign key (lab_id, project_id) references public.labs (id, project_id);

alter table public.waitlist add column project_id uuid;
update public.waitlist w set project_id = g.project_id from public.lab_groups g where g.id = w.lab_group_id;
delete from public.waitlist where project_id is null; -- rows without hardware type (pre-2026-12-05 format) can't be placed
alter table public.waitlist alter column project_id set not null;
alter table public.waitlist add constraint waitlist_group_project_fkey foreign key (lab_group_id, project_id) references public.lab_groups (id, project_id) on delete cascade;
alter table public.waitlist add constraint waitlist_session_project_fkey foreign key (session_id, project_id) references public.sessions (id, project_id) on delete cascade;

alter table public.walkin_done add column project_id uuid;
update public.walkin_done w set project_id = l.project_id from public.labs l where l.id = w.lab_id;
alter table public.walkin_done alter column project_id set not null;
alter table public.walkin_done add constraint walkin_lab_project_fkey foreign key (lab_id, project_id) references public.labs (id, project_id) on delete cascade;

-- Keep exactly one link per pair of tables: the project-aware one replaces the
-- original single-column foreign key (same delete behaviour), so a row can only
-- point at a parent in its own project, and the API's nested selects stay unambiguous.
alter table public.kits drop constraint kits_lab_group_id_fkey;
alter table public.labs drop constraint labs_lab_group_id_fkey;
alter table public.turns drop constraint turns_session_id_fkey;
alter table public.turns drop constraint turns_kit_id_fkey;
alter table public.bookings drop constraint bookings_turn_id_fkey;
alter table public.bookings drop constraint bookings_lab_id_fkey;
alter table public.waitlist drop constraint waitlist_lab_group_id_fkey;
alter table public.waitlist drop constraint waitlist_session_id_fkey;
alter table public.walkin_done drop constraint walkin_done_lab_id_fkey;

-- Every row also points at its project directly, so deleting a project removes
-- everything in it in one go (and nothing else).
alter table public.kits add constraint kits_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;
alter table public.labs add constraint labs_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;
alter table public.turns add constraint turns_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;
alter table public.bookings add constraint bookings_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;
alter table public.waitlist add constraint waitlist_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;
alter table public.walkin_done add constraint walkin_done_project_fkey foreign key (project_id) references public.projects (id) on delete cascade;

create index lab_groups_project_idx on public.lab_groups (project_id);
create index sessions_project_starts_idx on public.sessions (project_id, starts_at);
create index kits_project_idx on public.kits (project_id);
create index labs_project_idx on public.labs (project_id);
create index turns_project_starts_idx on public.turns (project_id, starts_at);
create index bookings_project_status_idx on public.bookings (project_id, status);
create index waitlist_project_idx on public.waitlist (project_id);
create index walkin_done_project_idx on public.walkin_done (project_id);

-- Names and codes are unique per project now, not across the platform.
alter table public.lab_groups drop constraint lab_groups_name_key;
alter table public.lab_groups add constraint lab_groups_project_name_key unique (project_id, name);
alter table public.labs drop constraint labs_code_key;
alter table public.labs add constraint labs_project_code_key unique (project_id, code);

-- Children inherit project_id from their parent when it isn't given.
create function public.fill_project_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.project_id is null then
    case tg_table_name
      when 'kits', 'labs' then select g.project_id into new.project_id from public.lab_groups g where g.id = new.lab_group_id;
      when 'turns' then select s.project_id into new.project_id from public.sessions s where s.id = new.session_id;
      when 'bookings' then select t.project_id into new.project_id from public.turns t where t.id = new.turn_id;
      when 'waitlist' then select g.project_id into new.project_id from public.lab_groups g where g.id = new.lab_group_id;
      when 'walkin_done' then select l.project_id into new.project_id from public.labs l where l.id = new.lab_id;
    end case;
  end if;
  return new;
end;
$$;
create trigger kits_fill_project before insert on public.kits for each row execute function public.fill_project_id();
create trigger labs_fill_project before insert on public.labs for each row execute function public.fill_project_id();
create trigger turns_fill_project before insert on public.turns for each row execute function public.fill_project_id();
create trigger bookings_fill_project before insert on public.bookings for each row execute function public.fill_project_id();
create trigger waitlist_fill_project before insert on public.waitlist for each row execute function public.fill_project_id();
create trigger walkin_fill_project before insert on public.walkin_done for each row execute function public.fill_project_id();
revoke execute on function public.fill_project_id() from public, anon, authenticated;

-- ------------------------------------------------------------- access checks
create function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.platform_admins a
    where a.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;

create function public.is_project_admin(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin() or exists (
    select 1 from public.project_staff s
    where s.project_id = p_project_id
      and s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;

-- "Admin somewhere": platform admin or staff of any project (shows the Admin menu).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_admin() or exists (
    select 1 from public.project_staff s
    where s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;

create function public._require_project_admin(p_project_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_project_id is null or not public.is_project_admin(p_project_id) then
    raise exception 'admin_only' using errcode = '42501';
  end if;
end;
$$;

-- Students may book in a project only while it is open and with one of its email domains.
create function public._require_bookable(p_project_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p record;
  v_domain text := lower(split_part(coalesce((select auth.jwt() ->> 'email'), ''), '@', 2));
begin
  select p.status, p.allowed_domains into v_p from public.projects p where p.id = p_project_id;
  if not found then
    raise exception 'turn_not_found' using errcode = 'P0001';
  end if;
  if public.is_project_admin(p_project_id) then
    return;
  end if;
  if v_p.status <> 'open' then
    raise exception 'project_closed' using errcode = 'P0001';
  end if;
  if not (v_domain = any (v_p.allowed_domains)) then
    raise exception 'domain_not_allowed' using errcode = 'P0001';
  end if;
end;
$$;

revoke execute on function public._require_project_admin(uuid) from public, anon, authenticated;
revoke execute on function public._require_bookable(uuid) from public, anon, authenticated;
revoke execute on function public.is_platform_admin() from public, anon;
revoke execute on function public.is_project_admin(uuid) from public, anon;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.is_project_admin(uuid) to authenticated;

-- ------------------------------------------------------------ triggers moved
drop trigger settings_touch on public.settings;
drop trigger settings_regenerate on public.settings;
drop function public.settings_after_update();

create or replace function public.keep_one_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.platform_admins) = 0 then
    raise exception 'At least one admin must remain.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

create function public.keep_one_staff()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- A project being deleted takes its staff with it; otherwise one admin must remain.
  if exists (select 1 from public.projects p where p.id = old.project_id)
     and not exists (select 1 from public.project_staff s where s.project_id = old.project_id) then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
create constraint trigger project_staff_keep_one after delete on public.project_staff
  deferrable initially deferred for each row execute function public.keep_one_staff();

create function public.projects_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session record;
begin
  if new.turn_minutes is distinct from old.turn_minutes then
    for v_session in
      select s.id from public.sessions s
      where s.project_id = new.id and s.starts_at > now() and s.turn_minutes is null
    loop
      perform public._generate_turns(v_session.id);
    end loop;
  end if;
  return null;
end;
$$;
create trigger projects_regenerate after update on public.projects for each row execute function public.projects_after_update();

create or replace function public.kits_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session record;
begin
  for v_session in select s.id from public.sessions s where s.project_id = new.project_id and s.ends_at > now() loop
    perform public._generate_turns(v_session.id);
  end loop;
  return null;
end;
$$;

-- Sign-up: an address from any active project's domains, or listed staff / platform admin.
create or replace function public.enforce_allowed_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_domain text := lower(split_part(coalesce(new.email, ''), '@', 2));
begin
  if new.email is null or v_domain = '' then
    raise exception 'An email address is required.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.projects p where p.status <> 'archived' and v_domain = any (p.allowed_domains))
     or exists (select 1 from public.platform_admins a where a.email = lower(new.email))
     or exists (select 1 from public.project_staff s where s.email = lower(new.email)) then
    return new;
  end if;
  raise exception 'Only university email addresses can sign in.' using errcode = 'P0001';
end;
$$;

-- ------------------------------------------------------------ turn building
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

  -- Only this project's hardware.
  for v_kit in select k.id from public.kits k where k.project_id = v_session.project_id loop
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

drop function public.regenerate_turns(uuid);
create function public.regenerate_turns(p_project_id uuid, p_session_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total int := 0;
  v_session record;
begin
  perform public._require_project_admin(p_project_id);
  for v_session in
    select s.id from public.sessions s
    where s.project_id = p_project_id
      and ((p_session_id is null and s.ends_at > now()) or s.id = p_session_id)
  loop
    v_total := v_total + public._generate_turns(v_session.id);
  end loop;
  return v_total;
end;
$$;
revoke execute on function public.regenerate_turns(uuid, uuid) from public, anon;
grant execute on function public.regenerate_turns(uuid, uuid) to authenticated;

-- ------------------------------------------------------------------ booking
create or replace function public.book_turn(p_turn_id uuid, p_lab_id uuid, p_kind text, p_seats integer default 1, p_open boolean default true)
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
  v_limit int;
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

  select p.seats_per_turn, p.max_upcoming_bookings, p.booking_window_days
    into v_cap, v_limit, v_window
  from public.projects p where p.id = v_turn.project_id;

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

  -- Optional cap set by the coordinator, counted within this project.
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and b.project_id = v_turn.project_id and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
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
    and (w.session_id = v_turn.session_id or w.session_id is null);

  return v_id;
end;
$$;

create or replace function public.move_booking(p_booking_id uuid, p_session_id uuid, p_starts_at timestamptz, p_letter text, p_group_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_end timestamptz;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' or v_b.user_id is distinct from v_uid then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  -- Moves stay inside the booking's project.
  if not exists (select 1 from public.sessions s where s.id = p_session_id and s.project_id = v_b.project_id) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;
  select t.ends_at into v_end from public.turns t where t.id = v_b.turn_id;
  if v_end <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_b.kind, v_b.seats, true);
end;
$$;

create or replace function public.cancel_booking(p_booking_id uuid)
returns table(lab_id uuid, session_id uuid, turn_starts_at timestamptz)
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
     or (v_b.user_id is distinct from v_uid and not public.is_project_admin(v_b.project_id)) then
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

create or replace function public.update_booking(p_booking_id uuid, p_seats integer, p_open boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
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

  select p.seats_per_turn into v_cap from public.projects p where p.id = v_b.project_id;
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

create or replace function public.claim_seat(p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.bookings%rowtype;
  v_turn record;
  v_limit int;
  v_new_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  -- One booking action per claimant at a time.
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

  -- Respect the project's optional upcoming-booking cap.
  select p.max_upcoming_bookings into v_limit from public.projects p where p.id = v_src.project_id;
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active' and b.project_id = v_src.project_id and t.ends_at > now()
  ) >= v_limit then
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Claimant cannot already hold a booking at this time (including in this same group).
  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.user_id = v_uid and b.status = 'active'
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  -- Atomically transfer 1 seat from the team booking to the claimant's own booking.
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
    and (w.session_id = v_turn.session_id or w.session_id is null);

  return v_new_id;
end;
$$;

-- ------------------------------------------------------------------- admin
create or replace function public.admin_move_booking(p_booking_id uuid, p_target_turn_id uuid)
returns table(old_letter text, new_letter text)
language plpgsql
security definer
set search_path = ''
as $$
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

  select p.seats_per_turn into v_cap from public.projects p where p.id = v_src.project_id;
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

create or replace function public.admin_reserve(p_turn_id uuid, p_lab_id uuid, p_seats integer, p_open boolean, p_note text)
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
  select t.id, t.project_id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.id = p_turn_id for update of t;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  perform public._require_project_admin(v_turn.project_id);
  if p_lab_id is not null and not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;
  select p.seats_per_turn into v_cap from public.projects p where p.id = v_turn.project_id;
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

create or replace function public.set_kit_available(p_kit_id uuid, p_available boolean)
returns table(booking_id uuid, user_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_project_admin((select k.project_id from public.kits k where k.id = p_kit_id));
  update public.kits set available = p_available where id = p_kit_id;
  if p_available then
    return;
  end if;
  return query
    update public.bookings b
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'kit_unavailable'
    from public.turns t
    where t.id = b.turn_id and t.kit_id = p_kit_id and b.status = 'active' and t.starts_at > now()
    returning b.id, b.user_id, t.starts_at;
end;
$$;

create or replace function public.set_session_cancelled(p_session_id uuid, p_cancelled boolean)
returns table(booking_id uuid, user_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._require_project_admin((select s.project_id from public.sessions s where s.id = p_session_id));
  update public.sessions set cancelled = p_cancelled where id = p_session_id;
  if not p_cancelled then
    return;
  end if;
  return query
    update public.bookings b
    set status = 'cancelled', cancelled_at = now(), cancel_reason = 'session_cancelled'
    from public.turns t
    where t.id = b.turn_id and t.session_id = p_session_id and b.status = 'active'
    returning b.id, b.user_id, t.starts_at;
end;
$$;

drop function public._require_admin();

-- ------------------------------------------------------------------ reading
create or replace function public.availability(p_lab_id uuid, p_from timestamptz default now(), p_to timestamptz default now() + interval '60 days')
returns table(turn_id uuid, session_id uuid, session_kind text, session_room text, session_note text, kit_id uuid, kit_label text, kit_available boolean, starts_at timestamptz, ends_at timestamptz, seats_total integer, seats_taken integer, closed boolean, my_booking_id uuid, my_kind text, my_seats integer, my_open boolean, my_lab_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with lab as (
    select l.lab_group_id, l.project_id from public.labs l where l.id = p_lab_id
  ), cap as (
    select p.seats_per_turn::int as n from public.projects p where p.id = (select project_id from lab)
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

drop function public.public_schedule(timestamptz, timestamptz);
create function public.public_schedule(p_project_id uuid, p_from timestamptz default date_trunc('day', now()), p_to timestamptz default date_trunc('day', now()) + interval '14 days')
returns table(session_id uuid, session_kind text, session_room text, session_note text, lab_group text, lab_group_sort integer, kit_label text, kit_available boolean, starts_at timestamptz, ends_at timestamptz, seats_total integer, seats_taken integer, closed boolean, turn_id uuid, lab_group_id uuid, session_max_people integer, session_starts_at timestamptz, session_ends_at timestamptz, letter text, session_contact text)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         (select p.seats_per_turn::int from public.projects p where p.id = p_project_id),
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact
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
revoke execute on function public.public_schedule(uuid, timestamptz, timestamptz) from public;
grant execute on function public.public_schedule(uuid, timestamptz, timestamptz) to anon, authenticated;

drop function public.capacity_report();
create function public.capacity_report(p_project_id uuid)
returns table(lab_id uuid, lab_code text, lab_title text, lab_group_id uuid, lab_group text, students_registered integer, students_covered integer, students_left integer, group_seats_left integer, group_kits integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.role() <> 'service_role' then
    perform public._require_project_admin(p_project_id);
  end if;

  return query
  with st as (select * from public.projects where id = p_project_id),
  students as (
    select u.id from auth.users u, st
    where lower(split_part(u.email, '@', 2)) = any (st.allowed_domains)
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
revoke execute on function public.capacity_report(uuid) from public, anon;
grant execute on function public.capacity_report(uuid) to authenticated;

-- -------------------------------------------------------- privacy deletion
-- Each project is purged on its own delete_after date: its bookings, alerts and
-- walk-in marks go, the project is archived. Accounts are deleted once they hold
-- no data in any project, aren't staff, and haven't signed in for 30 days (an
-- account made for another, still-running project survives).
drop function public.purge_personal_data(boolean);
create function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project record;
  v_projects int := 0;
  v_users int;
begin
  for v_project in
    select p.id from public.projects p
    where p.purged_at is null
      and (p_project_id is null or p.id = p_project_id)
      and (p_force or current_date > p.delete_after)
  loop
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
  end loop;

  delete from auth.users u
  where lower(u.email) not in (select a.email from public.platform_admins a)
    and lower(u.email) not in (select s.email from public.project_staff s)
    and not exists (select 1 from public.bookings b where b.user_id = u.id)
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  if v_projects = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format('purged %s project(s); %s accounts deleted', v_projects, v_users);
end;
$$;
revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;

-- ------------------------------------------------------- creating projects
-- Platform admins create a project; the creator becomes its first admin. With
-- p_copy_from, the hardware types, labs, units and all texts/settings are copied
-- (never people, sessions or bookings). New projects start as drafts.
create function public.create_project(
  p_slug text,
  p_course_name text,
  p_course_code text default '',
  p_term_label text default '',
  p_copy_from uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_id uuid := gen_random_uuid();
  v_cols text;
  v_group record;
  v_new_group uuid;
begin
  if not public.is_platform_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
  if exists (select 1 from public.projects p where p.project_slug = p_slug or p_slug = any (p.previous_project_slugs)) then
    raise exception 'project_code_taken' using errcode = 'P0001';
  end if;

  if p_copy_from is not null then
    if not exists (select 1 from public.projects p where p.id = p_copy_from) then
      raise exception 'project_not_found' using errcode = 'P0001';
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
      insert into public.lab_groups (project_id, name, sort, note)
      values (v_id, v_group.name, v_group.sort, v_group.note)
      returning id into v_new_group;
      insert into public.labs (project_id, lab_group_id, code, title, sort, active, note)
      select v_id, v_new_group, l.code, l.title, l.sort, l.active, l.note
      from public.labs l where l.lab_group_id = v_group.id;
      insert into public.kits (project_id, lab_group_id, label, available, note)
      select v_id, v_new_group, k.label, k.available, k.note
      from public.kits k where k.lab_group_id = v_group.id;
    end loop;
    -- Keep "recommended after" links between the copied labs.
    update public.labs nl
    set recommended_after = target.id
    from public.labs ol
    join public.labs prev on prev.id = ol.recommended_after
    join public.labs target on target.project_id = v_id and target.code = prev.code
    where nl.project_id = v_id and ol.project_id = p_copy_from and ol.code = nl.code;
  else
    insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, delete_after)
    values (v_id, p_slug, p_course_name, p_course_code, p_term_label, 'draft', v_email, (current_date + interval '1 year')::date);
  end if;

  insert into public.project_staff (project_id, email, added_by) values (v_id, v_email, v_email);
  return v_id;
end;
$$;
revoke execute on function public.create_project(text, text, text, text, uuid) from public, anon;
grant execute on function public.create_project(text, text, text, text, uuid) to authenticated;

-- -------------------------------------------------------------------- RLS
alter table public.projects enable row level security;
alter table public.project_staff enable row level security;

drop policy if exists admins_delete on public.platform_admins;
drop policy if exists admins_read on public.platform_admins;
drop policy if exists admins_write on public.platform_admins;
create policy platform_admins_read on public.platform_admins for select to authenticated using ((select public.is_platform_admin()));
create policy platform_admins_insert on public.platform_admins for insert to authenticated with check ((select public.is_platform_admin()));
create policy platform_admins_delete on public.platform_admins for delete to authenticated using ((select public.is_platform_admin()));

create policy projects_read on public.projects for select to authenticated
  using (status <> 'draft' or public.is_project_admin(id));
create policy projects_update on public.projects for update to authenticated
  using (public.is_project_admin(id)) with check (public.is_project_admin(id));
create policy projects_delete on public.projects for delete to authenticated using ((select public.is_platform_admin()));
-- Inserts go through create_project() only.

create policy project_staff_read on public.project_staff for select to authenticated
  using (public.is_project_admin(project_id) or email = lower(coalesce((select auth.jwt() ->> 'email'), '')));
create policy project_staff_insert on public.project_staff for insert to authenticated
  with check (public.is_project_admin(project_id));
create policy project_staff_delete on public.project_staff for delete to authenticated
  using (public.is_project_admin(project_id));

drop policy lab_groups_admin on public.lab_groups;
drop policy labs_admin on public.labs;
drop policy kits_admin on public.kits;
drop policy sessions_admin on public.sessions;
drop policy turns_admin on public.turns;
create policy lab_groups_admin on public.lab_groups for all to authenticated using (public.is_project_admin(project_id)) with check (public.is_project_admin(project_id));
create policy labs_admin on public.labs for all to authenticated using (public.is_project_admin(project_id)) with check (public.is_project_admin(project_id));
create policy kits_admin on public.kits for all to authenticated using (public.is_project_admin(project_id)) with check (public.is_project_admin(project_id));
create policy sessions_admin on public.sessions for all to authenticated using (public.is_project_admin(project_id)) with check (public.is_project_admin(project_id));
create policy turns_admin on public.turns for all to authenticated using (public.is_project_admin(project_id)) with check (public.is_project_admin(project_id));

drop policy bookings_own on public.bookings;
create policy bookings_own on public.bookings for select to authenticated
  using (user_id = (select auth.uid()) or public.is_project_admin(project_id));
drop policy waitlist_own_read on public.waitlist;
create policy waitlist_own_read on public.waitlist for select to authenticated
  using (user_id = (select auth.uid()) or public.is_project_admin(project_id));
drop policy walkin_own_read on public.walkin_done;
create policy walkin_own_read on public.walkin_done for select to authenticated
  using (user_id = (select auth.uid()) or public.is_project_admin(project_id));

revoke insert on public.projects from authenticated;
revoke truncate on public.projects, public.project_staff, public.platform_admins from authenticated;

-- ------------------------------------------------------------ old settings
drop table public.settings;

notify pgrst, 'reload schema';
