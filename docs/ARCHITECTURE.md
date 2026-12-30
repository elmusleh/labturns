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

- **`projects` & optional `courses`** — one `projects` row represents a physical lab workspace (`project_slug`, `status` in `draft|open|closed`, `timezone`, hardware fleet, sessions, and lab defaults). A physical lab can optionally host multiple internal **`courses`** rows (`slug`, `previous_slugs`, `code`, `access_mode`, `allowed_domains`, `max_upcoming_bookings`, `max_bookings_per_hardware`, `teams_mode`, `delete_after`). Both lab slugs and course slugs share one globally unique top-level URL namespace (`/[slug]`), resolved by `requireRouteContext()` in `src/lib/project.ts`. Standalone single-course labs have 0 rows in `courses` and behave unchanged.
- **`lab_groups`, `lab_group_course_settings` & `kits`** — physical hardware categories (optionally scoped by `course_ids` or shared when `NULL`) and individual physical units (`available` flag). Per-course booking-mode/bench-size overrides live in `lab_group_course_settings` (read atomically via `_effective_group_config()`), so two courses can book the same physical kit in different modes (e.g. `seats` vs `solo`).
- **`session_series`, `sessions`, `session_hardware_quotas` & `turns`** — recurring schedules and materialized sessions (optionally scoped by `course_ids`, or shared across all/selected courses). Shared sessions default to a dynamic shared pool and optionally support per-course unit caps with opt-in timed auto-release (`release_before_hours`) in `session_hardware_quotas` / `session_series_hardware_quotas` (enforced via `_quota_info()`). `sessions_guard_booked_schedule()` atomically blocks schedule-time edits once active bookings exist, and `turns_project_slot_letter_uniq` + `_assign_letter()` enforce room-unique bench letters (`A, B, C…`) across overlapping sessions in the same physical lab.
- **`bookings`** — active/cancelled seat reservations (`seats`, `user_id`, `course_id`, `status`, `reminded_at`). Single-course benches (`group_other_course`) and cross-session physical kit exclusion (`_kit_is_physically_busy_other_turn()`) are enforced inside `book_turn()` / `book_group()`.
- **`waitlist`** — students waiting for a freed seat on a hardware type (specific session or any upcoming session, scoped by `course_id`), with 10-minute anti-spam cooldown (`notified_at`).
- **`project_staff` & `platform_admins`** — lab-wide admins (`course_id IS NULL`), GDPR-isolated Course Staff (`course_id = <uuid>`, restricted via Postgres RLS to their own course's bookings, invites, teams, waitlist, and course-only sessions), and platform-wide admins. Staff rows also hold an optional `title` and `room` (admins edit them) and `show_on_contact`, which only the person themselves can switch (`project_staff_guard()` trigger); anonymous visitors read opted-in staff through `public_staff_contacts()` (email, title, room only). `keep_one_staff()` and `keep_one_admin()` (`SECURITY DEFINER` triggers) ensure at least one lab admin always remains while allowing self-removal when another admin exists.
- **`project_members`** — tracks which labs/courses a user has opened/joined for the `/` directory and `/account`.
- **`email_usage`** — service-role-only daily UTC email counters (`sent_count`, `auth_count`, `failed_count`, `alerted_level`), updated atomically by `record_email_usage()` to drive `/account` platform health and 80% / 95% / 100% quota alerts.

### Invariants
- **All booking mutations run through SQL RPCs** (`book_turn`, `book_group`, `book_group_selected`, `move_booking`, `update_booking`, `cancel_booking`, `claim_seat`) with canonical advisory + row-level lock ordering (`session → hardware group → user → turn`) to prevent deadlocks and overbooking. Per-course/per-lab access (`allowed_domains` or `invite_only`) is enforced in `_require_bookable_course()` and `can_participate_in_course()`.
- **Zero-downtime lab merger** (`preview_merge_projects()`, `merge_projects_into_courses()`, `convert_project_to_multi_course()`) atomically merges two standalone labs into one multi-course workspace with zero cancelled bookings and both original top-level URLs preserved.
- **Data retention** runs in Postgres via `pg_cron` (`purge_personal_data`), clearing personal data per course or lab after `delete_after` (preserving sibling courses' data in multi-course labs), removing expired labs after `delete_project_after`, reclaiming untouched empty drafts after 30 days, and pruning `email_usage` older than 90 days.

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
