-- Fix create_project(p_copy_from): never inherit the source lab's coordinator_email
-- or contact_note when another admin copies a lab as a starting point.
-- Always assign coordinator_email to the creator (v_email) and leave contact_note NULL.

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
as $_$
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
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols
    from information_schema.columns
    where table_schema = 'public' and table_name = 'projects'
      and column_name not in ('id', 'project_slug', 'previous_project_slugs', 'course_name', 'course_code', 'term_label',
                              'status', 'is_default', 'created_at', 'created_by', 'purged_at', 'updated_at',
                              'coordinator_email', 'contact_note',
                              'capacity_alert_sent_at', 'purge_warning_sent_for');
    execute format(
      'insert into public.projects (id, project_slug, course_name, course_code, term_label, status, created_by, coordinator_email, contact_note, %1$s)
       select $1, $2, $3, $4, $5, %2$L, $6, $6, null, %1$s from public.projects where id = $7',
      v_cols, 'draft')
    using v_id, p_slug, p_course_name, p_course_code, p_term_label, v_email, p_copy_from;

    for v_group in select * from public.lab_groups g where g.project_id = p_copy_from order by g.sort loop
      insert into public.lab_groups (project_id, name, sort, note, seats_per_turn, allow_unit_choice, booking_mode, max_team_size, turns_needed)
      values (v_id, v_group.name, v_group.sort, v_group.note, v_group.seats_per_turn, v_group.allow_unit_choice, v_group.booking_mode, v_group.max_team_size, v_group.turns_needed)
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
    insert into public.projects (
      id, project_slug, course_name, course_code, term_label, status, created_by,
      coordinator_email, allowed_domains, delete_after, delete_project_after
    )
    values (
      v_id, p_slug, p_course_name, p_course_code, p_term_label, 'draft', v_email,
      v_email, '{}', (current_date + interval '6 months')::date, (current_date + interval '9 months')::date
    );
  end if;

  insert into public.project_staff (project_id, email, added_by) values (v_id, v_email, v_email);
  return v_id;
end;
$_$;
