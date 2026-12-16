# AI Agent Instructions — LabTurns

LabTurns is an open-source, multi-lab scheduling web app built with Next.js 16 (App Router, Server Actions), React 19, TypeScript, Tailwind CSS, and Supabase Postgres (with Row Level Security on every table).

## Documentation map

Read the relevant doc before making changes:

- [`README.md`](README.md) — project overview and quickstart.
- [`docs/WHY_LABTURNS.md`](docs/WHY_LABTURNS.md) — problem statement, effort & fit comparison matrix against existing tools, and scope boundaries.
- [`docs/HOW_IT_WORKS.md`](docs/HOW_IT_WORKS.md) — non-technical walkthrough of bench groups, team/solo seats, QR links, walk-in hybrid, and privacy lifecycle.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — routes, Postgres schema & RLS/RPC invariants, email triggers, and UI/design conventions.
- [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) — local setup, testing (unit, DB, Playwright), and SQL migration workflow.
- [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) — production deployment on Supabase + Vercel + SMTP/Resend + Turnstile, plus the **Emergency Operations Runbook** (email quota limits, `OPEN_SIGNUP`, SMTP hot-swap, `/demo` pause).
- [`docs/SEMESTER_SETUP.md`](docs/SEMESTER_SETUP.md) — coordinator checklist for rolling over to a new semester or creating a new lab.
- [`CHANGELOG.md`](CHANGELOG.md) — Keep a Changelog history using automatic date-based releases (`## [YYYY-MM-DD]`, no `[Unreleased]` section). When making notable changes, automatically add entries directly under today's `## [YYYY-MM-DD]` heading (create it at the top if not present, and group under a single `### Added` / `### Changed` / `### Fixed` / `### Security` per date).
- `.ai-sync/HANDOFF.md` & `SUGGESTIONS.md` — optional gitignored local developer notes (read/update if present; never commit).

## Core engineering invariants

1. **Enforce booking & access rules in Postgres, not just the UI.**
   - Students never write directly to `bookings`; all mutations go through Postgres RPCs (`book_turn`, `move_booking`, `update_booking`, `cancel_booking`, `claim_seat`) using row locks + per-user advisory locks.
   - Every table has Row Level Security enabled. `anon` only accesses `public_schedule()` (seat counts, never student emails).
   - `SECURITY DEFINER` functions and triggers MUST include `set search_path = ''` and qualify table names with `public.` (e.g., `keep_one_staff()`, `keep_one_admin()`).
   - Use `createAdminClient()` (service-role key) **only** server-side for email lookups, signed token actions (`/r/[token]`, `/claim/[token]`), rate limiting, and `/api/cron/daily`.
2. **Scope every query by project.**
   - Project routes live under `src/app/[project]/` and resolve the active lab via the `x-project-slug` header set in `src/proxy.ts` (`requireProject()` / `getPublicSettings()`).
   - Every admin action must verify `adminContext()` and scope mutations with `.eq("project_id", project.id)`.
   - Never hardcode course-specific data (labs, kits, sessions, rooms, domains, dates, or personal operator contact details). Operator details come from `OPERATOR_*` env vars via `getOperator()` in `src/lib/legal.ts`.
3. **Email safety.**
   - `sendEmail()` (`src/lib/email/send.ts`) must never throw so an SMTP hiccup never breaks a booking.
   - Wrap lab emails with `withProject()` / `forProject()` so subjects get `[CODE]`, footers name the lab, and `Reply-To` uses the lab's `coordinator_email` (falling back to global `EMAIL_REPLY_TO`).
   - Keep `SEND_BOOKING_CONFIRMATIONS` opt-in (`false` by default) to protect low-quota SMTP accounts.
4. **Privacy by design.**
   - Store only email addresses and booking/waitlist records — never names, matriculation numbers, attendance, or grades.
   - Never commit personal addresses, phone numbers, secrets, or real production IDs/hostnames.
5. **UI & design consistency.**
   - Mobile-first, clean editorial layout with plain-English copy for students.
   - Secondary pages (Privacy, Terms, Impressum, Contact, Guide, Account, Manage booking) use `max-w-3xl`; workspace/schedule/admin pages use `max-w-5xl`.
   - Use shared components: `<BackLink>`, `<Pagination>`, `<TypedConfirmDialog>`, `<ShareLabButton>`, `<PasteButton>`, `<SubmitButton>`.
   - Keep `ShareLabButton` on lab directory cards (`/`), `/account`, and booking manage modals (avoid duplicating it inside the schedule header, settings header, or top-left lab switcher).
   - Keep operational Admin header actions in a consistent left-to-right order: `[Secondary tool] → [<Tab> settings (sliders icon)] → [Primary + Action]` (e.g., `Export & print → Booking settings → + Reserve seats`; `Holidays → Session settings → + Add session`; `Hardware settings → + Add hardware`; `Bulk import → Team settings → + Create team`).
   - Keep the printable schedule (`/[project]/schedule`) and Excel export (`/[project]/schedule/xlsx`) aligned 1-to-1.

## Verification before committing

Run all checks after code or SQL changes:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

If you changed SQL migrations, also run `npm run db:reset && npm run db:types && npm run db:schema && npm run test:db`. Stage explicit file paths when committing (avoid blind `git add -A`).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
