-- Optional automatic project deletion date after personal data has been purged.
-- 1) On `current_date > delete_after`: purge all personal data and archive the project.
-- 2) If `delete_project_after` is set and `current_date > delete_project_after`:
--    delete the archived project automatically (non-default projects only).
alter table public.projects
  add column if not exists delete_project_after date;

comment on column public.projects.delete_project_after is
  'Optional date after which an archived, already-purged non-default project is deleted automatically.';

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

  -- Step 2: delete already-purged non-default projects past delete_project_after.
  delete from public.projects p
  where p.purged_at is not null
    and not p.is_default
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

  if v_projects = 0 and v_deleted_projects = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format('purged %s project(s); %s project(s) deleted; %s accounts deleted', v_projects, v_deleted_projects, v_users);
end;
$$;
revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
