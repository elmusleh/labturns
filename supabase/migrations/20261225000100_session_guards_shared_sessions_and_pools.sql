-- 1. Atomic Postgres guard against editing booked session schedules & overlapping turn generation.
-- 2. Shared sessions across linked labs (session_shares, session_series_shares, bookings.booked_via_project_id).
-- 3. Cross-lab shared physical hardware pools (hardware_pools, lab_groups.shared_pool_id).

-- ============================================================================
-- 1. Session schedule concurrency guard & overlap-safe turn generation
-- ============================================================================

create or replace function public.sessions_guard_booked_schedule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.turn_minutes is distinct from old.turn_minutes
     or new.gap_minutes is distinct from old.gap_minutes then
    -- Serialize with concurrent book_turn / book_group / admin_reserve on this session.
    perform pg_advisory_xact_lock(hashtextextended(new.id::text, 1));
    if exists (
      select 1
      from public.bookings b
      join public.turns t on t.id = b.turn_id
      where t.session_id = new.id
        and b.status = 'active'
    ) then
      raise exception 'session_has_bookings' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sessions_guard_booked_schedule() from public, anon, authenticated;

drop trigger if exists sessions_guard_booked_schedule on public.sessions;
create trigger sessions_guard_booked_schedule
  before update on public.sessions
  for each row execute function public.sessions_guard_booked_schedule();

-- Rebuild turns safely: serialize per session and never insert a turn overlapping an existing turn on the same physical unit.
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
      -- Never create overlapping turns on the same physical unit within this session or colliding with an active booking.
      if not exists (
        select 1 from public.turns existing
        where existing.kit_id = v_kit.id
          and existing.starts_at < v_end
          and existing.ends_at > v_start
          and (
            existing.session_id = p_session_id
            or exists (
              select 1 from public.bookings b
              where b.turn_id = existing.id and b.status = 'active'
            )
          )
      ) then
        insert into public.turns (session_id, kit_id, project_id, starts_at, ends_at)
        values (p_session_id, v_kit.id, v_session.project_id, v_start, v_end)
        on conflict (kit_id, starts_at) do nothing;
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
-- 2. Shared sessions across linked labs
-- ============================================================================

create table public.session_shares (
  session_id uuid not null,
  host_project_id uuid not null references public.projects (id) on delete cascade,
  partner_project_id uuid not null references public.projects (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, partner_project_id),
  check (host_project_id <> partner_project_id),
  foreign key (session_id, host_project_id) references public.sessions (id, project_id) on delete cascade
);
create index session_shares_partner_idx on public.session_shares (partner_project_id, session_id);
create index session_shares_host_idx on public.session_shares (host_project_id, session_id);
comment on table public.session_shares is
  'Shares a host lab session (e.g. an optional session) onto a partner lab schedule using the host lab hardware and turns.';

create table public.session_series_shares (
  series_id uuid not null,
  host_project_id uuid not null references public.projects (id) on delete cascade,
  partner_project_id uuid not null references public.projects (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (series_id, partner_project_id),
  check (host_project_id <> partner_project_id),
  foreign key (series_id, host_project_id) references public.session_series (id, project_id) on delete cascade
);
create index session_series_shares_partner_idx on public.session_series_shares (partner_project_id, series_id);
comment on table public.session_series_shares is
  'Partner labs automatically added to session_shares whenever a recurring series materializes new sessions.';

alter table public.bookings
  add column booked_via_project_id uuid references public.projects (id) on delete set null;
create index bookings_via_project_idx on public.bookings (booked_via_project_id, status)
  where booked_via_project_id is not null;
comment on column public.bookings.booked_via_project_id is
  'NULL for same-lab bookings; set to the partner project_id when a student books a shared session from a partner lab.';

-- ============================================================================
-- 3. Cross-lab shared physical hardware pools
-- ============================================================================

create table public.hardware_pools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  total_units smallint not null check (total_units between 1 and 200),
  created_by text not null,
  created_at timestamptz not null default now()
);
comment on table public.hardware_pools is
  'Shared physical hardware capacity pool across multiple labs to prevent cross-lab double-booking during overlapping sessions.';

alter table public.lab_groups
  add column shared_pool_id uuid references public.hardware_pools (id) on delete set null;
create index lab_groups_shared_pool_idx on public.lab_groups (shared_pool_id)
  where shared_pool_id is not null;

-- ============================================================================
-- 4. Security helpers & RLS policies for shared sessions and hardware pools
-- ============================================================================

