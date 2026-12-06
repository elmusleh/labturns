-- Custom per-lab session types (replaces hardcoded 'official' | 'optional' restriction).
-- Existing labs and brand-new labs start with editable starter defaults that admins can freely add to or remove.

alter table public.projects
  add column session_types text[] not null default array['Official session', 'Optional slot'];

comment on column public.projects.session_types is
  'Reusable session type labels shown in the Add Session dropdown for this lab (editable by lab admins).';

-- Relax sessions.kind and session_series.kind to accept any custom label up to 40 chars (or '' for no label).
-- Existing legacy rows ('official', 'optional') remain valid and map cleanly in the UI.
alter table public.sessions
  drop constraint if exists sessions_kind_check,
  add constraint sessions_kind_check check (char_length(kind) <= 40);

alter table public.session_series
  drop constraint if exists session_series_kind_check,
  add constraint session_series_kind_check check (char_length(kind) <= 40);

notify pgrst, 'reload schema';
