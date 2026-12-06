-- Complete admin control over the end-of-schedule callout banner on `/`:
-- visibility toggle, eyebrow label, and customizable deadline label.
alter table public.settings
  add column schedule_end_enabled boolean not null default true,
  add column schedule_end_eyebrow text not null default 'End of the lab schedule',
  add column submission_label text not null default 'Final report submission';