create or replace function public.can_read_shared_session(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.session_shares sh
    join public.projects hp on hp.id = sh.host_project_id
    where sh.session_id = p_session_id
      and hp.status not in ('draft', 'archived')
      and public.can_read_project_schedule(sh.partner_project_id)
  );
$$;
revoke all on function public.can_read_shared_session(uuid) from public;
grant execute on function public.can_read_shared_session(uuid) to anon, authenticated, service_role;

create or replace function public.can_read_shared_project(p_host_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.session_shares sh
    join public.projects hp on hp.id = sh.host_project_id
    where sh.host_project_id = p_host_project_id
      and hp.status not in ('draft', 'archived')
      and public.can_read_project_schedule(sh.partner_project_id)
  );
$$;
revoke all on function public.can_read_shared_project(uuid) from public;
grant execute on function public.can_read_shared_project(uuid) to anon, authenticated, service_role;

create or replace function public.is_shared_session_partner_admin(p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.session_shares sh
    where sh.session_id = p_session_id
      and public.is_project_admin(sh.partner_project_id)
  );
$$;
revoke all on function public.is_shared_session_partner_admin(uuid) from public;
grant execute on function public.is_shared_session_partner_admin(uuid) to authenticated, service_role;

create or replace function public.is_booking_shared_admin(p_booking_id uuid)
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
    where b.id = p_booking_id
      and (
        public.is_project_admin(b.project_id)
        or (b.booked_via_project_id is not null and public.is_project_admin(b.booked_via_project_id))
        or public.is_shared_session_partner_admin(t.session_id)
      )
  );
$$;
revoke all on function public.is_booking_shared_admin(uuid) from public;
grant execute on function public.is_booking_shared_admin(uuid) to authenticated, service_role;

-- RLS on new tables
alter table public.session_shares enable row level security;
revoke all on public.session_shares from anon;
create policy session_shares_read on public.session_shares for select to authenticated
  using (
    public.can_read_project_schedule(partner_project_id)
    or public.is_project_admin(host_project_id)
    or public.is_project_admin(partner_project_id)
  );
create policy session_shares_write on public.session_shares for insert to authenticated
  with check (
    public.is_project_admin(host_project_id)
    and public.is_project_admin(partner_project_id)
  );
create policy session_shares_delete on public.session_shares for delete to authenticated
  using (
    public.is_project_admin(host_project_id)
    or public.is_project_admin(partner_project_id)
  );

alter table public.session_series_shares enable row level security;
revoke all on public.session_series_shares from anon;
create policy session_series_shares_read on public.session_series_shares for select to authenticated
  using (
    public.is_project_admin(host_project_id)
    or public.is_project_admin(partner_project_id)
  );
create policy session_series_shares_write on public.session_series_shares for insert to authenticated
  with check (
    public.is_project_admin(host_project_id)
    and public.is_project_admin(partner_project_id)
  );
create policy session_series_shares_delete on public.session_series_shares for delete to authenticated
  using (
    public.is_project_admin(host_project_id)
    or public.is_project_admin(partner_project_id)
  );

alter table public.hardware_pools enable row level security;
revoke all on public.hardware_pools from anon;
revoke insert, update, delete on public.hardware_pools from authenticated;
create policy hardware_pools_read on public.hardware_pools for select to authenticated
  using (
    exists (
      select 1
      from public.lab_groups g
      where g.shared_pool_id = id
        and (public.is_project_admin(g.project_id) or public.can_read_project_schedule(g.project_id))
    )
  );

-- Extend existing SELECT policies so partner students & admins can read shared sessions/turns/hardware/bookings cleanly.
drop policy if exists sessions_read on public.sessions;
create policy sessions_read on public.sessions for select to authenticated
  using (public.can_read_project_schedule(project_id) or public.can_read_shared_session(id));

drop policy if exists turns_read on public.turns;
create policy turns_read on public.turns for select to authenticated
  using (public.can_read_project_schedule(project_id) or public.can_read_shared_session(session_id));

drop policy if exists kits_read on public.kits;
create policy kits_read on public.kits for select to authenticated
  using (public.can_read_project_schedule(project_id) or public.can_read_shared_project(project_id));

drop policy if exists lab_groups_read on public.lab_groups;
create policy lab_groups_read on public.lab_groups for select to authenticated
  using (public.can_read_project_schedule(project_id) or public.can_read_shared_project(project_id));

