-- Admin-editable term/semester label shown next to the course name in the
-- home hero eyebrow, e.g. "Advanced Methods in Control Engineering (MRO-M-1) · Fall 2026/2027".
-- Empty string hides it.
alter table public.settings
  add column term_label text not null default ''
    check (char_length(term_label) <= 60);

update public.settings set term_label = 'Fall 2026/2027' where id = 1 and term_label = '';
