-- Recurring sessions (`session_series`), optional session titles, and admin-adjustable
-- rolling visibility window (`projects.schedule_open_sessions_limit`).

-- 1. Admin-adjustable rolling open-session target per lab (default 10; NULL = show all).
alter table public.projects
  add column schedule_open_sessions_limit smallint default 10
    check (schedule_open_sessions_limit is null or schedule_open_sessions_limit between 1 and 50);

comment on column public.projects.schedule_open_sessions_limit is
  'How many upcoming sessions with free spots to keep visible on the schedule (and materialized for rolling recurring series). NULL = show all.';

-- 2. Recurring schedule definitions (each materialized occurrence is a normal row in public.sessions).
create table public.session_series (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text check (char_length(title) <= 80),
  kind text not null check (kind in ('official', 'optional')),
  start_time time not null,
  end_time time not null,
  room text check (char_length(room) <= 80),
  contact text check (char_length(contact) <= 160),
  note text check (char_length(note) <= 500),
  turn_minutes smallint check (turn_minutes between 15 and 240),
  gap_minutes smallint not null default 0 check (gap_minutes between 0 and 120),
  max_people smallint check (max_people between 1 and 500),
  freq text not null check (freq in ('daily', 'weekly', 'monthly', 'yearly')),
  interval_n smallint not null default 1 check (interval_n between 1 and 52),
  weekdays smallint[] check (
    weekdays is null
    or (cardinality(weekdays) > 0 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[])
  ),
  monthly_mode text not null default 'day_of_month' check (monthly_mode in ('day_of_month', 'nth_weekday')),
  start_date date not null,
  ends_type text not null default 'never' check (ends_type in ('never', 'until', 'count')),
  ends_on date,
  ends_count smallint check (ends_count is null or ends_count between 1 and 200),
  active boolean not null default true,
  generated_count integer not null default 0 check (generated_count >= 0),
  last_generated_date date,
  created_at timestamptz not null default now(),
  unique (id, project_id),
  check (end_time > start_time),
  check (ends_type <> 'until' or ends_on is not null),
  check (ends_type <> 'count' or ends_count is not null)
);

create index session_series_project_idx on public.session_series (project_id);
alter table public.session_series enable row level security;

create policy session_series_admin on public.session_series
  for all to authenticated
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

-- 3. Extend public.sessions with optional title, slightly longer description note, and series link.
alter table public.sessions
  drop constraint if exists sessions_note_check,
  add constraint sessions_note_check check (char_length(note) <= 500),
  add column title text check (char_length(title) <= 80),
  add column series_id uuid,
  add column series_occurrence_date date,
  add constraint sessions_series_project_fkey
    foreign key (series_id, project_id)
    references public.session_series (id, project_id)
    on delete set null (series_id);

alter table public.sessions
  add constraint sessions_series_occurrence_key unique (series_id, series_occurrence_date);

create index sessions_series_idx
  on public.sessions (series_id)
  where series_id is not null;

-- 4. Expose optional session_title in public_schedule() (appended at end to preserve column order).
drop function public.public_schedule(uuid, timestamptz, timestamptz);
create function public.public_schedule(
  p_project_id uuid,
  p_from timestamptz default date_trunc('day', now()),
  p_to timestamptz default date_trunc('day', now()) + interval '14 days'
)
returns table(
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort integer,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total integer,
  seats_taken integer,
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people integer,
  session_starts_at timestamptz,
  session_ends_at timestamptz,
  letter text,
  session_contact text,
  session_title text
)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         (select p.seats_per_turn::int from public.projects p where p.id = p_project_id),
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where t.project_id = p_project_id
    and not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;
revoke execute on function public.public_schedule(uuid, timestamptz, timestamptz) from public;
grant execute on function public.public_schedule(uuid, timestamptz, timestamptz) to anon, authenticated;

notify pgrst, 'reload schema';
