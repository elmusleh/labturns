-- Add opt-in anonymous open-teams directory (open_to_join), smart sequential auto-numbering (Team 1, Team 2, ...),
-- and student/admin RPCs to toggle open_to_join, browse open teams (counts only, zero emails), and join in 1 click.

alter table public.project_teams
  add column if not exists open_to_join boolean not null default false;

-- Replace the 2-arg overload cleanly so PostgREST RPC resolution is never ambiguous.
drop function if exists public.create_my_team(uuid, text);

-- Upgrade create_my_team(): optional p_open_to_join and gap-safe sequential Team N numbering.
create or replace function public.create_my_team(
  p_project_id uuid,
  p_name text default null,
  p_open_to_join boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_mode text;
  v_name text;
  v_max_num int;
  v_team_id uuid;
begin
  if v_uid is null or v_email = '' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode into v_mode from public.projects p where p.id = p_project_id;
  if v_mode is null or v_mode = 'off' then
    raise exception 'teams_disabled' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('team_create:' || p_project_id::text, 0));

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  v_name := trim(coalesce(p_name, ''));
  if v_name = '' then
    select coalesce(max((regexp_match(t.name, '^Team ([0-9]+)$'))[1]::int), 0)
      into v_max_num
    from public.project_teams t
    where t.project_id = p_project_id;
    v_name := 'Team ' || (v_max_num + 1)::text;
  else
    v_name := left(v_name, 60);
  end if;

  insert into public.project_teams (project_id, name, join_code, locked, open_to_join, created_by)
  values (p_project_id, v_name, public._generate_team_code(p_project_id), false, coalesce(p_open_to_join, false), v_uid)
  returning id into v_team_id;

  insert into public.project_team_members (project_id, team_id, email, user_id)
  values (p_project_id, v_team_id, v_email, v_uid);

  return v_team_id;
end;
$$;

-- Privacy-safe list of open, unlocked teams with free spots (returns ONLY team name & counts, NEVER member emails).
create or replace function public.public_open_teams(p_project_id uuid)
returns table (
  team_id uuid,
  team_name text,
  member_count int,
  max_size int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_max_size int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode, p.teams_max_size into v_mode, v_max_size
  from public.projects p where p.id = p_project_id;

  if v_mode is null or v_mode = 'off' then
    return;
  end if;

  return query
  select
    t.id as team_id,
    t.name as team_name,
    count(m.id)::int as member_count,
    v_max_size as max_size
  from public.project_teams t
  left join public.project_team_members m on m.team_id = t.id
  where t.project_id = p_project_id
    and t.open_to_join = true
    and t.locked = false
  group by t.id, t.name, t.created_at
  having count(m.id) > 0 and count(m.id) < v_max_size
  order by t.created_at, t.name;
end;
$$;

-- Student RPC: join an open, unlocked team directly from the open-teams list.
create or replace function public.join_open_project_team(
  p_project_id uuid,
  p_team_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_mode text;
  v_max_size int;
  v_team public.project_teams%rowtype;
  v_cnt int;
begin
  if v_uid is null or v_email = '' then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode, p.teams_max_size into v_mode, v_max_size
  from public.projects p where p.id = p_project_id;
  if v_mode is null or v_mode = 'off' then
    raise exception 'teams_disabled' using errcode = 'P0001';
  end if;

  select * into v_team
  from public.project_teams t
  where t.id = p_team_id and t.project_id = p_project_id
  for update;

  if not found or not v_team.open_to_join then
    raise exception 'team_not_open' using errcode = 'P0001';
  end if;
  if v_team.locked then
    raise exception 'team_locked' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.project_team_members m
    where m.project_id = p_project_id and (m.user_id = v_uid or m.email = v_email)
  ) then
    raise exception 'already_in_project_team' using errcode = 'P0001';
  end if;

  select count(*)::int into v_cnt
  from public.project_team_members m where m.team_id = v_team.id;
  if v_cnt >= v_max_size then
    raise exception 'team_full' using errcode = 'P0001';
  end if;

  insert into public.project_team_members (project_id, team_id, email, user_id)
  values (p_project_id, v_team.id, v_email, v_uid);

  return v_team.id;
end;
$$;

-- Student or Admin RPC: toggle whether an unlocked team is listed in the open-teams directory.
create or replace function public.set_project_team_open(
  p_team_id uuid,
  p_open boolean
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

  update public.project_teams set open_to_join = coalesce(p_open, false) where id = p_team_id;
end;
$$;

-- Also enforce allowed_domains / invite_only when non-admin students add a teammate email to their team.
create or replace function public.add_project_team_member(
  p_team_id uuid,
  p_email text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_target_email text := lower(trim(coalesce(p_email, '')));
  v_target_domain text := lower(split_part(v_target_email, '@', 2));
  v_team public.project_teams%rowtype;
  v_is_admin boolean;
  v_max_size int;
  v_mode text;
  v_access_mode text;
  v_domains text[];
  v_cnt int;
  v_target_uid uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  if v_target_email = '' or position('@' in v_target_email) <= 1 or position('+' in split_part(v_target_email, '@', 1)) > 0 then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;

  select * into v_team from public.project_teams where id = p_team_id for update;
  if not found then
    raise exception 'team_not_found' using errcode = 'P0001';
  end if;

  v_is_admin := public.is_project_admin(v_team.project_id);
  select p.teams_mode, p.teams_max_size, p.access_mode, p.allowed_domains
    into v_mode, v_max_size, v_access_mode, v_domains
  from public.projects p where p.id = v_team.project_id;

  if not v_is_admin then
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
    if v_access_mode = 'domains' and coalesce(array_length(v_domains, 1), 0) > 0 then
      if not (v_target_domain = any(v_domains)) then
        raise exception 'domain_not_allowed' using errcode = 'P0001';
      end if;
    elsif v_access_mode = 'invite_only' then
      if not exists (
        select 1 from public.project_allowlist a
        where a.project_id = v_team.project_id and a.email = v_target_email
      ) then
        raise exception 'invite_required' using errcode = 'P0001';
      end if;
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

grant execute on function public.create_my_team(uuid, text, boolean) to authenticated;
grant execute on function public.public_open_teams(uuid) to authenticated;
grant execute on function public.join_open_project_team(uuid, uuid) to authenticated;
grant execute on function public.set_project_team_open(uuid, boolean) to authenticated;

-- Privacy-safe directory of ALL teams in a lab (returns ONLY team name, member count, max size, open_to_join, locked — NEVER emails or user IDs).
create or replace function public.public_project_teams(p_project_id uuid)
returns table (
  team_id uuid,
  team_name text,
  member_count int,
  max_size int,
  open_to_join boolean,
  locked boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mode text;
  v_max_size int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  perform public._require_bookable(p_project_id);

  select p.teams_mode, p.teams_max_size into v_mode, v_max_size
  from public.projects p where p.id = p_project_id;

  if v_mode is null or v_mode = 'off' then
    return;
  end if;

  return query
  select
    t.id as team_id,
    t.name as team_name,
    count(m.id)::int as member_count,
    v_max_size as max_size,
    t.open_to_join,
    t.locked
  from public.project_teams t
  left join public.project_team_members m on m.team_id = t.id
  where t.project_id = p_project_id
  group by t.id, t.name, t.open_to_join, t.locked, t.created_at
  order by t.created_at, t.name;
end;
$$;

grant execute on function public.public_project_teams(uuid) to authenticated;
