-- Fix self-removal of project staff (and platform admins) when another admin exists.
-- Previously keep_one_staff() and keep_one_admin() ran with caller RLS (SECURITY INVOKER),
-- so when a non-platform-admin deleted their own row from project_staff, the AFTER DELETE
-- trigger could no longer see the remaining admins under RLS and raised 'last_admin'.

create or replace function public.keep_one_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.platform_admins) = 0 then
    raise exception 'At least one admin must remain.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

create or replace function public.keep_one_staff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A project being deleted takes its staff with it; otherwise one admin must remain.
  if exists (select 1 from public.projects p where p.id = old.project_id)
     and not exists (select 1 from public.project_staff s where s.project_id = old.project_id) then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
