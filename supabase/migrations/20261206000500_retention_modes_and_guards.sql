-- Data retention modes (semester vs. rolling) and pre-purge warning tracking.
--
-- Semester mode (default):
--   - Recurring schedules and new sessions are capped at `delete_after`.
--   - On `current_date > delete_after`: all personal data for the lab is purged
--     and the lab is archived (and later deleted if `delete_project_after` is set).
--   - `purge_warning_sent_for` tracks which `delete_after` date was already warned
--     about (14 days ahead), so extending `delete_after` automatically re-arms it.
--
-- Rolling mode (for year-round / evergreen labs):
--   - The lab stays active indefinitely; `delete_after` does not archive it.
--   - Daily `purge_personal_data()` removes individual bookings, expired waitlist
--     rows, walk-in marks, and inactive memberships older than `rolling_retention_days`
--     after each session ends.

alter table public.projects
  add column if not exists retention_mode text not null default 'semester'
    check (retention_mode in ('semester', 'rolling')),
  add column if not exists rolling_retention_days int not null default 30
    check (rolling_retention_days between 1 and 365),
  add column if not exists purge_warning_sent_for date;

-- Enforce that optional project deletion never precedes personal data deletion.
alter table public.projects
  drop constraint if exists projects_delete_project_after_check;
alter table public.projects
  add constraint projects_delete_project_after_check
    check (delete_project_after is null or delete_project_after >= delete_after);

comment on column public.projects.retention_mode is
  'semester = purge all personal data and archive lab after delete_after; rolling = keep lab active and purge past records rolling_retention_days after each session ends.';
comment on column public.projects.rolling_retention_days is
  'In rolling retention mode, days after a session ends before past bookings/waitlist/walkin records are purged (1-365).';
comment on column public.projects.purge_warning_sent_for is
  'The delete_after date for which the 14-day pre-purge coordinator warning email was already sent.';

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
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    delete from public.project_members m where m.project_id = v_project.id;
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

    delete from public.project_members m
    where m.project_id = v_project.id
      and m.added_at < v_cutoff
      and not exists (select 1 from public.bookings b where b.project_id = v_project.id and b.user_id = m.user_id)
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

  -- Step 3: remove student accounts with no remaining data anywhere.
  delete from auth.users u
  where lower(u.email) not in (select a.email from public.platform_admins a)
    and lower(u.email) not in (select s.email from public.project_staff s)
    and not exists (select 1 from public.bookings b where b.user_id = u.id)
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  if v_projects = 0 and v_rolling_bookings = 0 and v_deleted_projects = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format(
    'purged %s project(s); %s rolling booking(s); %s project(s) deleted; %s accounts deleted',
    v_projects, v_rolling_bookings, v_deleted_projects, v_users
  );
end;
$$;
revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
