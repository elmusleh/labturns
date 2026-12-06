-- "Your projects": the projects a signed-in student has opened (by link or code)
-- or booked in, so the home page lists them on every device. Students only see
-- and change their own rows. Removed with the account, with the project, and
-- when the project's personal data is purged.
create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members (user_id);
comment on table public.project_members is 'Projects a student keeps on their home page ("Your projects").';

alter table public.project_members enable row level security;
create policy project_members_own_read on public.project_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_project_admin(project_id));
-- Only projects the student may see (drafts are invisible to them through the projects policy).
create policy project_members_own_insert on public.project_members for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.projects p where p.id = project_id));
create policy project_members_own_delete on public.project_members for delete to authenticated
  using (user_id = (select auth.uid()));
revoke update, truncate on public.project_members from authenticated, anon;

-- Purge per project also forgets who had it on their home page.
create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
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
    delete from public.project_members m where m.project_id = v_project.id;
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

notify pgrst, 'reload schema';
