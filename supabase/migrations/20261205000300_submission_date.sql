-- Final report submission date, shown at the end of the schedule as a reminder.
alter table public.settings add column submission_date date;
comment on column public.settings.submission_date is 'Final report/exam submission date, shown at the end of the schedule.';
update public.settings set submission_date = '2027-01-22' where id = 1 and submission_date is null;
