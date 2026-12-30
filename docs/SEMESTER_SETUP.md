---
purpose: How to reuse LabTurns for a new semester or new course without code changes
read_when: when a semester ends or a new course run starts
last_reviewed: 2026-12-06
---

# New Semester & Lab Rollover

Everything lab-specific is configuration — no code changes are needed.

## Option A: Create a fresh lab for the new semester (recommended)

1. Sign in and open **`/new`** (or click **Create a lab** on `/`).
2. Enter the new course title, term label (e.g. `Spring 2027`), and URL code (e.g. `mro-m-1-s27`).
3. New labs start in **Draft** status so you can configure hardware, sessions, and rules before students see it.
4. Set up:
   - **Admin → Hardware:** add hardware groups and physical units (switch broken units *out of service* instead of deleting them).
   - **Admin → Sessions:** add upcoming session dates, times, rooms, and optional room limits. Turns generate automatically for every unit.
   - **Admin → Settings:** configure allowed email domains, seats per turn, turn length, max upcoming bookings, optional booking window, `Delete personal data after`, optional `Delete lab after`, coordinator email, and contact note.
   - **Admin → Staff:** add co-admins or tutors (they receive a welcome email with a direct link to `/admin`).
5. Switch status from **Draft** to **Live** in **Admin → Settings**, and share the link or QR code from `/` or `/account`.

## Option B: Reuse an existing lab

1. Confirm personal data from the previous semester has been cleared (automatic after **Admin → Settings → Delete personal data after**; check Admin overview shows 0 students).
2. Update **Admin → Settings** (term label, new URL code, new deletion date, coordinator email). Previous URL codes automatically redirect to the new code.
3. Update **Admin → Hardware**, **Admin → Sessions**, and **Admin → Staff**.
4. Export updated offline Plan-B sheets anytime from **Admin → Bookings** (`.xlsx` or `.csv`).

## Option C: Run multiple courses inside one shared physical lab (or merge existing labs)

When two or more courses share the same lab room and physical hardware fleet:

1. Open **Admin → Courses** in your physical lab workspace to convert a single-course lab into a multi-course workspace (preserving your original student URL automatically!) or add additional courses.
2. If you already have two separate standalone labs with active bookings, merge them cleanly with zero cancelled bookings and both original student URLs preserved via **Admin → Advanced → Merge another lab** (3-step wizard with dry-run overlap preview) or the Operator CLI (`npm run merge-labs -- --target <slug> --source <slug>`).
3. In **Admin → Hardware**, set which courses can use each hardware group and optionally add per-course booking-mode overrides (e.g. shared bench of 5 for one course, solo 1/unit for another).
4. In **Admin → Sessions**, keep official sessions course-specific and make shared optional sessions visible to all/selected courses — choosing either a dynamic shared pool or per-course unit quotas with optional timed auto-release.
5. In **Admin → People & access**, assign lab-wide **Lab Admins** or GDPR-isolated **Course Staff** (restricted to a single course's bookings, invites, teams, and exports).

Starting a completely separate instance? See [`SELF_HOSTING.md`](SELF_HOSTING.md).
