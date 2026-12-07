# LabTurns

A lightweight, open-source web app for scheduling shared university lab hardware and equipment turns. Students can see which hardware units are free and reserve a seat alone or for a team — while walk-in access remains possible.

> **Try it live:** Visit [labturns.mawqiei.net/demo](https://labturns.mawqiei.net/demo) (or enter `demo` on the home page) to launch a private sandbox lab showcasing every feature — distinct per-hardware group sizes, out-of-service units, break gaps, visit-only & hardware-only sessions, waitlist alerts, cancelled-session restore, recurring schedules, and full Student + Admin access.
>
> Curious why this exists alongside Moodle, LibreBooking, Cal.com, or NEMO? Read [**Why LabTurns?**](docs/WHY_LABTURNS.md) and [**How LabTurns Works**](docs/HOW_IT_WORKS.md).

## Video walkthrough

[![Watch the LabTurns v1.0 walkthrough on YouTube](docs/screenshots/video-thumbnail.jpg)](https://youtu.be/V9TSsTGOC3I)

*Click the image above to watch the full LabTurns walkthrough on YouTube (student booking flow, team seat-claim links, 1-click calendar sync, and staff admin tools).*

## Screenshots

### Live lab schedule
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/schedule-dark.png">
  <img alt="LabTurns live lab schedule showing sessions, hardware groups, and available seats" src="docs/screenshots/schedule.png">
</picture>

### Hardware, team size & group selection
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/book-hardware-dark.png">
  <img alt="LabTurns booking screen with hardware selector, team size picker, and group selection" src="docs/screenshots/book-hardware.png">
</picture>

### Open or create a lab
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.png">
  <img alt="LabTurns home directory to open a lab by code or create a new lab schedule" src="docs/screenshots/home.png">
</picture>

## Key features

- **Passwordless email sign-in:** 6-digit one-time code (plus magic link) with optional per-lab allowed email domains (or open access) and Cloudflare Turnstile bot protection.
- **Multi-lab support & reusable templates:** Host multiple courses or shared hardware labs under clean URL codes (e.g. `/rob-101-f26`), with self-service lab creation (including optional university/institution context), per-lab staff profiles (optional title, room, opt-in Lab contact listing, and coordinator assignment), per-lab IANA **timezones**, and privacy-safe **`.json` template export/import** (preserving per-hardware group sizes and per-session hardware restrictions) under `Admin → Advanced`.
- **Per-hardware group sizes & per-session hardware selection:** Each hardware type sets its own students-per-group capacity (e.g. 5 on robots, 3 on carts, 8 on Lab visit), and any session or recurring series can restrict which hardware types are offered (e.g. visit-only or hardware-only days), validated by SQL triggers.
- **Fair booking rules enforced in Postgres:** Configurable overall upcoming booking cap, optional **per-hardware upcoming booking cap**, booking window, room headcount limit, no time overlap, and race-safe capacity checks via Postgres RPCs and Row Level Security (RLS).
- **Recurring schedules & unified admin controls:** Create one-off or recurring sessions (`Daily`, `Weekly`, `Monthly`, `Yearly`) with customizable session types, default turn/gap settings, modal editing, and consistent **Upcoming / All / Past**, dropdown **Filter**, and **Cards / Compact** view controls across Bookings, Sessions, and Hardware.
- **Fast schedule filtering & precision waitlists:** Shareable URL-persisted **Filter** modal (hardware, free seats, team size, weekday, session type, time of day, room, own bookings) and exact slot + minimum-seat **Notify me** alerts with direct booking links and anti-spam cooldowns.
- **Team seats, claim links & 1-click calendar sync:** Book alone or for a team, share a signed join-group or claim-a-seat QR code/link, add turns in **1 click to Google Calendar or Outlook / Office 365**, download `.ics` files, or subscribe via a signed **`webcal://` auto-sync feed**.
- **Plan-B offline exports & anonymous utilization:** One-click printable landscape schedule sheets, UTF-8 CSV, and formatted Excel (`.xlsx`) workbooks (via the `Download` dialog on Admin → Bookings) including a zero-PII **Utilization (anonymous)** summary.
- **Privacy by design & site-wide legal pages:** Stores only email addresses and booking slots (no names, matriculation numbers, attendance, or grades), centralizes self-service account deletion in `/account` (with a clear affected-labs summary), provides site-wide `/contact`, `/privacy`, `/terms`, and `/impressum` pages, and runs automatic semester or rolling data retention.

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
