-- Allow any signed-in user (already domain-restricted at sign-in) to create
-- a lab (project) as a Draft and become its first admin, capped at 3 active
-- labs for non-platform-admins. Also allow a lab's own admin to delete a
-- non-default lab from Settings -> Danger Zone.

create or replace function public.create_project(
  p_slug text,
  p_course_name text,
  p_course_code text default '',
  p_term_label text default '',
  p_copy_from uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_id uuid := gen_random_uuid();
  v_cols text;
  v_group record;
  v_new_group uuid;
  v_owned int;
begin
  if v_email = '' then
    raise exception 'sign_in_required' using errcode = '42501';
  end if;

  if not public.is_platform_admin() then
    select count(*) into v_owned
    from public.projects p
    where lower(coalesce(p.created_by, '')) = v_email
      and p.status <> 'archived';
    if v_owned >= 3 then
      raise exception 'project_limit_reached' using errcode = 'P0001';
    end if;
  end if;

  if exists (select 1 from public.projects p where p.project_slug = p_slug or p_slug = any (p.previous_project_slugs)) then
    raise exception 'project_code_taken' using errcode = 'P0001';
  end if;

  if p_copy_from is not null then
    if not exists (select 1 from public.projects p where p.id = p_copy_from) then
      raise exception 'project_not_found' using errcode = 'P0001';
    end if;
    if not public.is_project_admin(p_copy_from) then
      raise exception 'admin_only' using errcode = '42501';
    end if;
    -- Copy every settings column except identity, status and bookkeeping.
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name not in ('id', 'project_slug', 'previous_project_slugs', 'course_name', 'course_code', 'term_label',
                              'status', 'is_default', 'created_at', 'created_by', 'purged_at', 'updated_at',
                              'capacity_alert_sent_at');
    execute format(
      'insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, %1$s)
       select $1, $2, $3, $4, $5, %2$L, $6, %1$s from public.projects where id = $7',
      v_cols, 'draft')
    using v_id, p_slug, p_course_name, p_course_code, p_term_label, v_email, p_copy_from;

    for v_group in select * from public.lab_groups g where g.project_id = p_copy_from order by g.sort loop
      insert into public.lab_groups (project_id, name, sort, note)
      values (v_id, v_group.name, v_group.sort, v_group.note)
      returning id into v_new_group;
      insert into public.labs (project_id, lab_group_id, code, title, sort, active, note)
      select v_id, v_new_group, l.code, l.title, l.sort, l.active, l.note
      from public.labs l where l.lab_group_id = v_group.id;
      insert into public.kits (project_id, lab_group_id, label, available, note)
      select v_id, v_new_group, k.label, k.available, k.note
      from public.kits k where k.lab_group_id = v_group.id;
    end loop;
    update public.labs nl
    set recommended_after = target.id
    from public.labs ol
    join public.labs prev on prev.id = ol.recommended_after
    join public.labs target on target.project_id = v_id and target.code = prev.code
    where nl.project_id = v_id and ol.project_id = p_copy_from and ol.code = nl.code;
  else
    insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, coordinator_email, delete_after)
    values (v_id, p_slug, p_course_name, p_course_code, p_term_label, 'draft', v_email, v_email, (current_date + interval '6 months')::date);
  end if;

  insert into public.project_staff (project_id, email, added_by) values (v_id, v_email, v_email);
  return v_id;
end;
$$;
revoke execute on function public.create_project(text, text, text, text, uuid) from public, anon;
grant execute on function public.create_project(text, text, text, text, uuid) to authenticated;

-- Allow any lab's own admin (as well as platform admins) to delete a non-default lab.
drop policy if exists projects_delete on public.projects;
create policy projects_delete on public.projects for delete to authenticated
  using (not is_default and public.is_project_admin(id));

notify pgrst, 'reload schema';
