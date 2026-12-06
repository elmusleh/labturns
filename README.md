# LabTurns

A lightweight, open-source web app for scheduling shared university lab hardware and equipment turns. Students can see which hardware units are free and reserve a seat alone or for a team — while walk-in access remains possible.

> Curious why this exists alongside Moodle, LibreBooking, Cal.com, or NEMO? Read [**Why LabTurns?**](docs/WHY_LABTURNS.md) and [**How LabTurns Works**](docs/HOW_IT_WORKS.md).

## Screenshots

### Live lab schedule
![LabTurns live lab schedule showing sessions, hardware groups, and available seats](docs/screenshots/schedule.png)

### Hardware, team size & group selection
![LabTurns booking screen with hardware selector, team size picker, and group selection](docs/screenshots/book-hardware.png)

### Open or create a lab
![LabTurns home directory to open a lab by code or create a new lab schedule](docs/screenshots/home.png)

## Key features

- **Passwordless email sign-in:** 6-digit one-time code (plus magic link) scoped to allowed email domains per lab, with optional Cloudflare Turnstile bot protection.
- **Multi-lab support:** Host multiple courses or shared hardware labs under clean URL codes (e.g. `/mro-m-1-f26`), with self-service lab creation and per-lab staff permissions.
- **Fair booking rules enforced in Postgres:** Configurable upcoming booking cap, optional booking window, no time overlap, and race-safe capacity checks via database RPCs and Row Level Security (RLS).
- **Team seats & join links:** Book for yourself or a small team and share a signed join-group link or QR code so teammates can claim their own seat independently.
- **Automated email notifications:** Day-before reminders with 1-click cancellation, waitlist free-spot alerts (on cancel, move, or seat reduction), staff cancellation/move/room-change notices, staff welcome emails, and capacity warnings.
- **Plan-B offline exports:** One-click printable landscape schedule sheet and formatted Excel (`.xlsx`) / UTF-8 CSV exports for lab days.
- **Privacy by design:** Stores only email addresses and booking slots (no names, matriculation numbers, or grades), supports instant self-service account deletion, and runs automatic post-semester data cleanup.

## Tech stack

- **Frontend / API:** Next.js 16 (App Router, Server Actions), React 19, TypeScript, Tailwind CSS
- **Database & Auth:** Supabase Postgres (RLS on every table, SQL RPCs, `pg_cron` retention)
- **Email:** SMTP (Nodemailer) or Resend
- **Exports & Tests:** ExcelJS, Vitest

## Local development

```bash
npm install
npm run setup        # starts local Supabase, applies migrations + seed, writes .env.local
npm run dev          # http://localhost:3000
```

## Documentation

| Document | What it covers |
|---|---|
| [`docs/WHY_LABTURNS.md`](docs/WHY_LABTURNS.md) | The hardware-bottleneck problem, 12-option effort & fit matrix, and when not to use LabTurns |
| [`docs/HOW_IT_WORKS.md`](docs/HOW_IT_WORKS.md) | Three-layer operating model, bench groups (`A, B, C…`), team/solo QR links, walk-ins, and privacy lifecycle |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Route map, Postgres schema & RLS/RPC invariants, email pipeline, and UI conventions |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | Local setup, unit/DB/Playwright tests, and SQL migration workflow |
| [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) | Deploying your own instance on Supabase + Vercel + SMTP/Resend + Turnstile |
| [`docs/SEMESTER_SETUP.md`](docs/SEMESTER_SETUP.md) | Rolling over to a new semester or setting up a new lab |
| [`AGENTS.md`](AGENTS.md) | Coding standards and invariants for AI agents and contributors |

## Project structure

```text
src/app/                  Next.js routes, Server Actions, daily cron endpoint
src/components/           Shared UI components (schedule grid, modals, pagination)
src/lib/                  Supabase clients, auth, email templates, notifications, Excel/ICS export
supabase/migrations/      Postgres schema, RLS policies, booking RPCs, retention jobs
supabase/schema.sql       Auto-generated consolidated public schema snapshot (`npm run db:schema`)
tests/                    Unit and database tests (Vitest)
```

## License

Released under the [MIT License](LICENSE).