drop policy if exists bookings_own on public.bookings;
create policy bookings_own on public.bookings for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_project_admin(project_id)
    or (booked_via_project_id is not null and public.is_project_admin(booked_via_project_id))
    or public.is_booking_member(id)
    or exists (
      select 1 from public.turns t
      where t.id = turn_id and public.is_shared_session_partner_admin(t.session_id)
    )
  );

drop policy if exists booking_members_read on public.booking_members;
create policy booking_members_read on public.booking_members for select to authenticated
  using (
    user_id = (select auth.uid())
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    or public.is_project_admin(project_id)
    or public.is_booking_owner(booking_id)
    or public.is_booking_member(booking_id)
    or public.is_booking_shared_admin(booking_id)
  );

drop policy if exists waitlist_own_insert on public.waitlist;
create policy waitlist_own_insert on public.waitlist for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      public.can_participate_in_project(project_id)
      or (
        session_id is not null
        and exists (
          select 1 from public.session_shares sh
          where sh.session_id = waitlist.session_id
            and public.can_participate_in_project(sh.partner_project_id)
        )
      )
    )
  );

-- ============================================================================
-- 5. Shared hardware pool helpers & admin RPCs
-- ============================================================================

create or replace function public._check_shared_pool_capacity(
  p_lab_group_id uuid,
  p_turn_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pool_id uuid;
  v_total int;
  v_used int;
begin
  select g.shared_pool_id into v_pool_id
  from public.lab_groups g
  where g.id = p_lab_group_id;

  if v_pool_id is null then
    return;
  end if;

  -- Serialize all bookings touching this physical hardware pool across every linked lab.
  perform pg_advisory_xact_lock(hashtextextended('pool:' || v_pool_id::text, 3));

  -- Joining a turn that already holds an active booking does not consume an additional physical unit.
  if exists (
    select 1 from public.bookings b
    where b.turn_id = p_turn_id and b.status = 'active'
  ) then
    return;
  end if;

  select hp.total_units::int into v_total
  from public.hardware_pools hp
  where hp.id = v_pool_id;
  if not found then
    return;
  end if;

  select count(distinct t.id)::int into v_used
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  where g.shared_pool_id = v_pool_id
    and not se.cancelled
    and t.starts_at < p_ends_at
    and t.ends_at > p_starts_at
    and exists (
      select 1 from public.bookings b
      where b.turn_id = t.id and b.status = 'active'
    );

  if v_used + 1 > v_total then
    raise exception 'shared_hardware_unavailable' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public._check_shared_pool_capacity(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public._pool_free_units(
  p_lab_group_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when g0.shared_pool_id is null then null
    else greatest(
      hp.total_units::int - (
        select count(distinct t.id)::int
        from public.turns t
        join public.kits k on k.id = t.kit_id
        join public.lab_groups g on g.id = k.lab_group_id
        join public.sessions se on se.id = t.session_id
        where g.shared_pool_id = g0.shared_pool_id
          and not se.cancelled
          and t.starts_at < p_ends_at
          and t.ends_at > p_starts_at
          and exists (
            select 1 from public.bookings b
            where b.turn_id = t.id and b.status = 'active'
          )
      ),
      0
    )
  end
  from public.lab_groups g0
  left join public.hardware_pools hp on hp.id = g0.shared_pool_id
  where g0.id = p_lab_group_id;
$$;
revoke all on function public._pool_free_units(uuid, timestamptz, timestamptz) from public, anon, authenticated;

create or replace function public.link_hardware_groups(
  p_group_a uuid,
  p_group_b uuid,
  p_total_units int default null,
  p_pool_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_a record;
  v_b record;
  v_pool_id uuid;
  v_name text;
  v_total int;
  v_avail_a int;
  v_avail_b int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select g.id, g.project_id, g.name, g.shared_pool_id into v_a from public.lab_groups g where g.id = p_group_a for update;
  select g.id, g.project_id, g.name, g.shared_pool_id into v_b from public.lab_groups g where g.id = p_group_b for update;
  if v_a.id is null or v_b.id is null or v_a.project_id = v_b.project_id then
    raise exception 'invalid_hardware_pool' using errcode = 'P0001';
  end if;

  perform public._require_project_admin(v_a.project_id);
  perform public._require_project_admin(v_b.project_id);

  select count(*)::int into v_avail_a from public.kits k where k.lab_group_id = v_a.id and k.available;
  select count(*)::int into v_avail_b from public.kits k where k.lab_group_id = v_b.id and k.available;

  v_total := coalesce(p_total_units, greatest(1, least(greatest(v_avail_a, 1), greatest(v_avail_b, 1))));
  if v_total < 1 or v_total > 200 then
    raise exception 'invalid_hardware_pool' using errcode = 'P0001';
  end if;
  v_name := left(btrim(coalesce(nullif(btrim(coalesce(p_pool_name, '')), ''), split_part(v_a.name, ' · ', 1))), 80);

  v_pool_id := coalesce(v_a.shared_pool_id, v_b.shared_pool_id);
  if v_pool_id is null then
    insert into public.hardware_pools (name, total_units, created_by)
    values (v_name, v_total, v_email)
    returning id into v_pool_id;
  else
    update public.hardware_pools
    set total_units = coalesce(p_total_units, total_units),
        name = coalesce(nullif(btrim(coalesce(p_pool_name, '')), ''), name)
    where id = v_pool_id;
    -- If both groups belonged to two different pools, merge pool B into pool A.
    if v_a.shared_pool_id is not null and v_b.shared_pool_id is not null and v_a.shared_pool_id <> v_b.shared_pool_id then
      update public.lab_groups set shared_pool_id = v_pool_id where shared_pool_id = v_b.shared_pool_id;
      delete from public.hardware_pools where id = v_b.shared_pool_id;
    end if;
  end if;

  update public.lab_groups set shared_pool_id = v_pool_id where id in (v_a.id, v_b.id);
  return v_pool_id;
end;
$$;
revoke all on function public.link_hardware_groups(uuid, uuid, int, text) from public;
grant execute on function public.link_hardware_groups(uuid, uuid, int, text) to authenticated, service_role;

create or replace function public.update_hardware_pool(
  p_pool_id uuid,
  p_name text,
  p_total_units int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name text := left(btrim(coalesce(p_name, '')), 80);
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if v_clean_name = '' or p_total_units is null or p_total_units < 1 or p_total_units > 200 then
    raise exception 'invalid_hardware_pool' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.lab_groups g
    where g.shared_pool_id = p_pool_id and public.is_project_admin(g.project_id)
  ) then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;

  update public.hardware_pools
  set name = v_clean_name, total_units = p_total_units
  where id = p_pool_id;
end;
$$;
revoke all on function public.update_hardware_pool(uuid, text, int) from public;
grant execute on function public.update_hardware_pool(uuid, text, int) to authenticated, service_role;

create or replace function public.unlink_hardware_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_g record;
  v_remaining int;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  select g.id, g.project_id, g.shared_pool_id into v_g
  from public.lab_groups g where g.id = p_group_id for update;
  if not found then
    return;
  end if;
  perform public._require_project_admin(v_g.project_id);
  if v_g.shared_pool_id is null then
    return;
  end if;

  update public.lab_groups set shared_pool_id = null where id = v_g.id;

  select count(*)::int into v_remaining
  from public.lab_groups g where g.shared_pool_id = v_g.shared_pool_id;
  if v_remaining < 2 then
    update public.lab_groups set shared_pool_id = null where shared_pool_id = v_g.shared_pool_id;
    delete from public.hardware_pools where id = v_g.shared_pool_id;
  end if;
end;
$$;
revoke all on function public.unlink_hardware_group(uuid) from public;
grant execute on function public.unlink_hardware_group(uuid) to authenticated, service_role;

-- ============================================================================
-- 6. public_schedule: include shared sessions + cross-lab pool availability
-- ============================================================================

drop function if exists public.public_schedule(uuid, timestamptz, timestamptz);

create function public.public_schedule(
  p_project_id uuid,
  p_from timestamptz default date_trunc('day', now()),
  p_to timestamptz default date_trunc('day', now()) + interval '14 days'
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
  host_project_id uuid,
  host_project_label text,
  pool_free_units int
)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         g.seats_per_turn::int,
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title,
         g.booking_mode, g.max_team_size::int,
         t.project_id as host_project_id,
         case
           when t.project_id <> p_project_id then coalesce(nullif(btrim(hp.course_code), ''), hp.course_name)
           else null
         end as host_project_label,
         public._pool_free_units(g.id, t.starts_at, t.ends_at) as pool_free_units
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  join public.projects hp on hp.id = t.project_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where public.can_read_project_schedule(p_project_id)
    and not se.cancelled
    and (
      t.project_id = p_project_id
      or (
        hp.status not in ('draft', 'archived')
        and exists (
          select 1 from public.session_shares sh
          where sh.session_id = se.id
            and sh.partner_project_id = p_project_id
        )
      )
    )
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;
revoke all on function public.public_schedule(uuid, timestamptz, timestamptz) from public;
grant execute on function public.public_schedule(uuid, timestamptz, timestamptz) to anon, authenticated, service_role;

-- ============================================================================
-- 7. Booking RPCs: shared session support, concurrency lock, & pool capacity
-- ============================================================================

drop function if exists public.book_turn(uuid, uuid, text, int, boolean);

create function public.book_turn(
  p_turn_id uuid,
  p_lab_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_via_project_id uuid default null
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
  v_booking_project_id uuid;
  v_via_project_id uuid := null;
  v_cap int;
  v_load record;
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

  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select t.id, t.session_id, t.project_id, t.starts_at, t.ends_at, k.available, k.lab_group_id,
         g.booking_mode, g.shared_pool_id, se.cancelled, hp.status as host_status
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  join public.projects hp on hp.id = t.project_id
  where t.id = p_turn_id
  for update of t;

  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;

  -- Serialize with session schedule edits on this session.
  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text, 1));

  -- Determine whether caller is booking directly in the host lab or via a shared partner lab.
  if p_via_project_id is not null and p_via_project_id <> v_turn.project_id then
    if v_turn.host_status in ('draft', 'archived') then
      raise exception 'project_closed' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from public.session_shares sh
      where sh.session_id = v_turn.session_id
        and sh.partner_project_id = p_via_project_id
    ) then
      raise exception 'turn_not_found' using errcode = 'P0001';
    end if;
    v_booking_project_id := p_via_project_id;
    v_via_project_id := p_via_project_id;
  else
    v_booking_project_id := v_turn.project_id;
    v_via_project_id := null;
  end if;

  perform public._require_bookable(v_booking_project_id);
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.booking_window_days,
         p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_window, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_booking_project_id;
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

  -- Resolve fixed lab team in the student's active lab (host or partner).
  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_booking_project_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;

    if v_team_id is not null then
      update public.project_team_members
      set user_id = v_uid
      where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' and v_turn.booking_mode = 'team_unit' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

  -- Teams only change booking rules on per-team hardware; elsewhere they are labels.
  v_team_enforced := v_team_id is not null and v_turn.booking_mode = 'team_unit';

  -- Overall upcoming booking cap within the student's lab (including shared sessions booked via this lab).
  if v_limit is not null and (
    select count(*) from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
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
    if v_team_enforced then
      raise exception 'team_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  -- Per-hardware upcoming booking cap (matches same lab_group or same shared hardware pool).
  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    join public.lab_groups g on g.id = k.lab_group_id
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
      and (
        k.lab_group_id = v_turn.lab_group_id
        or (v_turn.shared_pool_id is not null and g.shared_pool_id = v_turn.shared_pool_id)
      )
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
    if v_team_enforced then
      raise exception 'team_hardware_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  -- Prevent overlapping bookings for caller (and for their team if in a team) across ALL labs.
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

  select * into v_load from public._turn_load(p_turn_id);
  if v_load.closed then raise exception 'turn_closed' using errcode = 'P0001'; end if;
  if v_load.taken + v_seats > v_cap then raise exception 'not_enough_seats' using errcode = 'P0001'; end if;

  -- Cross-lab shared physical hardware pool check (no-op if not linked to a pool).
  perform public._check_shared_pool_capacity(v_turn.lab_group_id, p_turn_id, v_turn.starts_at, v_turn.ends_at);

  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, v_seats);
  perform public._assign_letter(p_turn_id);

  insert into public.bookings (turn_id, project_id, booked_via_project_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (p_turn_id, v_turn.project_id, v_via_project_id, p_lab_id, v_uid, p_kind, v_seats, true, v_team_id)
  returning id into v_id;

  -- Auto-lock the team on first booking (when enabled) and attach teammates to booking_members.
  if v_team_enforced then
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
revoke all on function public.book_turn(uuid, uuid, text, int, boolean, uuid) from public;
grant execute on function public.book_turn(uuid, uuid, text, int, boolean, uuid) to authenticated, service_role;

drop function if exists public.book_group(uuid, timestamptz, text, uuid, text, int, boolean);

create function public.book_group(
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_via_project_id uuid default null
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

  -- One letter decision per session at a time.
  perform pg_advisory_xact_lock(hashtextextended(p_session_id::text, 1));

  -- Existing group at this time: allow joining even if unit count changed later.
  select t.id, k.lab_group_id into v_turn
  from public.turns t join public.kits k on k.id = t.kit_id
  where t.session_id = p_session_id and t.starts_at = p_starts_at and t.letter = p_letter;

  if found then
    if v_turn.lab_group_id <> p_group_id then
      raise exception 'group_other_hardware' using errcode = 'P0001';
    end if;
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_via_project_id);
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
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_via_project_id);
end;
$_$;
revoke all on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) from public;
grant execute on function public.book_group(uuid, timestamptz, text, uuid, text, int, boolean, uuid) to authenticated, service_role;

drop function if exists public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid);

