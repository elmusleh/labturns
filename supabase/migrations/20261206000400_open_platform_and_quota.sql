-- Broad public use:
-- 1. Allow any valid email address to sign up on the platform (per-lab allowed_domains
--    enforces who can book/waitlist in each lab; empty allowed_domains = open to any email).
-- 2. Default new labs created from scratch to open access (allowed_domains = '{}') with
--    sensible automatic retention (6 months personal data, 9 months lab deletion) and
--    automatic cleanup of abandoned empty drafts after 30 days.
-- 3. Track daily email quota usage (app + auth + failures) in public.email_usage with
--    atomic threshold detection so platform admins are alerted before hitting SMTP limits.

alter table public.projects
  alter column allowed_domains set default '{}';

-- 1. Platform sign-up: require a valid email address; per-lab access is enforced per project.
--    Self-hosted institutional deployments that set OPEN_SIGNUP=false enforce global domain
--    filtering at the sign-in request layer.
create or replace function public.enforce_allowed_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_domain text := lower(split_part(coalesce(new.email, ''), '@', 2));
begin
  if new.email is null or v_domain = '' or position('.' in v_domain) <= 1 then
    raise exception 'A valid email address is required.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- 2. Per-lab booking & waitlist eligibility: empty allowed_domains means any signed-in email.
create or replace function public.can_participate_in_project(p_project_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_p record;
  v_domain text := lower(split_part(coalesce((select auth.jwt() ->> 'email'), ''), '@', 2));
begin
  if public.is_project_admin(p_project_id) then
    return true;
  end if;
  select p.status, p.allowed_domains into v_p from public.projects p where p.id = p_project_id;
  if not found or v_p.status <> 'open' then
    return false;
  end if;
  if coalesce(cardinality(v_p.allowed_domains), 0) = 0 then
    return v_domain <> '';
  end if;
  return v_domain = any (v_p.allowed_domains);
end;
$$;
revoke execute on function public.can_participate_in_project(uuid) from public, anon;
grant execute on function public.can_participate_in_project(uuid) to authenticated;

create or replace function public._require_bookable(p_project_id uuid)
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
  if coalesce(cardinality(v_p.allowed_domains), 0) > 0 and not (v_domain = any (v_p.allowed_domains)) then
    raise exception 'domain_not_allowed' using errcode = 'P0001';
  end if;
end;
$$;
revoke execute on function public._require_bookable(uuid) from public, anon, authenticated;

-- Enforce the same per-lab domain eligibility on waitlist inserts.
drop policy if exists waitlist_own_insert on public.waitlist;
create policy waitlist_own_insert on public.waitlist for insert to authenticated
  with check (user_id = (select auth.uid()) and public.can_participate_in_project(project_id));

-- 3. New labs created from scratch default to open email access and automatic cleanup dates.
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
as $$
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
$$;
revoke execute on function public.create_project(text, text, text, text, uuid) from public, anon;
grant execute on function public.create_project(text, text, text, text, uuid) to authenticated;

-- 4. Capacity report handles open labs (empty allowed_domains) by counting project participants
--    rather than every user on the platform.
create or replace function public.capacity_report(p_project_id uuid)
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

-- 5. Also clean up abandoned empty drafts after 30 days on scheduled runs so throwaway
--    test labs don't permanently squat on URL slugs.
create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project record;
  v_projects int := 0;
  v_deleted_projects int := 0;
  v_abandoned_drafts int := 0;
  v_users int;
begin
  -- Step 1: purge personal data and archive projects past delete_after.
  for v_project in
    select p.id from public.projects p
    where p.purged_at is null
      and (p_project_id is null or p.id = p_project_id)
      and (p_force or current_date > p.delete_after)
  loop
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    delete from public.project_members m where m.project_id = v_project.id;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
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
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  -- Step 4: keep email_usage tidy (keep last 90 days of daily counters).
  delete from public.email_usage where day < current_date - 90;

  if v_projects = 0 and v_deleted_projects = 0 and v_abandoned_drafts = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format(
    'purged %s project(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
    v_projects, v_deleted_projects, v_abandoned_drafts, v_users
  );
end;
$$;
revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;

-- 6. Daily email usage & quota threshold alerting (service_role only).
create table if not exists public.email_usage (
  day date primary key,
  sent_count int not null default 0 check (sent_count >= 0),
  auth_count int not null default 0 check (auth_count >= 0),
  failed_count int not null default 0 check (failed_count >= 0),
  alerted_level int not null default 0 check (alerted_level in (0, 80, 95, 100)),
  updated_at timestamptz not null default now()
);
alter table public.email_usage enable row level security;

create or replace function public.record_email_usage(
  p_day date,
  p_kind text,
  p_limit int default null
)
returns table(
  total_count int,
  sent_count int,
  auth_count int,
  failed_count int,
  new_alert_level int
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.email_usage%rowtype;
  v_total int;
  v_target int := 0;
  v_alert int := 0;
begin
  if p_kind not in ('app', 'auth', 'failed') then
    raise exception 'invalid_email_kind' using errcode = 'P0001';
  end if;

  insert into public.email_usage (day, sent_count, auth_count, failed_count, updated_at)
  values (
    p_day,
    case when p_kind = 'app' then 1 else 0 end,
    case when p_kind = 'auth' then 1 else 0 end,
    case when p_kind = 'failed' then 1 else 0 end,
    now()
  )
  on conflict (day) do update set
    sent_count = public.email_usage.sent_count + case when p_kind = 'app' then 1 else 0 end,
    auth_count = public.email_usage.auth_count + case when p_kind = 'auth' then 1 else 0 end,
    failed_count = public.email_usage.failed_count + case when p_kind = 'failed' then 1 else 0 end,
    updated_at = now()
  returning * into v_row;

  v_total := v_row.sent_count + v_row.auth_count;

  if p_kind = 'failed' then
    v_target := 100;
  elsif p_limit is not null and p_limit > 0 then
    if v_total >= p_limit then
      v_target := 100;
    elsif v_total * 100 >= p_limit * 95 then
      v_target := 95;
    elsif v_total * 100 >= p_limit * 80 then
      v_target := 80;
    end if;
  end if;

  if v_target > v_row.alerted_level then
    update public.email_usage
    set alerted_level = v_target, updated_at = now()
    where day = p_day;
    v_alert := v_target;
  end if;

  return query select v_total, v_row.sent_count, v_row.auth_count, v_row.failed_count, v_alert;
end;
$$;
revoke execute on function public.record_email_usage(date, text, int) from public, anon, authenticated;

notify pgrst, 'reload schema';
