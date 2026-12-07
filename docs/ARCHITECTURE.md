# Architecture

This document summarizes how LabTurns is structured so developers and AI agents can make changes that match existing patterns and security invariants.

## 1. Route structure

LabTurns separates **platform-level** pages (no lab in the URL) from **lab-scoped** pages (`/[project]/...`). `src/proxy.ts` inspects the incoming path, sets `x-project-slug` and `x-pathname`, applies CSP nonces, and handles legacy path redirects (`projectRedirectTarget()` in `src/lib/paths.ts`).

### Platform routes (`src/app/(platform)/`)
| Route | Purpose |
|---|---|
| `/` | Lab directory: open a lab by code/link (with clipboard `<PasteButton>`), create a new lab, and browse **Your labs** (paginated at 6/page). |
| `/new` | Self-service lab creation (up to 3 active labs for non-platform-admins; unlimited for platform admins). |
| `/account` | Signed-in account overview: **Administering** and **Joined** labs (paginated), Platform admins management (for platform admins), and sole-admin-safe account deletion (`<TypedConfirmDialog>`). |
| `/login`, `/auth/confirm`, `/auth/signout` | Passwordless 6-digit OTP + magic-link sign-in (with `autoComplete="one-time-code"` and `<PasteButton>`) and sign-out. |
| `/r/[token]` | Signed one-click manage / free-seat link (used in reminder & notification emails; works without signing in). |
| `/claim/[token]` | Signed join-group link shared by a team booker so teammates can claim 1 seat independently. |
| `/impressum` | Platform-level Legal notice (§ 18(2) MStV), populated from `OPERATOR_*` environment variables (`src/lib/legal.ts`). |
| `/privacy` | Site-wide privacy notice (shared `PrivacyNotice` component, also rendered per lab at `/[project]/privacy`); linked from sign-in and the footer outside a lab. |

### Lab routes (`src/app/[project]/`)
| Route | Purpose |
|---|---|
| `/[project]` | Public schedule grid (days, hardware groups, live free seat counts, waitlist "Notify me" button). |
| `/[project]/book`, `/book/time`, `/book/turn/[id]` | Booking flow, seat count updates, self-move, and teammate join-group QR/link modal. |
| `/[project]/me`, `/me/ics`, `/me/booking/[id]/ics`, `/api/cal/[token]` | Student's upcoming bookings, 1-click Google/Outlook/Apple calendar links, signed `webcal://` auto-sync feed, waitlist subscriptions, and lab data-retention schedule (with link to `/account#del-account` for account deletion). |
| `/[project]/guide`, `/contact`, `/privacy`, `/terms` | Lab guide, coordinator contact (WhatsApp/phone/email), GDPR privacy notice, and terms of use. |
| `/[project]/admin/*` | Lab administration: **Bookings** (all upcoming/all sessions, search, collapsible zero-PII utilization summary, manual reserve, move/cancel, CSV & `.xlsx` export), **Sessions** (add/duplicate, recurring schedules with bulk-edit across upcoming sessions, 1-click copy day link, custom session types, edit room/limits, cancel/delete), **Hardware** (groups, units, out-of-service toggle), **Settings** (rules, timezone, per-hardware booking cap, status `Draft`/`Live`/`Paused`, retention dates, allowed domains, `.json` template export), and **Staff** (add/remove admins + Danger zone delete lab). |

### Background jobs (`src/app/api/cron/daily/route.ts`)
- Triggered daily by Vercel Cron (`0 15 * * *` in `vercel.json`), authenticated with `Authorization: Bearer $CRON_SECRET`.
- Tops up active recurring session series (`topUpProjectSeries`), sends day-before reminders (`reminded_at` idempotency), per-lab capacity warnings (at most once every 3 days, skipping `sandbox-*` labs), pre-purge warnings (14 days before `delete_after`, skipping `sandbox-*` labs), and Turnstile health alerts (via webhook + email) to platform admins.

---

## 2. Database model & security invariants

Migrations live in `supabase/migrations/`. Key tables:

- **`projects`** — one row per lab (`project_slug`, `status` in `draft|open|closed`, `timezone`, `allowed_domains`, `max_upcoming_bookings`, `max_bookings_per_hardware`, `booking_window_days`, `schedule_open_sessions_limit`, `session_types`, `delete_after`, `delete_project_after`, `coordinator_email`, `waitlist_enabled`, etc.).
- **`lab_groups` & `kits`** — hardware categories (each with its own `seats_per_turn`, the students one unit holds per time slot) and individual physical units (`available` flag). The booking RPCs read capacity through `_group_capacity()` / `_turn_capacity()`; `projects.seats_per_turn`, `turn_minutes` and `default_gap_minutes` are only optional defaults for new hardware and sessions.
- **`session_series` & `sessions` & `turns`** — optional recurring schedule rules (`daily|weekly|monthly|yearly`, weekdays, `never|until|count` ends, rolling watermarks), materialized session blocks (optional `title`, `room`, `note`), and generated time slots per kit (`letter` A, B, C…). Active series automatically keep up to `schedule_open_sessions_limit` (default `10`, adjustable in Admin → Settings) upcoming non-full sessions materialized via `src/lib/series.ts` (triggered on creation, when a session fills up, when the admin raises the limit, and daily via cron).
- **`bookings`** — active/cancelled seat reservations (`seats`, `user_id`, `status`, `reminded_at`).
- **`waitlist`** — students waiting for a freed seat on a hardware type (specific session or any upcoming session), with 10-minute anti-spam cooldown (`notified_at`).
- **`project_staff` & `platform_admins`** — per-lab admins and platform-wide admins. Staff rows also hold an optional `title` and `room` (admins edit them) and `show_on_contact`, which only the person themselves can switch (`project_staff_guard()` trigger); anonymous visitors read opted-in staff through `public_staff_contacts()` (email, title, room only). `keep_one_staff()` and `keep_one_admin()` (`SECURITY DEFINER` triggers) ensure at least one admin always remains while allowing self-removal when another admin exists.
- **`project_members`** — tracks which labs a user has opened/joined for the `/` directory and `/account`.
- **`email_usage`** — service-role-only daily UTC email counters (`sent_count`, `auth_count`, `failed_count`, `alerted_level`), updated atomically by `record_email_usage()` to drive `/account` platform health and 80% / 95% / 100% quota alerts.

### Invariants
- **All booking mutations run through SQL RPCs** (`book_turn`, `move_booking`, `update_booking`, `cancel_booking`, `claim_seat`) with row-level locks + advisory locks to prevent race-condition overbooking. Per-lab `allowed_domains` (`{}` = any email; non-empty = restricted) is enforced in `_require_bookable()` and `waitlist_own_insert` (`can_participate_in_project()`).
- **Data retention** runs in Postgres via `pg_cron` (`purge_personal_data`), clearing personal data after `delete_after`, removing expired labs after `delete_project_after`, reclaiming untouched empty drafts after 30 days, and pruning `email_usage` older than 90 days.

---

## 3. Email pipeline

All app emails go through `src/lib/email/send.ts` (SMTP via Nodemailer or Resend API) using templates in `src/lib/email/templates.ts` and orchestration in `src/lib/notify.ts`.

- **Never throws:** `sendEmail()` logs failures and returns `false` so email outages never break bookings.
- **Per-lab branding & `Reply-To`:** `withProject()` / `forProject()` prefixes subjects with `[CODE]`, names the lab in the footer, and sets `Reply-To` to `project.coordinator_email` (falling back to global `EMAIL_REPLY_TO`).
- **Triggers:**
  1. Sign-in 6-digit OTP + link (Supabase Auth)
  2. Day-before reminder (`reminder`, daily cron)
  3. Waitlist free-spot alert (`waitlistOffer`, on cancel, move, seat reduction, or account deletion)
  4. Staff cancellation (`bookingCancelledByStaff` — kit unavailable, session cancelled/deleted, admin cancelled)
  5. Staff group move (`bookingMovedByStaff`)
  6. Session room change (`bookingRoomChanged` — only when `room` actually changes)
  7. Teammate claimed a seat (`seatClaimed`)
  8. Admin manual reservation (`bookingConfirmation` when admin enters a student email)
  9. Staff added welcome email (`staffAdded`)
  10. Capacity warning (`capacityWarning`, daily cron)
  11. Turnstile health alert (`setupAlert`, daily cron + optional `ALERT_WEBHOOK_URL`)
  12. Daily email quota alert (`quotaAlert` + `ALERT_WEBHOOK_URL` at 80% / 95% / 100% or provider failure, via `src/lib/email/quota-server.ts`)
  13. Student self-booking confirmation (`bookingConfirmation`, opt-in via `SEND_BOOKING_CONFIRMATIONS=true`)

---

## 4. UI & design conventions

- **Layout widths:** `max-w-3xl` for secondary/reading pages (`/account`, `/impressum`, `/privacy`, `/terms`, `/contact`, `/guide`, `/me`, `/new`, `/login`); `max-w-5xl` for workspace/grid pages (`/`, `/[project]`, `/[project]/admin/*`).
- **Header:** Split `LabSwitcher` on the left (shows top 4 recent labs + *"View all N labs →"*) and `SiteNav` Account dropdown on the right.
- **Pagination:** Reusable `<Pagination>` (`src/components/Pagination.tsx`) with truncated page numbers (`1 … 4 5 6 … 20`) and Prev/Next arrows.
- **Destructive actions:** Always confirm with `<TypedConfirmDialog>` (GitHub-style typed confirmation for deleting a lab or deleting an account).
- **Clipboard convenience:** `<PasteButton>` uses `navigator.clipboard.readText()` with graceful focus fallback on lab code and 6-digit OTP inputs.
- **Plan-B exports:** `/[project]/admin/export` generates UTF-8 BOM CSV and formatted `.xlsx` workbooks (`src/lib/excel.ts`) with Bookings, an anonymous `Utilization (anonymous)` summary sheet (`src/lib/utilization.ts`), and per-day schedule grid sheets for offline lab days.
