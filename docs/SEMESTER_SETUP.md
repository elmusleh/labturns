---
purpose: How to reuse the app for a new semester or course without code changes
read_when: when a semester ends or a new course run starts
owner: Mohammad El-Musleh (coordinator); later whoever runs the lab
last_reviewed: 2026-12-05
---

# New semester

Everything course-specific is configuration. No code changes are needed.

1. **Data from the old semester** is deleted automatically after *Admin → Settings → Delete all personal data after*. Check it has happened (Admin overview shows 0 students), or wait for the date.
2. **Admin → Settings**: course name, allowed email domains, seats per turn, turn length, last regular lab day, new deletion date, coordinator email, contact note.
3. **Admin → Labs & kits**: rename labs, change hardware groups, add or remove kits. Switch broken kits *out of service* instead of deleting them.
4. **Admin → Sessions**: delete last semester's sessions, add the new ones (official and optional). Turns are created automatically for every kit.
5. **Admin → Admins**: add the new coordinator or tutor; remove people who left. At least one admin always remains.
6. Update Admin → Settings → Institution & privacy details if the lecturer or operator changes, and set a new **Project URL code** for the new run (e.g. `mro-m-1-f27`). The old code keeps redirecting; reprint door QR codes from the print day sheet.

Starting completely fresh instead: create a new Supabase project and follow `docs/DEPLOYMENT.md`. Use `supabase/seed.sql` as a template for the new course data.