create function public.book_group_selected(
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_kind text,
  p_seats int default 1,
  p_open boolean default true,
  p_kit_id uuid default null,
  p_via_project_id uuid default null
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
    return public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, p_kind, p_seats, p_open, p_via_project_id);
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
    return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_via_project_id);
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
  where t.session_id = p_session_id
    and t.starts_at = p_starts_at
    and t.kit_id = p_kit_id
    and t.letter is null
    and not exists (select 1 from public.bookings b where b.turn_id = t.id and b.status = 'active')
  for update of t;
  if not found then
    raise exception 'specific_unit_unavailable' using errcode = 'P0001';
  end if;

  update public.turns set letter = p_letter where id = v_turn.id;
  return public.book_turn(v_turn.id, null, p_kind, p_seats, p_open, p_via_project_id);
end;
$_$;
revoke all on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) from public;
grant execute on function public.book_group_selected(uuid, timestamptz, text, uuid, text, int, boolean, uuid, uuid) to authenticated, service_role;

drop function if exists public.move_booking(uuid, uuid, timestamptz, text, uuid);

create function public.move_booking(
  p_booking_id uuid,
  p_session_id uuid,
  p_starts_at timestamptz,
  p_letter text,
  p_group_id uuid,
  p_via_project_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_context_project_id uuid;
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

  v_context_project_id := coalesce(p_via_project_id, v_b.booked_via_project_id, v_b.project_id);
  if not exists (
    select 1 from public.sessions s
    where s.id = p_session_id
      and (
        s.project_id = v_context_project_id
        or exists (
          select 1 from public.session_shares sh
          where sh.session_id = s.id and sh.partner_project_id = v_context_project_id
        )
      )
  ) then
    raise exception 'group_not_found' using errcode = 'P0001';
  end if;

  select t.ends_at into v_end from public.turns t where t.id = v_b.turn_id;
  if v_end <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;

  select g.booking_mode, g.max_team_size, g.seats_per_turn into v_target
  from public.lab_groups g where g.id = p_group_id;

  v_move_seats := case
    when found and v_target.booking_mode in ('solo', 'team_unit') then 1
    when found then least(v_b.seats, v_target.seats_per_turn)
    else v_b.seats
  end;
  v_move_kind := case when v_move_seats > 1 then 'team' else 'solo' end;

  update public.bookings
  set status = 'cancelled', cancelled_at = now(), cancel_reason = 'user'
  where id = p_booking_id;

  v_new_id := public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_move_kind, v_move_seats, true, v_context_project_id);

  if found and v_target.booking_mode = 'team_unit' then
    select nb.project_id, t.starts_at, t.ends_at into v_new_turn
    from public.bookings nb
    join public.turns t on t.id = nb.turn_id
    where nb.id = v_new_id;

    insert into public.booking_members (booking_id, project_id, email, user_id)
    select v_new_id, v_new_turn.project_id, bm.email, bm.user_id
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
revoke all on function public.move_booking(uuid, uuid, timestamptz, text, uuid, uuid) from public;
grant execute on function public.move_booking(uuid, uuid, timestamptz, text, uuid, uuid) to authenticated, service_role;

