# Guidelines

Project-specific standards, coding conventions, and rules for agents working in this repo.

## General
- Follow existing code patterns.
- Run verification (build + typecheck/tests) before stopping.
- Commit every completed change before reporting back (stage explicit paths, never `git add -A`).

## Project
- `docs/PROJECT_BRIEF.md` owns all facts and decisions; update it (and `last_reviewed`) when a decision changes.
- Every Supabase table has Row Level Security; the service-role key is used only server-side.
- Never store personal data beyond brief §5 P4; never commit personal phone numbers or secrets (use env vars).
- Booking rules (capacity, one active booking per lab, owner-cancel keeps joiners) must be enforced in the database, not only in the UI, and covered by tests.
- Course-specific values (labs, kits, sessions, domains, dates) are configuration, never hard-coded.
- Mobile-first UI; plain English copy for students.