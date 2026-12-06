-- Editable key points on /guide (one point per line; "Title: text" bolds the title).
alter table public.settings
  add column guide_key_points text not null default E'Optional: Booking is voluntary. It only gives your group priority.\nWalk-in welcome: No booking? Come anyway and use a free unit, or join a group.\nRunning late?: If you''re delayed or can''t make it, please free your spot so others can use it.\nDone early?: Finished ahead of time? Free the remaining time under My bookings → Manage.';