-- Update admin_reserve, admin_move_booking, cancel_booking, add_booking_member, join_booking_team, claim_seat
create or replace function public.admin_reserve(
  p_turn_id uuid,
  p_lab_id uuid,
  p_seats int,
  p_open boolean,
  p_note text
)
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
  select t.id, t.project_id, t.session_id, t.starts_at, t.ends_at, k.lab_group_id, k.available, se.cancelled
    into v_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.sessions se on se.id = t.session_id
  where t.id = p_turn_id for update of t;
  if not found then raise exception 'turn_not_found' using errcode = 'P0001'; end if;
  if not public.is_project_admin(v_turn.project_id) and not public.is_shared_session_partner_admin(v_turn.session_id) then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_turn.session_id::text, 1));
  if v_turn.cancelled then raise exception 'session_cancelled' using errcode = 'P0001'; end if;
  if not v_turn.available then raise exception 'kit_unavailable' using errcode = 'P0001'; end if;
  if v_turn.ends_at <= now() then raise exception 'turn_ended' using errcode = 'P0001'; end if;
  if p_lab_id is not null and not exists (select 1 from public.labs l where l.id = p_lab_id and l.lab_group_id = v_turn.lab_group_id) then
    raise exception 'lab_mismatch' using errcode = 'P0001';
  end if;
  v_cap := public._group_capacity(v_turn.lab_group_id);
  select * into v_load from public._turn_load(p_turn_id);
  if p_seats < 1 or v_load.taken + p_seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;
  perform public._check_shared_pool_capacity(v_turn.lab_group_id, p_turn_id, v_turn.starts_at, v_turn.ends_at);
  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, p_seats);
  perform public._assign_letter(p_turn_id);
  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, v_turn.project_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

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
  v_cap int;
  v_load record;
  v_new_letter text;
