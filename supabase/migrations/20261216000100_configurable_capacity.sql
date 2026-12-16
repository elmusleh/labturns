-- Configurable per-lab expected students, opt-in capacity alerts, and per-hardware turns needed.
-- Rewrites capacity_report() to query lab_groups directly (no cross-lab auth.users leak, no obsolete labs table).

alter table public.projects
  add column if not exists expected_students integer,
  add column if not exists capacity_alerts_enabled boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'projects_expected_students_check'
  ) then
    alter table public.projects
      add constraint projects_expected_students_check
      check (expected_students is null or (expected_students >= 1 and expected_students <= 5000));
  end if;
end $$;

comment on column public.projects.expected_students is
  'Optional expected student count for this lab, used by capacity_report() and the Admin capacity forecast.';
comment on column public.projects.capacity_alerts_enabled is
  'When true (and expected_students is set), daily cron emails staff when remaining capacity falls short.';

alter table public.lab_groups
  add column if not exists turns_needed smallint not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'lab_groups_turns_needed_check'
  ) then
    alter table public.lab_groups
      add constraint lab_groups_turns_needed_check
      check (turns_needed >= 1 and turns_needed <= 20);
  end if;
end $$;

comment on column public.lab_groups.turns_needed is
  'How many turns each student (or team, in team_unit mode) is expected to complete on this hardware.';

-- Preserve return signature of capacity_report(uuid) for zero-downtime rollout.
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
  -- Strictly scoped to this project only (never scans auth.users across other labs).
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
           coalesce(sum(b.seats), 0)::int as seats_booked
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
  )
  select
    g.id,
    ''::text,
    g.name,
    g.id,
    g.name,
    ((select n from target_base) * g.turns_needed)::int,
    coalesce(c.seats_booked, 0)::int,
    greatest(((select n from target_base) * g.turns_needed) - coalesce(c.seats_booked, 0), 0)::int,
    coalesce(sp.seats_left, 0)::int,
    (select count(*) from public.kits k where k.lab_group_id = g.id and k.available)::int
  from public.lab_groups g
  left join covered c on c.lab_group_id = g.id
  left join supply sp on sp.lab_group_id = g.id
  where g.project_id = p_project_id
  order by g.sort, g.name;
end;
$$;
