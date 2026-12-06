-- Editable schedule page copy so admins can adjust every message on `/` without code changes.
alter table public.settings
  add column schedule_intro text not null default 'Booking is optional; walk-in is always welcome.',
  add column schedule_end_title text not null default 'That was the last lab session. No more are planned.',
  add column schedule_end_note text not null default 'Plan your remaining lab work so your data is complete before then.';
