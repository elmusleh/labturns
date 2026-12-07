-- 1. Guard included_group_ids on sessions and session_series so every UUID belongs to the same project.
create or replace function public.validate_included_group_ids()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.included_group_ids is not null and cardinality(new.included_group_ids) > 0 then
    if exists (
      select 1
      from unnest(new.included_group_ids) as g(id)
      where not exists (
        select 1
        from public.lab_groups lg
        where lg.id = g.id and lg.project_id = new.project_id
      )
    ) then
      raise exception 'included_group_ids must belong to this project'
        using errcode = '23503';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists sessions_validate_included_groups on public.sessions;
create trigger sessions_validate_included_groups
  before insert or update of included_group_ids on public.sessions
  for each row execute function public.validate_included_group_ids();

drop trigger if exists session_series_validate_included_groups on public.session_series;
create trigger session_series_validate_included_groups
  before insert or update of included_group_ids on public.session_series
  for each row execute function public.validate_included_group_ids();

-- 2. Single-round-trip home dashboard query for a signed-in user (replaces 3 separate queries on /).
create or replace function public.my_home_dashboard(p_user_id uuid, p_email text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'staff_project_ids', coalesce((
      select jsonb_agg(project_id)
      from public.project_staff
      where email = lower(p_email)
    ), '[]'::jsonb),
    'member_project_ids', coalesce((
      select jsonb_agg(project_id)
      from public.project_members
      where user_id = p_user_id
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'project_id', b.project_id,
          'seats', b.seats,
          'turn_id', b.turn_id,
          'starts_at', t.starts_at,
          'ends_at', t.ends_at,
          'letter', t.letter,
          'hardware_name', lg.name,
          'project_slug', p.project_slug,
          'course_code', p.course_code,
          'course_name', p.course_name,
          'timezone', p.timezone
        )
        order by t.starts_at asc
      )
      from public.bookings b
      join public.turns t on t.id = b.turn_id
      join public.kits k on k.id = t.kit_id
      join public.lab_groups lg on lg.id = k.lab_group_id
      join public.projects p on p.id = b.project_id
      where b.user_id = p_user_id
        and b.status = 'active'
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.my_home_dashboard(uuid, text) from public, anon, authenticated;
grant execute on function public.my_home_dashboard(uuid, text) to service_role;