begin
  select * into v_src from public.bookings where id = p_booking_id for update;
  if not found or v_src.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  if v_src.turn_id = p_target_turn_id then
    raise exception 'same_group' using errcode = 'P0001';
  end if;

  perform 1 from public.turns where id in (v_src.turn_id, p_target_turn_id) order by id for update;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.lab_group_id
    into v_old_turn
  from public.turns t
  join public.kits k on k.id = t.kit_id
  where t.id = v_src.turn_id;

  if not public.is_project_admin(v_src.project_id)
     and not (v_src.booked_via_project_id is not null and public.is_project_admin(v_src.booked_via_project_id))
     and not public.is_shared_session_partner_admin(v_old_turn.session_id) then
    raise exception 'admin_only' using errcode = 'P0001';
  end if;

  select t.id, t.session_id, t.starts_at, t.ends_at, t.letter, k.available, k.lab_group_id, se.cancelled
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

  v_cap := public._group_capacity(v_new_turn.lab_group_id);
  select * into v_load from public._turn_load(p_target_turn_id);
  if v_load.taken + v_src.seats > v_cap then
    raise exception 'not_enough_seats' using errcode = 'P0001';
  end if;

  -- If moving onto an empty bench while the old bench still has other active bookings, this consumes an additional pool unit.
  if v_load.taken = 0 and exists (
    select 1 from public.bookings b where b.turn_id = v_old_turn.id and b.id <> p_booking_id and b.status = 'active'
  ) then
    perform public._check_shared_pool_capacity(v_new_turn.lab_group_id, p_target_turn_id, v_new_turn.starts_at, v_new_turn.ends_at);
  end if;

  perform public._assign_letter(p_target_turn_id);

  update public.bookings
  set turn_id = p_target_turn_id
  where id = p_booking_id;

  if not exists (
    select 1 from public.bookings where turn_id = v_old_turn.id and status = 'active'
  ) then
    update public.turns set letter = null where id = v_old_turn.id;
  end if;

  select t.letter into v_new_letter from public.turns t where t.id = p_target_turn_id;
  return query select v_old_turn.letter, v_new_letter;
