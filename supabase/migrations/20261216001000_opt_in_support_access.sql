-- Opt-in, time-boxed Platform Operator support access (Zero-Standing-Access by default).
-- Platform admins no longer have standing admin access to other coordinators' labs unless
-- a lab's staff explicitly grants temporary support access (e.g. for 7 days via a bug report
-- or Admin → People & access), which either side can revoke immediately.

alter table public.projects
  add column if not exists support_access_until timestamptz default null;

comment on column public.projects.support_access_until is
  'Optional opt-in expiry timestamp until which platform_admins may inspect/troubleshoot this lab. NULL = zero standing access.';

comment on table public.platform_admins is
  'Platform operators: manage platform-level settings and may assist a lab only when its staff grants temporary support_access_until.';

create or replace function public.is_project_admin(p_project_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.project_staff s
    where s.project_id = p_project_id
      and s.email = lower(coalesce((select auth.jwt() ->> 'email'), ''))
  ) or (
    public.is_platform_admin()
    and exists (
      select 1 from public.projects p
      where p.id = p_project_id
        and p.support_access_until is not null
        and p.support_access_until > now()
    )
  );
$$;

create or replace function public.my_roles(p_project_id uuid default null)
returns table(is_admin boolean, is_platform_admin boolean)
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
    case
      when p_project_id is not null then
        exists (
          select 1 from public.project_staff s, me
          where s.email = me.email and s.project_id = p_project_id
        ) or (
          pa.v and exists (
            select 1 from public.projects p
            where p.id = p_project_id
              and p.support_access_until is not null
              and p.support_access_until > now()
          )
        )
      else
        pa.v or exists (
          select 1 from public.project_staff s, me where s.email = me.email
        )
    end as is_admin,
    pa.v as is_platform_admin
  from pa;
$$;
