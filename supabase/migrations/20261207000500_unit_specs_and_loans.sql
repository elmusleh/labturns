-- Per-unit characteristics (staff-only serial/asset tag, optional student unit choice)
-- and opt-in hardware borrowing / in-lab project reservations (kit_loans).

alter table public.kits
  add column if not exists asset_tag text check (asset_tag is null or char_length(asset_tag) <= 80);

alter table public.lab_groups
  add column if not exists allow_unit_choice boolean not null default false;

alter table public.projects
  add column if not exists borrowing_enabled boolean not null default false;

comment on column public.kits.asset_tag is 'Staff-only inventory serial or asset tag (never shown on public schedule).';
comment on column public.lab_groups.allow_unit_choice is 'When true, students see individual unit names/specs when picking a bench.';
comment on column public.projects.borrowing_enabled is 'When true, enables take-home borrowing and in-lab project reservations for hardware units.';

create table if not exists public.kit_loans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kit_id uuid not null references public.kits(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  borrower_email text not null check (char_length(borrower_email) between 3 and 254),
  kind text not null check (kind in ('take_home', 'in_lab')),
  status text not null check (status in ('requested', 'active', 'returned', 'declined')),
  due_at date,
  location text check (location is null or char_length(location) <= 80),
  note text check (note is null or char_length(note) <= 300),
  staff_note text check (staff_note is null or char_length(staff_note) <= 300),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  returned_at timestamptz
);

create unique index if not exists kit_loans_one_active_per_kit
  on public.kit_loans (kit_id) where status = 'active';

create index if not exists kit_loans_project_status_idx
  on public.kit_loans (project_id, status);

create index if not exists kit_loans_user_idx
  on public.kit_loans (user_id) where user_id is not null;

alter table public.kit_loans enable row level security;

create policy kit_loans_admin on public.kit_loans
  for all to authenticated
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

create policy kit_loans_own_read on public.kit_loans
  for select to authenticated
  using (user_id = auth.uid());

create policy kit_loans_own_request on public.kit_loans
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and status = 'requested'
    and approved_at is null
    and returned_at is null
    and staff_note is null
    and borrower_email = lower(auth.jwt() ->> 'email')
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.borrowing_enabled = true
    )
    and exists (
      select 1 from public.kits k
      where k.id = kit_id and k.project_id = kit_loans.project_id
    )
  );

create policy kit_loans_own_delete on public.kit_loans
  for delete to authenticated
  using (user_id = auth.uid() and status = 'requested');

grant select, insert, update, delete on table public.kit_loans to authenticated;
grant all on table public.kit_loans to service_role;

-- GDPR: loans are personal data. Purge them with the lab's other records, keep accounts
-- with an open request or loan, and drop old returned/declined loans in rolling mode.
create or replace function public.purge_personal_data(p_force boolean default false, p_project_id uuid default null)
returns text
language plpgsql
security definer
set search_path to ''
    AS $$
declare
  v_project record;
  v_cutoff timestamptz;
  v_projects int := 0;
  v_rolling_bookings int := 0;
  v_deleted_projects int := 0;
  v_abandoned_drafts int := 0;
  v_users int;
  v_rows int;
begin
  -- Step 1a: semester-mode projects past delete_after -> purge all personal data and archive.
  for v_project in
    select p.id from public.projects p
    where p.purged_at is null
      and p.retention_mode = 'semester'
      and (p_project_id is null or p.id = p_project_id)
      and (p_force or current_date > p.delete_after)
  loop
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    delete from public.kit_loans l where l.project_id = v_project.id;
    delete from public.project_members m where m.project_id = v_project.id;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
  end loop;

  -- Step 1b: rolling-mode active projects -> purge only old past records, keep lab & upcoming bookings alive.
  for v_project in
    select p.id, p.rolling_retention_days from public.projects p
    where p.retention_mode = 'rolling'
      and p.status <> 'archived'
      and (p_project_id is null or p.id = p_project_id)
  loop
    v_cutoff := now() - make_interval(days => v_project.rolling_retention_days);

    delete from public.bookings b
    where b.project_id = v_project.id
      and exists (
        select 1 from public.turns t
        where t.id = b.turn_id
          and t.ends_at < v_cutoff
      );
    get diagnostics v_rows = row_count;
    v_rolling_bookings := v_rolling_bookings + v_rows;

    delete from public.waitlist w
    where w.project_id = v_project.id
      and (
        (w.session_id is not null and exists (
          select 1 from public.sessions s
          where s.id = w.session_id
            and s.ends_at < v_cutoff
        ))
        or (w.session_id is null and w.created_at < v_cutoff)
      );

    delete from public.walkin_done w
    where w.project_id = v_project.id
      and w.created_at < v_cutoff;

    delete from public.kit_loans l
    where l.project_id = v_project.id
      and l.status in ('returned', 'declined')
      and coalesce(l.returned_at, l.created_at) < v_cutoff;

    delete from public.project_members m
    where m.project_id = v_project.id
      and m.added_at < v_cutoff
      and not exists (select 1 from public.bookings b where b.project_id = v_project.id and b.user_id = m.user_id)
      and not exists (select 1 from public.waitlist w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (select 1 from public.walkin_done w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (
        select 1 from auth.users u
        join public.project_staff ps on ps.project_id = v_project.id and lower(ps.email) = lower(u.email)
        where u.id = m.user_id
      );
  end loop;

  -- Step 2: delete already-purged projects past delete_project_after.
  delete from public.projects p
  where p.purged_at is not null
    and p.delete_project_after is not null
    and (p_project_id is null or p.id = p_project_id)
    and current_date > p.delete_project_after;
  get diagnostics v_deleted_projects = row_count;

  -- Step 2b: on scheduled runs, reclaim untouched empty drafts older than 30 days.
  if p_project_id is null and not p_force then
    delete from public.projects p
    where p.status = 'draft'
      and not p.is_default
      and p.updated_at < now() - interval '30 days'
      and not exists (select 1 from public.sessions s where s.project_id = p.id)
      and not exists (select 1 from public.bookings b where b.project_id = p.id);
    get diagnostics v_abandoned_drafts = row_count;
  end if;

  -- Step 3: remove accounts with no remaining data anywhere after 30 days of inactivity.
  delete from auth.users u
  where lower(u.email) not in (select a.email from public.platform_admins a)
    and lower(u.email) not in (select s.email from public.project_staff s)
    and not exists (select 1 from public.bookings b where b.user_id = u.id)
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and not exists (select 1 from public.kit_loans l where l.user_id = u.id and l.status in ('requested', 'active'))
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  -- Step 4: keep email_usage tidy (keep last 90 days of daily counters).
  delete from public.email_usage where day < current_date - 90;

  if v_projects = 0 and v_rolling_bookings = 0 and v_deleted_projects = 0 and v_abandoned_drafts = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format(
    'purged %s project(s); %s rolling booking(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
    v_projects, v_rolling_bookings, v_deleted_projects, v_abandoned_drafts, v_users
  );
end;
$$;

revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;
grant execute on function public.purge_personal_data(boolean, uuid) to service_role;
