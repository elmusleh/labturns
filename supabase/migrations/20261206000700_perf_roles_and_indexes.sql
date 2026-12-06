-- Performance: one round-trip for "who am I here?" plus composite indexes for the hottest read paths.

-- ------------------------------------------------------------------ my_roles
-- Replaces two separate PostgREST calls (is_project_admin / is_admin + is_platform_admin) that ran on
-- every page load for every signed-in user. Same semantics as those functions:
--   is_platform_admin: the caller's JWT email is in platform_admins
--   is_admin:          platform admin, or staff of p_project_id (or of any project when p_project_id is null)
create or replace function public.my_roles(p_project_id uuid default null)
returns table (is_admin boolean, is_platform_admin boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select lower(coalesce((select auth.jwt() ->> 'email'), '')) as email
  ),
  pa as (
    select exists (
      select 1 from public.platform_admins a, me where a.email = me.email
    ) as v
  )
  select
    pa.v or exists (
      select 1 from public.project_staff s, me
      where s.email = me.email
        and (p_project_id is null or s.project_id = p_project_id)
    ) as is_admin,
    pa.v as is_platform_admin
  from pa;
$$;

revoke execute on function public.my_roles(uuid) from public, anon;
grant execute on function public.my_roles(uuid) to authenticated;

-- ------------------------------------------------------------------ indexes
-- "My bookings", seat checks, switcher membership: bookings of one user in one project by status.
create index if not exists bookings_project_user_status_idx
  on public.bookings (project_id, user_id, status);

-- Directory / admin lists: non-cancelled sessions of a project that haven't ended yet.
create index if not exists sessions_project_cancelled_ends_idx
  on public.sessions (project_id, cancelled, ends_at);

-- "My bookings" and the booking page read a user's waitlist entries in one project.
create index if not exists waitlist_project_user_idx
  on public.waitlist (project_id, user_id);
