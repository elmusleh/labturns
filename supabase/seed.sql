-- The first project: MRO-M-1, WS 2026/27 (fixed id = the project the 20261205002300 migration creates from the old settings row). Source: docs/PROJECT_BRIEF.md §1.3–1.4.
-- Safe to run once on an empty database (local: `supabase db reset`;
-- production: `supabase db push --include-seed`). Admins are NOT seeded:
-- add them with `npm run admin:add -- <email>` (platform admin + staff of the default project).

insert into public.projects (id, status, is_default, course_name, allowed_domains, seats_per_turn, turn_minutes, timezone, last_regular_day, delete_after, coordinator_email, submission_date, term_label, course_code, project_slug, institution_name, lecturer_name, dpo_contact, supervisory_authority)
values ('00000000-0000-4000-8000-000000000001', 'open', true, 'Advanced Methods in Control Engineering (MRO-M-1)', '{stud.th-deg.de,th-deg.de}', 5, 60, 'Europe/Berlin', '2027-01-13', '2027-02-28', 'mohammad.el-musleh@stud.th-deg.de', '2027-01-22', 'Fall 2026/2027', 'MRO-M-1', 'mro-m-1-f26', 'Deggendorf Institute of Technology (THD)', 'Prof. Dr. Dmitrii Dobriborsci', 'THD''s data protection officer (see the privacy page on th-deg.de)', 'the Bavarian data protection authority (BayLfD)')
on conflict (id) do nothing;

insert into public.lab_groups (project_id, name, sort, note) values
  ('00000000-0000-4000-8000-000000000001', 'Pendulum cart · Labs 1–2', 1, null),
  ('00000000-0000-4000-8000-000000000001', 'Tumbller robot · Lab 3', 2, null)
on conflict (project_id, name) do nothing;

insert into public.labs (code, title, lab_group_id, sort)
select v.code, v.title, g.id, v.sort
from (values
  ('L1', 'Lab 1', 'Pendulum cart · Labs 1–2', 1),
  ('L2', 'Lab 2', 'Pendulum cart · Labs 1–2', 2),
  ('L3', 'Lab 3', 'Tumbller robot · Lab 3', 3)
) as v(code, title, grp, sort)
join public.lab_groups g on g.name = v.grp and g.project_id = '00000000-0000-4000-8000-000000000001'
on conflict (project_id, code) do nothing;

-- Kits first, so sessions generate turns for them.
insert into public.kits (lab_group_id, label)
select g.id, v.label
from (values
  ('Pendulum cart · Labs 1–2', 'Cart 1'), ('Pendulum cart · Labs 1–2', 'Cart 2'), ('Pendulum cart · Labs 1–2', 'Cart 3'),
  ('Tumbller robot · Lab 3', 'Tumbller 1'), ('Tumbller robot · Lab 3', 'Tumbller 2'),
  ('Tumbller robot · Lab 3', 'Tumbller 3'), ('Tumbller robot · Lab 3', 'Tumbller 4')
) as v(grp, label)
join public.lab_groups g on g.name = v.grp and g.project_id = '00000000-0000-4000-8000-000000000001'
on conflict (lab_group_id, label) do nothing;

-- Official Wednesdays (09:45–13:00) and optional Friday/Monday slots.
-- Hardware can be used in the lab, classroom C120 (Wednesdays) or the room next
-- door, so only the number of units limits bookings (no room limit). Wednesdays:
-- two 90-minute turns with a 15-minute break (09:45–11:15, 11:30–13:00).
-- Fridays and Mondays: one-hour turns, the last one running to the session end.
insert into public.sessions (project_id, starts_at, ends_at, kind, room, note, max_people, turn_minutes, gap_minutes)
select '00000000-0000-4000-8000-000000000001', (v.d || ' ' || v.s)::timestamp at time zone 'Europe/Berlin',
       (v.d || ' ' || v.e)::timestamp at time zone 'Europe/Berlin',
       v.kind, v.room, v.note, null,
       case when v.kind = 'official' then 90 end, case when v.kind = 'official' then 15 else 0 end
from (values
  ('2026-12-09', '09:45', '13:00', 'official', 'Lab room + classroom C120', null),
  ('2026-12-11', '09:45', '12:00', 'optional', 'Lab room + room next door', null),
  ('2026-12-14', '14:00', '16:00', 'optional', 'Lab room + room next door', null),
  ('2026-12-16', '09:45', '13:00', 'official', 'Lab room + classroom C120', null),
  ('2026-12-18', '09:45', '12:00', 'optional', 'Lab room + room next door', null),
  ('2026-12-21', '14:00', '16:00', 'optional', 'Lab room + room next door', null),
  ('2026-12-23', '09:45', '13:00', 'official', 'Lab room + classroom C120', null),
  ('2027-01-08', '09:45', '12:00', 'optional', 'Lab room + room next door', null),
  ('2027-01-11', '14:00', '16:00', 'optional', 'Lab room + room next door', null),
  ('2027-01-13', '09:45', '13:00', 'official', 'Lab room + classroom C120', 'Last regular lab day'),
  ('2027-01-15', '09:45', '12:00', 'optional', 'Lab room + room next door', null),
  ('2027-01-18', '14:00', '16:00', 'optional', 'Lab room + room next door', null),
  ('2027-01-20', '09:45', '13:00', 'official', 'Lab room + classroom C120', 'Buffer: catch-up and report feedback')
) as v(d, s, e, kind, room, note)
where not exists (select 1 from public.sessions);
