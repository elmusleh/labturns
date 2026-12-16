-- Audit fixes: Privacy, RLS isolation, team-rule parity, copy-project retention defaults, and function grants.

-- 1. Helper: who may read a project's schedule, hardware, sessions, turns, and staff contacts.
create or replace function public.can_read_project_schedule(p_project_id uuid)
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
      where p.id = p_project_id
        and (p.status <> 'draft' or public.is_project_admin(p.id))
        and (
          not (p.access_mode = 'invite_only' and p.private_schedule)
          or public.is_project_admin(p.id)
          or public.is_project_invited(p.id)
        )
    );
$$;

revoke all on function public.can_read_project_schedule(uuid) from public;
grant execute on function public.can_read_project_schedule(uuid) to service_role, anon, authenticated;

-- 2. Tighten authenticated SELECT policies on kits, lab_groups, labs, sessions, turns.
drop policy if exists kits_read on public.kits;
create policy kits_read on public.kits
  for select to authenticated
  using (public.can_read_project_schedule(project_id));

drop policy if exists lab_groups_read on public.lab_groups;
create policy lab_groups_read on public.lab_groups
  for select to authenticated
  using (public.can_read_project_schedule(project_id));

drop policy if exists labs_read on public.labs;
create policy labs_read on public.labs
  for select to authenticated
  using (public.can_read_project_schedule(project_id));

drop policy if exists sessions_read on public.sessions;
create policy sessions_read on public.sessions
  for select to authenticated
  using (public.can_read_project_schedule(project_id));

drop policy if exists turns_read on public.turns;
create policy turns_read on public.turns
  for select to authenticated
  using (public.can_read_project_schedule(project_id));

-- 3. Gate public_schedule(), availability(), and public_staff_contacts() with can_read_project_schedule().
create or replace function public.public_schedule(
  p_project_id uuid,
  p_from timestamptz default date_trunc('day', now()),
  p_to timestamptz default (date_trunc('day', now()) + interval '14 days')
)
returns table (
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
set search_path = ''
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
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where t.project_id = p_project_id
    and public.can_read_project_schedule(p_project_id)
    and not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

create or replace function public.availability(
  p_lab_id uuid,
  p_from timestamptz default now(),
  p_to timestamptz default (now() + interval '60 days')
)
returns table (
  turn_id uuid,
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  kit_id uuid,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total integer,
  seats_taken integer,
  closed boolean,
  my_booking_id uuid,
  my_kind text,
  my_seats integer,
  my_open boolean,
  my_lab_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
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
    and public.can_read_project_schedule((select project_id from lab))
    and k.lab_group_id = (select lab_group_id from lab)
    and t.project_id = (select project_id from lab)
    and not se.cancelled
    and t.ends_at > p_from
    and t.starts_at < p_to
  order by t.starts_at, k.label;
$$;

create or replace function public.public_staff_contacts(p_project_id uuid)
returns table (email text, title text, room text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.email, s.title, s.room
  from public.project_staff s
  where s.project_id = p_project_id
    and s.show_on_contact
    and public.can_read_project_schedule(p_project_id)
  order by s.title nulls last, s.email;
$$;

-- 4. Shared team booking visibility: allow listed teammates to read sibling booking_members & booker email.
drop policy if exists booking_members_read on public.booking_members;
create policy booking_members_read on public.booking_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    or public.is_project_admin(project_id)
    or public.is_booking_owner(booking_id)
    or public.is_booking_member(booking_id)
  );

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
      or public.is_project_admin(b.project_id)
    )
  limit 1;
$$;

revoke all on function public.booking_owner_email(uuid) from public;
grant execute on function public.booking_owner_email(uuid) to service_role, authenticated;

-- 5. Tighten kit_loans policies (participation + open + available kit; allow borrower_email read).
drop policy if exists kit_loans_own_read on public.kit_loans;
create policy kit_loans_own_read on public.kit_loans
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or lower(borrower_email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  );

drop policy if exists kit_loans_own_request on public.kit_loans;
create policy kit_loans_own_request on public.kit_loans
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and status = 'requested'
    and approved_at is null
    and returned_at is null
    and staff_note is null
    and borrower_email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    and public.can_participate_in_project(project_id)
    and exists (
      select 1 from public.projects p
      where p.id = kit_loans.project_id
        and p.status = 'open'
        and p.borrowing_enabled = true
    )
    and exists (
      select 1 from public.kits k
      where k.id = kit_loans.kit_id
        and k.project_id = kit_loans.project_id
        and k.available = true
    )
  );

