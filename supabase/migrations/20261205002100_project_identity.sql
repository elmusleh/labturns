-- Project identity and generic legal fields, so the platform (LabTurns) has no
-- course or university hardcoded in the code. Shown in the top bar, calendar
-- files, share texts and the privacy/terms pages; edited in Admin → Settings.
alter table public.settings
  add column course_code text not null default ''
    check (char_length(course_code) <= 24),
  add column institution_name text not null default ''
    check (char_length(institution_name) <= 160),
  add column lecturer_name text not null default ''
    check (char_length(lecturer_name) <= 160),
  add column dpo_contact text not null default ''
    check (char_length(dpo_contact) <= 300),
  add column supervisory_authority text not null default ''
    check (char_length(supervisory_authority) <= 200);

update public.settings set
  course_code = 'MRO-M-1',
  institution_name = 'Deggendorf Institute of Technology (THD)',
  lecturer_name = 'Prof. Dr. Dmitrii Dobriborsci',
  dpo_contact = 'THD''s data protection officer (see the privacy page on th-deg.de)',
  supervisory_authority = 'the Bavarian data protection authority (BayLfD)'
where id = 1 and course_code = '';