end;
$$;

create or replace function public.cancel_booking(p_booking_id uuid)
returns table (lab_id uuid, session_id uuid, turn_starts_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_session_id uuid;
begin
  select * into v_b from public.bookings where id = p_booking_id for update;
  if not found or v_b.status <> 'active' then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  select t.session_id into v_session_id from public.turns t where t.id = v_b.turn_id;
  if v_b.user_id is distinct from v_uid
     and not public.is_project_admin(v_b.project_id)
     and not (v_b.booked_via_project_id is not null and public.is_project_admin(v_b.booked_via_project_id))
     and not public.is_shared_session_partner_admin(v_session_id) then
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

create or replace function public.add_booking_member(p_booking_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $_$
declare
  v_uid uuid := auth.uid();
  v_b public.bookings%rowtype;
  v_booking_project_id uuid;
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

  v_booking_project_id := coalesce(v_b.booked_via_project_id, v_b.project_id);
  v_is_admin := public.is_project_admin(v_b.project_id)
    or (v_b.booked_via_project_id is not null and public.is_project_admin(v_b.booked_via_project_id));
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
    v_err := public._email_allowed_in_project(v_booking_project_id, v_email);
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
$_$;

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
  v_booking_project_id uuid;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid;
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

  v_booking_project_id := coalesce(v_b.booked_via_project_id, v_b.project_id);
  perform public._require_bookable(v_booking_project_id);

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

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_booking_project_id;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_booking_project_id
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
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
      and b.id <> p_booking_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or bm.email = v_email)
        )
        or (v_team_id is not null and b.team_id = v_team_id)
      )
  ) >= v_limit then
    if v_team_id is not null then
      raise exception 'team_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
      and b.id <> p_booking_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or bm.email = v_email)
        )
        or (v_team_id is not null and b.team_id = v_team_id)
      )
  ) >= v_hw_limit then
    if v_team_id is not null then
      raise exception 'team_hardware_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'hardware_booking_limit' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b join public.turns t on t.id = b.turn_id
    where b.status = 'active'
      and b.id <> p_booking_id
      and t.starts_at < v_turn.ends_at and t.ends_at > v_turn.starts_at
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or bm.email = v_email)
        )
      )
  ) then
    raise exception 'overlapping_booking' using errcode = 'P0001';
  end if;

  insert into public.booking_members (booking_id, project_id, email, user_id)
  values (p_booking_id, v_b.project_id, v_email, v_uid)
  returning id into v_id;

  return v_id;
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
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_src public.bookings%rowtype;
  v_booking_project_id uuid;
  v_turn record;
  v_limit int;
  v_hw_limit int;
  v_teams_mode text;
  v_lock_on_book boolean;
  v_team_id uuid;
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

  v_booking_project_id := coalesce(v_src.booked_via_project_id, v_src.project_id);
  perform public._require_bookable(v_booking_project_id);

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

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_booking_project_id;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_booking_project_id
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
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (v_team_id is not null and b.id <> v_src.id and b.team_id = v_team_id)
      )
  ) >= v_limit then
    if v_team_id is not null then
      raise exception 'team_booking_limit' using errcode = 'P0001';
    end if;
    raise exception 'booking_limit' using errcode = 'P0001';
  end if;

  if v_hw_limit is not null and (
    select count(*)
    from public.bookings b
    join public.turns t on t.id = b.turn_id
    join public.kits k on k.id = t.kit_id
    where b.status = 'active'
      and coalesce(b.booked_via_project_id, b.project_id) = v_booking_project_id
      and k.lab_group_id = v_turn.lab_group_id
      and t.ends_at > now()
      and (
        b.user_id = v_uid
        or exists (
          select 1 from public.booking_members bm
          where bm.booking_id = b.id
            and (bm.user_id = v_uid or (v_email <> '' and bm.email = v_email))
        )
        or (v_team_id is not null and b.id <> v_src.id and b.team_id = v_team_id)
      )
  ) >= v_hw_limit then
    if v_team_id is not null then
      raise exception 'team_hardware_booking_limit' using errcode = 'P0001';
    end if;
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
      kind = case when v_src.seats - 1 = 1 then 'solo' else v_src.kind end
  where id = p_booking_id;

  insert into public.bookings (turn_id, project_id, booked_via_project_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (v_src.turn_id, v_src.project_id, v_src.booked_via_project_id, v_src.lab_id, v_uid, 'solo', 1, true, v_team_id)
  returning id into v_new_id;

  return v_new_id;
end;
$$;

-- ============================================================================
-- 8. Home dashboard & GDPR data retention updates for shared bookings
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
          'project_id', coalesce(b.booked_via_project_id, b.project_id),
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
      join public.projects p on p.id = coalesce(b.booked_via_project_id, b.project_id)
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
    delete from public.booking_members bm
    where bm.project_id = v_project.id
       or bm.booking_id in (select b.id from public.bookings b where b.booked_via_project_id = v_project.id);
    delete from public.bookings b where b.project_id = v_project.id or b.booked_via_project_id = v_project.id;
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
    where (b.project_id = v_project.id or b.booked_via_project_id = v_project.id)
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
      and l.status in ('returned', 'declined', 'requested')
      and coalesce(l.returned_at, l.created_at) < v_cutoff;

    delete from public.project_members m
    where m.project_id = v_project.id
      and m.added_at < v_cutoff
      and not exists (select 1 from public.bookings b where (b.project_id = v_project.id or b.booked_via_project_id = v_project.id) and b.user_id = m.user_id)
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
