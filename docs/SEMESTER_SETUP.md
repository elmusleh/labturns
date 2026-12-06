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

Starting a completely separate instance? See [`SELF_HOSTING.md`](SELF_HOSTING.md).
