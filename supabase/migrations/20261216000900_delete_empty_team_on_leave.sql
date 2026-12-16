-- Allow leaving the last seat of a team from /[project]/team to delete the empty team
-- even when the caller is also a coordinator/admin (e.g. testing in /demo or a lab they run),
-- while keeping Admin → Teams able to clear members without deleting the team shell.

drop function if exists public.remove_project_team_member(uuid, uuid);

create or replace function public.remove_project_team_member(
  p_team_id uuid,
  p_member_id uuid,
  p_delete_if_empty boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_team public.project_teams%rowtype;
  v_is_admin boolean;
  v_left int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  if not v_is_admin then
    if not exists (
      select 1 from public.project_team_members m
      where m.team_id = p_team_id and (m.user_id = v_uid or m.email = v_caller_email)
    ) then
      raise exception 'team_not_found' using errcode = 'P0001';
    end if;
    if v_team.locked then
      raise exception 'team_locked' using errcode = 'P0001';
    end if;
  end if;

  delete from public.project_team_members where id = p_member_id and team_id = p_team_id;

  if (not v_is_admin) or coalesce(p_delete_if_empty, false) then
    select count(*)::int into v_left from public.project_team_members where team_id = p_team_id;
    if v_left = 0 then
      delete from public.project_teams where id = p_team_id;
    end if;
  end if;
end;
$$;

revoke all on function public.remove_project_team_member(uuid, uuid, boolean) from public;
grant execute on function public.remove_project_team_member(uuid, uuid, boolean) to service_role, authenticated;
