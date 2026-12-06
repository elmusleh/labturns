-- MRO Lab Booking — core schema.
-- Design: docs/PROJECT_BRIEF.md §4 and §8. Privacy rules: §5 (P4 data minimisation).
-- Students never write tables directly: every booking change goes through the
-- security-definer functions in the next migration, which enforce capacity rules.

-- ---------------------------------------------------------------------------
-- Settings (single row)
-- ---------------------------------------------------------------------------
create table public.settings (
  id smallint primary key default 1 check (id = 1),
  course_name text not null,
  allowed_domains text[] not null default '{stud.th-deg.de}',
  seats_per_turn smallint not null default 5 check (seats_per_turn between 1 and 20),
  turn_minutes smallint not null default 60 check (turn_minutes between 15 and 240),
  timezone text not null default 'Europe/Berlin',
  last_regular_day date,
  delete_after date not null,
  coordinator_email text,
  -- Free text shown on the help page, e.g. a WhatsApp number. Set in the admin
  -- page, never committed to the repository.
  contact_note text check (char_length(contact_note) <= 500),
  capacity_alert_sent_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.settings is 'Single-row course configuration (one semester).';

-- ---------------------------------------------------------------------------
-- Hardware and labs
-- ---------------------------------------------------------------------------
create table public.lab_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 60),
  sort int not null default 0,
  note text check (char_length(note) <= 300)
);
comment on table public.lab_groups is 'Labs that share the same hardware, e.g. "Labs 1–2".';

create table public.labs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (char_length(code) between 1 and 20),
  title text not null check (char_length(title) between 1 and 120),
  lab_group_id uuid not null references public.lab_groups (id) on delete restrict,
  sort int not null default 0,
  active boolean not null default true,
  recommended_after uuid references public.labs (id) on delete set null,
  note text check (char_length(note) <= 300)
);
create index labs_group_idx on public.labs (lab_group_id);

create table public.kits (
  id uuid primary key default gen_random_uuid(),
  lab_group_id uuid not null references public.lab_groups (id) on delete restrict,
  label text not null check (char_length(label) between 1 and 40),
  available boolean not null default true,
  note text check (char_length(note) <= 300),
  unique (lab_group_id, label)
);

-- ---------------------------------------------------------------------------
-- Sessions and turns
-- ---------------------------------------------------------------------------
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  kind text not null check (kind in ('official', 'optional')),
  room text check (char_length(room) <= 80),
  note text check (char_length(note) <= 300),
  turn_minutes smallint check (turn_minutes between 15 and 240),
  cancelled boolean not null default false,
  check (ends_at > starts_at)
);
create index sessions_starts_idx on public.sessions (starts_at);

create table public.turns (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions (id) on delete cascade,
  kit_id uuid not null references public.kits (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  unique (kit_id, starts_at),
  check (ends_at > starts_at)
);
create index turns_session_idx on public.turns (session_id);
create index turns_starts_idx on public.turns (starts_at);

-- ---------------------------------------------------------------------------
-- Bookings, waitlist, walk-in self-reports
-- ---------------------------------------------------------------------------
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  turn_id uuid not null references public.turns (id) on delete cascade,
  lab_id uuid not null references public.labs (id) on delete restrict,
  -- null only for seats the coordinator reserves by hand (manual fallback).
  user_id uuid references auth.users (id) on delete cascade,
  kind text not null check (kind in ('team', 'solo', 'reserved')),
  seats smallint not null check (seats >= 1),
  open_to_join boolean not null default true,
  admin_note text check (char_length(admin_note) <= 200),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  cancel_reason text check (cancel_reason in ('user', 'admin', 'kit_unavailable', 'session_cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  cancelled_at timestamptz,
  reminded_at timestamptz,
  check ((kind = 'reserved') = (user_id is null)),
  check (kind <> 'solo' or seats = 1)
);
create index bookings_turn_active_idx on public.bookings (turn_id) where status = 'active';
create index bookings_user_idx on public.bookings (user_id);
create index bookings_lab_idx on public.bookings (lab_id);

create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lab_id uuid not null references public.labs (id) on delete cascade,
  session_id uuid not null references public.sessions (id) on delete cascade,
  created_at timestamptz not null default now(),
  notified_at timestamptz,
  unique (user_id, lab_id, session_id)
);
create index waitlist_lookup_idx on public.waitlist (lab_id, session_id);

create table public.walkin_done (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  lab_id uuid not null references public.labs (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, lab_id)
);
comment on table public.walkin_done is 'Student says "I did this lab as a walk-in". Only used for the capacity estimate; never shown to anyone.';

-- ---------------------------------------------------------------------------
-- Admins and rate limits
-- ---------------------------------------------------------------------------
create table public.admins (
  email text primary key check (email = lower(email) and email like '%@%'),
  added_at timestamptz not null default now(),
  added_by text
);

create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  hits int not null
);
comment on table public.rate_limits is 'Hashed keys only (no raw emails or IPs).';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );
$$;