-- 6. Tighten walkin_own_insert to match waitlist_own_insert.
drop policy if exists walkin_own_insert on public.walkin_done;
create policy walkin_own_insert on public.walkin_done
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.can_participate_in_project(project_id)
  );

-- 7. keep_one_staff(): allow removing last staff row on archived projects (e.g. during account deletion).
create or replace function public.keep_one_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A deleted or archived project does not block removing its staff; otherwise one admin must remain.
  if exists (select 1 from public.projects p where p.id = old.project_id and p.status <> 'archived')
     and not exists (select 1 from public.project_staff s where s.project_id = old.project_id) then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

-- 8. create_project(p_copy_from): reset retention & term dates so copied past labs aren't immediately purged.
create or replace function public.create_project(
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
    raise exception 'not_authenticated' using errcode = '42501';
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
      and column_name not in (
        'id', 'project_slug', 'previous_project_slugs', 'course_name', 'course_code', 'term_label',
        'status', 'is_default', 'created_at', 'created_by', 'purged_at', 'updated_at',
        'coordinator_email', 'contact_note',
        'capacity_alert_sent_at', 'purge_warning_sent_for',
        'delete_after', 'delete_project_after', 'last_regular_day', 'submission_date'
      );
    execute format(
      'insert into public.projects (
         id, project_slug, course_name, course_code, term_label, status, created_by,
         coordinator_email, contact_note, delete_after, delete_project_after, last_regular_day, submission_date, %1$s
       )
       select $1, $2, $3, $4, $5, %2$L, $6, $6, null,
              (current_date + interval ''6 months'')::date,
              (current_date + interval ''9 months'')::date,
              null, null, %1$s
       from public.projects where id = $7',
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

-- 9. validate_included_group_ids(): enforce search_path = ''.
create or replace function public.validate_included_group_ids()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.included_group_ids is not null and cardinality(new.included_group_ids) > 0 then
    if exists (
      select 1
      from unnest(new.included_group_ids) as g(id)
      where not exists (
        select 1
        from public.lab_groups lg
        where lg.id = g.id and lg.project_id = new.project_id
      )
    ) then
      raise exception 'included_group_ids must belong to this project'
        using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

-- 10. claim_seat() & join_booking_team(): enforce project_teams rules (teams_mode, team caps, lock_on_book).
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

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_src.project_id;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_src.project_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;

    if v_team_id is not null then
      update public.project_team_members
      set user_id = v_uid
      where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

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
        or (
          v_team_id is not null and b.id <> v_src.id and (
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
        or (
          v_team_id is not null and b.id <> v_src.id and (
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

  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join, team_id)
  values (v_src.turn_id, v_src.project_id, v_src.lab_id, v_uid, 'solo', 1, true, v_team_id)
  returning id into v_new_id;

  if v_team_id is not null and v_lock_on_book then
    update public.project_teams set locked = true where id = v_team_id and not locked;
  end if;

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

  select p.max_upcoming_bookings, p.max_bookings_per_hardware, p.teams_mode, p.teams_lock_on_book
    into v_limit, v_hw_limit, v_teams_mode, v_lock_on_book
  from public.projects p where p.id = v_b.project_id;

  if coalesce(v_teams_mode, 'off') <> 'off' then
    select m.team_id into v_team_id
    from public.project_team_members m
    where m.project_id = v_b.project_id
      and (m.user_id = v_uid or (v_email <> '' and m.email = v_email))
    limit 1;

    if v_team_id is not null then
      update public.project_team_members
      set user_id = v_uid
      where team_id = v_team_id and email = v_email and user_id is null;
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_team_id::text, 2));
    elsif v_teams_mode = 'required' then
      raise exception 'team_required' using errcode = 'P0001';
    end if;
  end if;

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
        or (
          v_team_id is not null and b.id <> v_b.id and (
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
        or (
          v_team_id is not null and b.id <> v_b.id and (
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

  if v_team_id is not null and v_lock_on_book then
    update public.project_teams set locked = true where id = v_team_id and not locked;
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

-- 11. move_booking(): clamp seats to 1 for solo/team_unit destinations and skip conflicting teammates.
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

  v_new_id := public.book_group(p_session_id, p_starts_at, p_letter, p_group_id, v_move_kind, v_move_seats, true);

  -- Carry over teammates if the destination hardware is team_unit and the teammate has no overlapping active booking.
  if found and v_target.booking_mode = 'team_unit' then
    select t.starts_at, t.ends_at into v_new_turn
    from public.bookings nb
    join public.turns t on t.id = nb.turn_id
    where nb.id = v_new_id;

    insert into public.booking_members (booking_id, project_id, email, user_id)
    select v_new_id, bm.project_id, bm.email, bm.user_id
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

-- 12. add_project_team_member(): reuse _email_allowed_in_project() for strict email/alias/staff validation.
create or replace function public.add_project_team_member(p_team_id uuid, p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  select p.teams_mode, p.teams_max_size
    into v_mode, v_max_size
  from public.projects p where p.id = v_team.project_id;

  if v_is_admin then
    -- Admins still require a valid, non-alias email format, but can bypass domain/invite restrictions.
    if v_target_email = '' or v_target_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'invalid_email' using errcode = 'P0001';
    end if;
    if position('+' in split_part(v_target_email, '@', 1)) > 0 then
      raise exception 'email_alias_not_allowed' using errcode = 'P0001';
    end if;
  else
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
    v_err := public._email_allowed_in_project(v_team.project_id, v_target_email);
    if v_err is not null then
      raise exception '%', v_err using errcode = 'P0001';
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

-- 13. admin_reserve(): verify session is not cancelled, kit is available, turn hasn't ended, and room cap holds.
create or replace function public.admin_reserve(
  p_turn_id uuid,
  p_lab_id uuid,
  p_seats integer,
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
  perform public._require_project_admin(v_turn.project_id);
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
  perform public._room_check(v_turn.session_id, v_turn.starts_at, v_turn.ends_at, p_seats);
  perform public._assign_letter(p_turn_id);
  insert into public.bookings (turn_id, project_id, lab_id, user_id, kind, seats, open_to_join, admin_note)
  values (p_turn_id, v_turn.project_id, p_lab_id, null, 'reserved', p_seats, p_open, nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end;
$$;

-- 14. purge_personal_data(): also expire old unapproved 'requested' kit_loans in rolling mode.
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

-- 15. Defense-in-depth: REVOKE PUBLIC on team RPCs and trigger functions.
revoke all on function public.add_project_team_member(uuid, text) from public;
grant execute on function public.add_project_team_member(uuid, text) to service_role, authenticated;

revoke all on function public.create_my_team(uuid, text, boolean) from public;
grant execute on function public.create_my_team(uuid, text, boolean) to service_role, authenticated;

revoke all on function public.is_project_team_member(uuid) from public;
grant execute on function public.is_project_team_member(uuid) to service_role, authenticated;

revoke all on function public.join_open_project_team(uuid, uuid) from public;
grant execute on function public.join_open_project_team(uuid, uuid) to service_role, authenticated;

revoke all on function public.join_project_team(uuid, text) from public;
grant execute on function public.join_project_team(uuid, text) to service_role, authenticated;

revoke all on function public.public_open_teams(uuid) from public;
grant execute on function public.public_open_teams(uuid) to service_role, authenticated;

revoke all on function public.public_project_teams(uuid) from public;
grant execute on function public.public_project_teams(uuid) to service_role, authenticated;

revoke all on function public.remove_project_team_member(uuid, uuid) from public;
grant execute on function public.remove_project_team_member(uuid, uuid) to service_role, authenticated;

revoke all on function public.rename_project_team(uuid, text) from public;
grant execute on function public.rename_project_team(uuid, text) to service_role, authenticated;

revoke all on function public.set_project_team_open(uuid, boolean) from public;
grant execute on function public.set_project_team_open(uuid, boolean) to service_role, authenticated;

revoke all on function public.keep_one_staff() from public;
grant execute on function public.keep_one_staff() to service_role;

revoke all on function public.validate_included_group_ids() from public;
grant execute on function public.validate_included_group_ids() to service_role;
