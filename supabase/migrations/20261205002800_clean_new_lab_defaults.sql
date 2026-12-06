-- New labs created from scratch should NOT show a pre-filled end-of-schedule banner
-- until the lab admin explicitly enables and fills it in Admin -> Settings.
-- Existing labs (like mro-m-1-f26) keep their current values untouched.
alter table public.projects
  alter column schedule_end_enabled set default false,
  alter column schedule_end_eyebrow set default '',
  alter column schedule_end_title set default '',
  alter column schedule_end_note set default '',
  alter column submission_label set default '';

notify pgrst, 'reload schema';