create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger bookings_touch before update on public.bookings
  for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.settings
  for each row execute function public.touch_updated_at();

-- Never allow removing the last admin (would lock everyone out of the admin page).
create function public.keep_one_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.admins) = 0 then
    raise exception 'At least one admin must remain.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
create constraint trigger admins_keep_one after delete on public.admins
  deferrable initially deferred
  for each row execute function public.keep_one_admin();

-- Only university addresses (or invited admins) can create an account.
create function public.enforce_allowed_email()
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
  if exists (select 1 from public.settings s where v_domain = any (s.allowed_domains))
     or exists (select 1 from public.admins a where a.email = lower(new.email)) then
    return new;
  end if;
  raise exception 'Only university email addresses can sign in.' using errcode = 'P0001';
end;
$$;

create trigger enforce_allowed_email
  before insert on auth.users
  for each row execute function public.enforce_allowed_email();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.settings enable row level security;
alter table public.lab_groups enable row level security;
alter table public.labs enable row level security;
alter table public.kits enable row level security;
alter table public.sessions enable row level security;
alter table public.turns enable row level security;
alter table public.bookings enable row level security;
alter table public.waitlist enable row level security;
alter table public.walkin_done enable row level security;
alter table public.admins enable row level security;
alter table public.rate_limits enable row level security;

-- Anonymous visitors get nothing from tables; the public schedule uses a
-- function that returns seat counts only.
revoke all on all tables in schema public from anon;

-- Reference data: readable when signed in, writable by admins.
create policy settings_read on public.settings for select to authenticated using (true);
create policy settings_admin on public.settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy lab_groups_read on public.lab_groups for select to authenticated using (true);
create policy lab_groups_admin on public.lab_groups for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy labs_read on public.labs for select to authenticated using (true);
create policy labs_admin on public.labs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy kits_read on public.kits for select to authenticated using (true);
create policy kits_admin on public.kits for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy sessions_read on public.sessions for select to authenticated using (true);
create policy sessions_admin on public.sessions for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy turns_read on public.turns for select to authenticated using (true);
create policy turns_admin on public.turns for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Bookings: students see only their own rows. All writes go through functions.
create policy bookings_own on public.bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Waitlist and walk-in reports: own rows only.
create policy waitlist_own_read on public.waitlist for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy waitlist_own_insert on public.waitlist for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy waitlist_own_delete on public.waitlist for delete to authenticated
  using (user_id = (select auth.uid()));

create policy walkin_own_read on public.walkin_done for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy walkin_own_insert on public.walkin_done for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy walkin_own_delete on public.walkin_done for delete to authenticated
  using (user_id = (select auth.uid()));

-- Admin list: admins only.
create policy admins_read on public.admins for select to authenticated using ((select public.is_admin()));
create policy admins_write on public.admins for insert to authenticated with check ((select public.is_admin()));
create policy admins_delete on public.admins for delete to authenticated using ((select public.is_admin()));

-- rate_limits: no policies (service role / definer functions only).

-- Students may not touch bookings directly even if a policy is added by mistake.
revoke insert, update, delete on public.bookings from authenticated;
revoke all on public.rate_limits from authenticated;
