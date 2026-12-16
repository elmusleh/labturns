-- Lab-wide holidays / closed days (single days or multi-day ranges) skipped by all recurring schedules.

create table if not exists public.project_holidays (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  label text not null,
  start_date date not null,
  end_date date not null,
  created_at timestamptz not null default now(),
  constraint project_holidays_label_check check (char_length(btrim(label)) >= 1 and char_length(label) <= 80),
  constraint project_holidays_range_check check (end_date >= start_date)
);

comment on table public.project_holidays is
  'Per-lab holidays or closure ranges skipped automatically when recurring schedules generate sessions.';

create index if not exists project_holidays_project_idx
  on public.project_holidays (project_id, start_date, end_date);

alter table public.project_holidays enable row level security;

create policy "project_holidays_admin"
  on public.project_holidays
  to authenticated
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

revoke all on table public.project_holidays from anon;
grant select, insert, update, delete on table public.project_holidays to authenticated, service_role;
