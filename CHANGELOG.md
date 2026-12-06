# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Custom per-lab session types & refined Add Session modal** (`20261206000300_custom_session_types.sql`):
  - Replaced hardcoded `Official / Optional` session kinds with customizable per-lab `projects.session_types` (reusable dropdown with `No label`, inline `+ Add new type…` auto-saved on submit, and non-destructive chip management on **Admin → Sessions** so removing a type only hides it from future dropdowns without touching existing sessions).
  - Simplified the Repeat selector into a unified 5-option dropdown (`Does not repeat`, `Daily`, `Weekly`, `Monthly`, `Yearly`) that immediately expands step-by-step controls (no separate "Customize" button or date-stamped preset labels).
  - Upgraded admin modal framing (`border-2`, `shadow-2xl`, frosted backdrop, `94dvh` mobile height, `42rem` Add Session desktop width) and cleared the default Room / location field (with `<datalist>` suggestions from previously used rooms).
- **Unified Admin UX, Pagination & Session Duplication** (`src/lib/admin-prefs.ts`, `src/components/PageSizeSelect.tsx`, `src/components/SessionsControls.tsx`, `src/components/AddHardwareModal.tsx`, `src/components/ReserveSeatsModal.tsx`):
  - Unified the top-right modal pattern and section count pills across **Admin → Bookings** (`+ Reserve seats` modal, `All bookings` count pill), **Admin → Sessions** (`+ Add session` modal, `Recurring schedules` and `All sessions` count pills), and **Admin → Hardware** (`+ Add hardware` modal replacing the bottom form, `All hardware` count pill + unit summary), keeping the sticky `AdminNav` tab bar uncluttered.
  - Added cookie-persisted pagination (`10` per page default, `5 / 10 / 20 / 50` selector hidden automatically when `≤ 10` items, bottom `Showing X–Y of Z` + Prev/Next pager) across **Bookings**, **Sessions**, and **Hardware**.
  - Added **Duplicate** (copy icon) on every session card to open the pre-filled session modal right on the Sessions page, replaced the redundant top-bar `Rebuild future turns` button with a saved **Upcoming / All / Past** filter and **Soonest / Latest** sort toolbar (defaulting to `Upcoming`), and added unit tests in `tests/unit/admin-prefs.test.ts`.
- **Google Calendar–style Add Session modal & recurring sessions** (`20261206000200_recurring_sessions.sql`, `src/lib/recurrence.ts`, `src/lib/series.ts`, `src/components/AddSessionModal.tsx`):
  - Replaced the inline form on **Admin → Sessions** with a clean **`+ Add session`** modal dialog featuring optional session titles, Official/Optional type pills, live turn & seat capacity preview, room/location, description/note (up to 500 chars), collapsible turn & room options, and full recurrence configuration (**Daily / Weekly with weekday pills / Monthly by day or nth weekday / Yearly**, repeat interval, and **Never / On date / After N occurrences**).
  - Added **Recurring schedules** management on Admin → Sessions (live summary, Pause/Resume, and safe Stop repeating only vs. Stop & delete future sessions with student cancellation emails).
  - Added **admin-adjustable rolling open-session queue** (`projects.schedule_open_sessions_limit`, default `10`, configurable 1–50 or unlimited in **Admin → Settings**): keeps up to N upcoming sessions with free spots materialized and displayed on `/[project]`, automatically revealing the next session ahead whenever an earlier session fills up or passes, while always keeping a signed-in student's own bookings visible and offering a **Show later sessions** toggle.
  - Added a calendar-reminder hint on **Manage booking** and **My bookings** guiding students to use **Add to calendar** (`.ics`) for pre-session device alerts without draining SMTP quotas.
- Non-technical documentation: added [`docs/WHY_LABTURNS.md`](docs/WHY_LABTURNS.md) (teaching-lab hardware bottleneck, 12-option effort & fit comparison matrix, and when to use other tools) and [`docs/HOW_IT_WORKS.md`](docs/HOW_IT_WORKS.md) (three-layer hybrid model, bench groups, team/solo smart packing, claim/join QR links, Plan-B exports, and privacy lifecycle), linked from `README.md` and `AGENTS.md`.
- Security & maintenance setup: added `SECURITY.md`, `.github/dependabot.yml` (weekly grouped npm + GitHub Actions updates), and resolved moderate transitive Dependabot alerts (`glob` → `^14.0.6`, `uuid` → `^11.1.1`) via `package.json` overrides (`npm audit`: 0 vulnerabilities).
- Open-source prep: added MIT `LICENSE`, updated `README.md` for **LabTurns**, moved personal operator details in `src/lib/legal.ts` to `OPERATOR_*` environment variables, and added a `GitHub` source-code link in the footer (`GITHUB_REPO_URL`).
- Four email notification improvements: **session room-change emails** (`bookingRoomChanged` / `notifySessionRoomChanged`) when staff updates a session's room, **waitlist alerts on seat reduction** (`updateBooking`), **per-lab `Reply-To`** using each lab's `coordinator_email` (falling back to global `EMAIL_REPLY_TO`), and **staff welcome emails** (`staffAdded`) when someone is added under Admin → Staff.
- Reusable truncated **Pagination** component (`src/components/Pagination.tsx`, handles 2 to 1,000+ pages with ellipsis and Prev/Next arrows) applied to `/` Your labs and `/account` Administering / Joined sections; Lab Switcher dropdown capped to top 4 recent labs with "View all N labs →".
- Canonical domain redirect (`308`) from `mro-lab-booking.vercel.app` → `https://labturns.mawqiei.net` in `src/proxy.ts`.
- **Share lab** modal (`ShareLabButton`) with scannable QR code, Copy link, Copy code, Share on WhatsApp, native mobile share, Download QR (`.svg`), and Draft reminder — added to the lab schedule header, top-left Lab Switcher dropdown, `/` Your labs cards, Admin → Settings header, and `/account`.
- Platform-level **Account & settings** page (`/account`) showing signed-in email, labs administered, **Platform admins** (moved off `/`), and sole-admin-safe **Delete my account**.
- Self-service lab creation (`20261205002600_self_service_labs.sql`): any signed-in user can create a lab (up to 3 active labs for non-platform-admins), becoming its first admin; lab admins can permanently delete non-default labs via GitHub-style typed-code confirmation in **Admin → Settings → Danger zone**.
- WhatsApp (`https://wa.me/…`), Call, and Copy buttons on `/[project]/contact` for fast lab support.
- Optional `delete_project_after` date (`20261205002500_project_lifecycle.sql`, editable in Admin → Settings) so non-default projects can be automatically removed after personal data has been purged and archived.
- Automatic deletion countdown badge (`Auto-delete in N days`) and exact retention date inside **My bookings → Delete my account & data**.
- Formatted Excel (`.xlsx`) Plan-B export for Admin (`/[project]/admin/export?format=xlsx&scope=upcoming|all`, Bookings + per-day schedule grid sheets) and public schedule sheets (`/[project]/schedule/xlsx?day=all|YYYY-MM-DD&walkins=0|2|4`, seat counts only, no student emails) via `src/lib/excel.ts`.
- Platform-level Legal notice (`/impressum`, § 18(2) MStV) and footer link for the independent, non-commercial student volunteer model (`src/lib/legal.ts`, `src/app/(platform)/impressum/page.tsx`).

### Fixed
- Made the staff-cancellation alert on **My bookings** dismissible (`src/components/StaffCancelledBanner.tsx`): dismissed booking IDs are remembered per lab in `localStorage` so the banner stays dismissed once acknowledged, while automatically reappearing if a new booking is cancelled later.
- Fixed staff self-removal failing with `At least one admin must remain` when another admin existed (`20261206000100_fix_keep_one_staff_definer.sql`: made `keep_one_staff()` and `keep_one_admin()` `SECURITY DEFINER` so the `AFTER DELETE` trigger can see remaining admins under RLS; `removeAdmin` now redirects cleanly to the lab home when a non-platform-admin removes themselves).

### Changed
- Renamed remaining legacy `mro-lab-booking` / `mro_*` identifiers to `labturns` across `package.json`, `package-lock.json`, `.env.example`, `supabase/config.jsonc`, login flow cookies, schedule view storage keys (with legacy read fallback), scripts, and unit tests; schedule sign-in banner (`src/app/[project]/page.tsx`) now displays each lab's configured `allowed_domains` dynamically.
- Clarified on the booking confirmation banner, Manage booking page, and My bookings page that bookings are active immediately without an instant confirmation email (students receive a reminder email the day before and any room/schedule updates).
- Privacy notice now names Namecheap (Stellar hosting in the EU) and optional WhatsApp contact links explicitly; Privacy and Terms link to `/contact` and `/impressum` instead of repeating raw email addresses.
- Footer removes the redundant `Projects` link and shows the app version and automatic build/deploy date next to `© 2026 LabTurns`.
- Admin → Bookings now defaults to **All upcoming sessions** (with an **All sessions, incl. past** option) so coordinators see every active booking at once, with live booking/student counts, cross-session search, and UTF-8 BOM CSV + `.xlsx` exports.
- Print day sheet (`/[project]/schedule`) redesigned into a landscape Excel-style grid matching the downloadable `.xlsx` workbook 1-to-1, supporting single-day or **All upcoming days**, configurable blank walk-in rows (0 / 2 / 4), QR/rules toggle, and QR pointing directly to `/[project]` instead of `/now`.
- **Deployed 2026-12-05 (`labturns.mawqiei.net`)**: custom SMTP (`noreply@labturns.mawqiei.net` over SSL/TLS port 465, DKIM live, Supabase 6-digit code template + 150/hr cap, `AUTH_EMAIL_HAS_CODE=true`) and updated independent legal pages + `/impressum` deployed to production.
- Privacy notice and Terms of use rewritten for the independent student volunteer model: operator named as controller with BayLDA as supervisory authority, EU–US data transfer note (Supabase/Vercel) added, German-law liability clause added, and university/lecturer/DPO legal references removed from public legal pages and Admin → Settings (optional institution context kept).
- **Deployed 2026-12-05**: migrations `20261205002000` … `20261205002400` applied to production after a full backup, and the app with project URLs, multiple projects and the new home page is live. Old links redirect to `/mro-m-1-f26/…`; all bookings and settings kept.
- Rehearsed the 5 pending migrations (`20261205002000` … `20261205002400`) on a copy of the production data: data unchanged, booking rules work; results in `docs/MULTI_PROJECT_PLAN.md` Step 5.
- `scripts/configure-auth.mjs`: `EXTRA_SITE_URLS` keeps extra redirect origins allowed; `EMAIL_RATE_LIMIT` sets sign-in emails per hour (default 150, was a fixed 200) to stay under the mail server's 200/hour. `enable-turnstile.sh` now defaults to the new domain and keeps the old one allowed.

### Fixed
- Pressing **Send me a sign-in code** before Cloudflare's script had loaded (fast click or slow phone) showed "The human check didn't load" and needed a second press; the button now waits up to 10 s for the script.
- Local Supabase sign-in email subject still said "MRO Lab Booking" (`supabase/config.jsonc`); now "Your LabTurns sign-in code" like production.
- After renaming the project code, the header and footer now switch to the new code at once: they moved from the root layout into `SiteFrame`, rendered by the `[project]` layout and by a `(platform)` route group (sign-in, auth, claim, reminder links; URLs unchanged). Errors inside a project or platform page keep the header and footer (`ErrorView`).
- The "Pick new time or group" button and sign-out pointed at `/?…`, whose query would have been dropped by the new project redirect; they now link inside the project, and `/` keeps its query when redirecting. Admin return paths are now checked to be same-site.
- Fixed `deleteLabGroup` failing with a foreign-key error when removing empty hardware types (like `Labs 4–7`) by cleaning up unused `labs` rows first; removed the empty `Labs 4–7` placeholder via migration `20261205001400_session_contact_and_cleanup.sql`.
- Raised floating `BackToTop` button (`bottom-16 right-4 sm:bottom-6 sm:right-6`) so it never overlaps footer links on mobile.
- `Flash` notice banner (`?ok=signedout`, etc.) now immediately strips `ok`/`error` query params from the URL via `history.replaceState`, auto-dismisses success notices after 5 seconds, and provides a close `×` button so messages never get stuck in the URL.

### Added
- Custom domain prep for `labturns.mawqiei.net`: added to the Vercel project; `scripts/switch-domain.sh` (moves `SITE_URL` and Supabase Auth site URL/redirects, keeps the old `*.vercel.app` address allowed) and `scripts/enable-smtp.sh` (hidden password prompt, SMTP login check and test email, then Supabase SMTP + code template and Vercel `SMTP_*`, `EMAIL_FROM`, `AUTH_EMAIL_HAS_CODE`). DNS records and order of steps in `docs/DEPLOYMENT.md`.
- **Home page reworked around project codes**: projects are no longer listed publicly. Students open theirs with the code from their lecturer (`mro-m-1-f26`; capitals, spaces or a pasted link also work) and find it again under **Your projects**: on their account when signed in (new table `project_members`, migration `20261205002400_project_members.sql`, own rows only; also added when they book), on the device when not. Admins get **Manage projects** with Active / Archived tabs and Open, Settings, Archive/Restore and Delete (platform admins; type the code to confirm; never the default project). Privacy notice and sign-in text mention remembered projects; purge forgets them per project.
- Project page: the term (e.g. "Fall 2026/2027") is on its own line under the course name.
- **Multiple projects** (plan Steps 4–5; migration `20261205002300_projects.sql`): `settings` becomes `projects` (status Draft/Open/Closed/Archived, description, default project); every table carries `project_id` with composite foreign keys so no row can point into another project; `admins` → `platform_admins` plus per-project `project_staff`; all 35 functions and every RLS policy check admin rights per project; students book only in an Open project with one of its email domains; limits, capacity report, public schedule, emails, reminders and data deletion run per project (overlap checks stay across projects). The current course moves over as project `mro-m-1-f26` with all its data.
- **Platform home page** at `/` (the logo goes there); platform admins can add projects and manage platform admins (reworked the same day: see "Home page reworked around project codes"). **New project** page (`/new`) creates a Draft, optionally copying another project's hardware, labs, texts and rules; Admin → Settings gains Project status, Short description and "Create the next run".
- Sign-in returns to the page that asked for it (`/login?next=…`), accepts the email domains of every active project, and project staff.
- 11 cross-project database tests (`tests/db/projects.test.ts`) and a home-page browser test.
- **Browser smoke test** (Playwright 1.64.1, `tests/e2e/smoke.spec.ts`, `npm run test:e2e`): project URLs, old-link redirects, friendly 404 and security headers; then a new student signs in with the emailed code (read from Mailpit), books a seat, frees it and deletes the account. Runs in CI after the database tests.
- **LabTurns logo** (`assets/brand/labturns-mark.svg`, an "L" with a slot dot): header mark (`LogoMark`, follows dark mode), browser-tab icons (`src/app/icon.svg`, `favicon.ico` 16/32/48), iPhone home-screen icon, and a link-preview image (`opengraph-image`, shows the current project, e.g. "MRO-M-1 · Fall 2026/2027"). `node scripts/build-icons.mjs` re-renders the raster icons from the SVG. Removed the unused Next.js starter images from `public/`.
- **Add to home screen**: web app manifest (`src/app/manifest.ts`) opening the current project, with 192/512 icons and light/dark theme colours.
- **Project name in every email**: subject prefixed `[MRO-M-1]` (easy to filter in Outlook) and the footer names the project (`withProject()` applied once in `sendEmail`).
- **Content-Security-Policy** on every page (`src/lib/csp.ts`, set in `src/proxy.ts`): scripts only with this request's nonce (`'strict-dynamic'`), Cloudflare Turnstile as the only third party, no framing, plugins or foreign form targets. `CSP_MODE` env (`enforce` default, `report-only`, `off`) is an escape hatch that needs no code change. Checked locally with the policy enforced: sign-in with Turnstile, booking, QR code, admin, print and door-screen pages, no violations.
- **CI** (`.github/workflows/ci.yml`): lint, typecheck, unit tests and build on every push; a second job starts a throwaway local Supabase, applies all migrations + seed, checks `database.types.ts` matches them, and runs the database tests (fails instead of skipping if the stack is down).
- Friendly **not found** page (`src/app/not-found.tsx`) for unknown pages or mistyped project codes, with a button to the current project; malformed URLs (broken `%` escapes) now get a 404 instead of a 500.
- Unit tests for the old-link redirects: the rule now lives in `projectRedirectTarget()` (`src/lib/paths.ts`), used by the proxy; a failed settings read is no longer cached for a minute.
- **Project URLs**: every project page now lives under the project URL code, e.g. `/mro-m-1-f26/book`, `/mro-m-1-f26/admin/settings` (course code + term letter + 2-digit year). New admin field **Project URL code** (`settings.project_slug` + `previous_project_slugs`, migration `20261205002200_project_slug.sql`, reserved words rejected in the DB and the form). Pages moved to `src/app/[project]/`; all links, redirects, emails, `.ics` files and the door QR code use `projectPath()`/`projectHref()`. `/` opens the current project; old paths (`/book/…`, `/me`, `/admin/…`, `/help`), wrong letter case and former codes redirect from `src/proxy.ts` with the rest of the path kept (307, so browsers never cache them). Sign-in, `/claim/…`, `/r/…` and cron stay at the top level. Unknown codes are 404, including for the calendar and CSV routes.
- **LabTurns branding**: generic platform name (`src/lib/brand.ts`) in the top bar, page titles, emails, calendar files and auth templates, with the active project shown as a badge next to it (`MRO-M-1 · Fall 2026/2027`, short code on phones). No course or university name is hardcoded any more.
- Project identity and privacy fields in Admin → Settings (`course_code`, `institution_name`, `lecturer_name`, `dpo_contact`, `supervisory_authority`; migration `20261205002100_project_identity.sql`), filled into the Privacy and Terms pages, `/now`, the print sheet, share texts and `.ics` summaries.
- `docs/MULTI_PROJECT_PLAN.md`: plan to rebrand as LabTurns and support several projects (course runs/labs) at THD in one install, with checked domain, registrar and email-sender facts (university level explicitly out of scope).
- Admin-editable **Term / semester** label (`settings.term_label`, migration `20261205002000_term_label.sql`, default `Fall 2026/2027`) shown after the course name in the schedule hero eyebrow; empty hides it. Field lives in Admin → Settings → Course & booking defaults.
- Compact **View** dialog (`Boxes` with `S / M / L` size picker + clean `List` mode), bell icon on **Notify me**, shorter `Sign in` / `Book` labels, right-aligned toolbar & **Add to calendar** on mobile.
- Sticky `AdminNav` while scrolling, consistent full-width Admin Settings (split into 3 cards) & Staff pages, last-staff lockout UI safeguard, clearer Hardware `Save details` row, Upcoming/Past `<optgroup>`s in Admin Bookings, and GDPR self-service **Delete my account & data** on `/me`.
- **Schedule layout switcher (`Grid | Cards | List`)** persisted in `localStorage` (`ScheduleViewSwitch`, `ScheduleGroupList`, `GroupBlock`) with larger, thumb-friendly default touch targets (`3-per-row` on mobile with comfortable spacing) across `/` and `/now`.
- Mobile `DayNav` scroll arrows (`‹` / `›`), logged-out sign-in guidance banner and clickable sign-in routing on `/`, friendly `error.tsx` fallback, and `AutoRefreshOnFocus` on `/`.
- Streamlined 3-card **Manage booking** redesign with inline **Add to calendar**, unified **Share with teammates** card + scannable **QR code modal** (`QrModal`), combined **Change booking** card, and **Done early? Free remaining time** wording during ongoing turns.
- Admin-managed hardware **Used for (e.g. Labs 1–2)** labels shown on `/book/time`, optional per-session **Room contact** shown on `/` (migration `20261205001400_session_contact_and_cleanup.sql`), **Staff** tab rename, mobile-stacked Admin Bookings filter, clear `Cancel booking` buttons, and hidden empty time slots in Admin Bookings.
- Inline session `note` editing in Admin → Sessions, email/group search filter in Admin → Bookings, and one-tap **Add all to calendar** (`.ics` bundle at `/me/ics`) on My bookings.
- **Claim a seat** from a multi-seat team booking (`/claim/[token]`, atomic `claim_seat()` in migration `20261205001300_claim_seat.sql`): team bookers can copy a signed claim link on Manage Booking so teammates can take ownership of 1 seat independently (with confirmation email to the claimant and notice email to the original booker; zero expiry if unused, neither person can touch the other's seat afterwards). Also added a prominent "reduce seats" callout on Manage Booking's *Can't come?* card.
- Dedicated `/contact` page (coordinator email with **Copy email** + **Open email app** buttons and editable contact note from Settings; footer Contact now links to `/contact`), floating **Back to top (`↑`)** button, active-tab highlight in Admin (`AdminNav`), **"Your next turn"** quick strip and **"Only free spots"** filter on `/`, and relative time badges (`relativeTurn`) on `/` and `/me`.
- **Notify me (waitlist) alerts**: signed-in students can subscribe by hardware type to a specific full day/session or **Any upcoming session** via a modal on the schedule header and on full days (`NotifyMeButton`), manage alerts under `/me`, and admins can toggle the feature in Admin → Settings (`waitlist_enabled`, ON by default). Includes 10-minute anti-spam cooldown. Migration `20261205001200_waitlist_any_day_and_no_cutoff.sql`.
- Removed the 15-minute cutoff on ongoing bookings (ongoing turns remain bookable right up until `ends_at`) and moved optional admin hardware notes (`lab_groups.note`) off `/book/time` onto **Manage booking** (above Add to calendar) and confirmation/reminder emails, clearing pre-filled prep checklists so the professor's PDF stays the single source of truth.
- Editable schedule page text in Admin → Settings (`schedule_intro`, `schedule_end_title`, `schedule_end_note`, plus `course_name` eyebrow) via migration `20261205001100_schedule_copy.sql`.
- Unified button design tokens (`.btn`, `.btn-secondary`, `.btn-danger`, `.btn-sm`) with consistent hover states; converted all standalone Admin action links and `<Confirm>` triggers to proper buttons.
- Confirmation modals (`<dialog>`) for all critical actions including **Sign out**, admin cancel/delete/remove, and taking units out of service; deleting a session or cancelling a student's booking as admin now notifies all affected students by email (`session_deleted`, `admin_cancelled`).
- One-click **Copy link for teammates** button on Manage Booking (`/book/turn/[id]`) copying group details and a pre-filled booking URL.
- Allowed `@th-deg.de` alongside `@stud.th-deg.de` for staff/professor sign-in, populated concrete hardware prep checklists in `lab_groups.note`, closed new ongoing bookings in the final 15 minutes (`turn_ending_soon`), updated `/guide`, and pointed the printed `/schedule` door-sheet QR code to `/now`. Migration `20261205001000_domains_prep_and_cutoff.sql`.
- Live `/now` page: auto-refreshing (60 s) lab door status view showing the active/upcoming turns for today or the next scheduled session.
- "Before your turn" hardware notes (`lab_groups.note`) shown on `/book/time` and included in booking confirmation and reminder emails.
- OpenGraph metadata in `src/app/layout.tsx` for clean link previews when shared.

### Changed
- Admin overhaul: removed redundant `Overview` and `Print day sheet` tabs (`/admin` redirects to `/admin/bookings`, CSV export linked from Bookings); rebuilt `/admin/sessions` as mobile-friendly cards for narrow screens; refactored `/admin/bookings` to hardware-first manual reservation (time slot or auto, hardware type, student count, optional student email) and grouped active bookings by time and group letter; stripped all legacy Lab 1–7 forms from `/admin/hardware` so it focuses purely on hardware types, prep notes, and unit counts.
- Ongoing sessions stay bookable, resizable, and movable until `ends_at` (instead of locking at `starts_at`). Active turns display an **In progress** badge and remain full brightness with clickable groups, plus a walk-in priority note on the booking form.
- Group letters now continue sequentially across all turns in a session/day (e.g. `A–G` for turn 1, `H–N` for turn 2) so a letter uniquely identifies both hardware and time on that day; letters stay stable even after turn 1 ends. Migration `20261205000900_ongoing_and_day_letters.sql`.

### Documentation
- Added `docs/AI_HANDS_ON.md`, a complete continuation, operations, security, deployment and troubleshooting runbook for the next AI agent.
- Linked the runbook from the README, project agent instructions and development handoff.

### Changed
- Schedule: past sessions and times that already ended are hidden (students' own past visits stay in My bookings); the "Next" badge is replaced by "Today" on a session day.
- Manage page: separate cards for number of people, change time or group, change hardware (same time; shows the outcome before saving and keeps the same letter when the person is alone in it), add to calendar, and freeing.
- Moving: the booking being moved no longer blocks its own group or time (`withoutBooking()`), so a person can stay in their group or switch its hardware.
- Navigation: Schedule, Guide and one account menu (My bookings; Admin and Print day sheet for admins; Sign out). Print day sheet moved to the admin tabs.
- Footer reduced to one line: © 2026 MRO Lab Booking · Privacy · Terms · Contact.

### Added
- `docs/TEAM_INVITES_PLAN.md`: plan for inviting teammates by email (edge cases, privacy, data model); not built.

### Added
- Sign-in health check: the daily job sends a fake token to Supabase and emails the coordinator and admins if the Turnstile secret is wrong or the check is no longer enforced (`lib/health.ts`, `setupAlert` template). Manual check: `scripts/check-turnstile.sh`.

### Fixed
- The sign-in page promised a 6-digit code that Supabase's default email doesn't contain. It now says "open the link in this browser" until `AUTH_EMAIL_HAS_CODE=true` (set after custom SMTP).
- The human check showed "didn't load, check your connection" for every failure; it now explains Cloudflare's actual error (setup problem, challenge failed → retry or other browser, network).
- Sign-in always said "complete the I'm human check": Supabase held a wrong Turnstile secret (`invalid-input-secret`). `scripts/enable-turnstile.sh` now trims the input, rejects too-short keys and asks Cloudflare to confirm the secret before saving. A wrong secret now shows its own "setup problem" message and is logged.
- Schedule summary for a booked time read "You: group G / of 35 places"; it now reads "Your group: G / 28 of 35 places free".

### Changed
- The human check runs only when "Send me a sign-in code" (or "Send a new code") is pressed; Cloudflare shows a box only if needed and the form sends itself when the check passes. The token goes into our own hidden field (`HumanCheckButton`), so password-manager autofill can't interfere.

### Changed
- Students may book as often as they need (no per-hardware limit); an optional cap per student is in Admin → Settings ("Most upcoming bookings per student", empty = no limit). Overlapping bookings stay impossible.
- Groups always stay open until 5: the open/closed choice is gone; a booking is for 1–5 people ("1 — just me" … "5 — me and 4 teammates") and its size can change either way.
- Booking form: hardware names only, nothing chosen by default; groups appear once hardware is chosen.
- Manage page is the single place for a booking: number of people, change time/group/hardware (atomic `move_booking()`; the old place is kept if the move fails), add to calendar, and free it behind a confirmation dialog explaining what happens to teammates. My bookings shows only Manage.
- Schedule: info strip and "Free units" line removed; groups show "N free"; day list titled "Sessions". "How it works" renamed Guide (`/guide`, `/help` redirects) and now holds the key points.
- Migration `20261205000800_open_groups_moves.sql`.

### Changed
- Booking is per hardware, not per lab: students pick a time, a group letter and a hardware type (pendulum cart, Tumbller robot). Groups A…N are neutral (one per unit in service); the first booking gives a group its hardware and an emptied group frees its letter (`turns.letter`, `book_group()`, release trigger). One upcoming booking per hardware type. Room limits cleared: units are the only limit (hardware may be used in the lab, C120 or the room next door). Migration `20261205000700_hardware_groups.sql`; waitlist per hardware; capacity report counts visits per hardware.
- Booking page: one summary line, "You picked group X" banner, then hardware dropdown → group → team or just me; groups that can't take the chosen hardware are disabled with the reason.
- Schedule: neutral lettered blocks with hover lift, focus ring and an "Opening…" state after clicking; free units per hardware per time; four-point info strip (optional, walk-in, 10-minute rule, free your seat).
- Navigation: pill buttons with icons and active state, "How it works" and "Print day sheet" entries, phone menu. Footer: about, Use and Legal columns, copyright and "not an official THD website".
- My bookings: only bookings, each with Manage, Add to calendar and Free seat; waitlist; past visits. The "labs I've done" list is gone.
- Admin → Hardware: "Units in service" per hardware type (adds units, puts parked ones back, parks free ones; never cancels a booking).

### Added
- Manage page with share line, team edits, calendar download and freeing seats; `.ics` download (`/me/booking/[id]/ics`).
- Print day sheet with all groups per time, the rules and a QR code to the site (`qrcode`).
- "How it works" guide rewritten; new Terms of use page.

### Security
- Cloudflare Turnstile bot check is on in production: dedicated "MRO Lab Booking" widget, site key in Vercel, secret only in Supabase Auth (verified: requests without a token get `captcha_failed`). New `scripts/enable-turnstile.sh` sets or rotates the secret without showing it.

### Added
- Lettered groups: every unit at a time is a group of up to 5 named A, B, C… (stable for the day: hardware order, then unit label). The schedule shows each group as a lettered block of 5 boxes; clicking a letter books that group. `/book/time` is a three-step form (lab → group → team or just me); the team size follows the chosen group's free seats. Group letters show on the manage page (with a "tell your teammates" line) and in My bookings.
- Break between turns per session (`sessions.gap_minutes`, Admin → Sessions): Wednesdays are 09:45–11:15 and 11:30–13:00.

### Changed
- Wednesday room limit 70 (lab room 6 tables + classroom C120 8 tables = 14 groups of 5); the hardware remains the real limit. Fridays and Mondays stay at 30 (6 tables).
- Turn layout: the last turn of a session runs to the session end when less than a full turn is left (Friday 10:45–12:00), and official Wednesday sessions use two 90-minute turns (09:45–11:15, 11:15–13:00) with a built-in wrap-up buffer. Migration `20261205000500_turn_layout.sql` rebuilds turns of future sessions (booked turns are kept).

### Added
- Time-first schedule: each time is one row with all its places as seat boxes (room limit or hardware seats, whichever is smaller), "N free of M places" and a one-line hardware summary generated from the data. `/book/time` lets students pick their lab; labs whose hardware is all in use at that time are disabled with a message. Replaces the hardware-row table and `/book/slot`.
- Floating top bar with Schedule, My bookings, Print and Sign in; per-day "Sign in to book" and "Print sheet" links removed. `/schedule` is now a print page with a day picker and print button (defaults to the next session).
- End-of-schedule note with the final submission date (`settings.submission_date`, default 2027-01-22, editable in Admin → Settings).
- Day headers show the real session time (`public_schedule` returns `session_starts_at`/`session_ends_at`).

### Changed
- Day list renamed "Lab sessions". Professor question on turn length no longer assumes a break.
- Date-first booking by hardware: the schedule shows hardware types as rows (pendulum cart for Labs 1–2, Tumbller robot for Lab 3) and times as column headers; cells show only free seats. `/book/slot` books a hardware type at a time and `book_slot()` assigns the unit (teams get an empty one, single seats join people). Students pick their lab on that page; the lab tabs are gone and `/book` redirects home.
- Room limit per session (`sessions.max_people`, "people at once" across all hardware), enforced in `book_turn` and `update_booking`, shown as an "In the room" row, editable in Admin → Sessions. Seeded: 30 for the lab room on Fridays and Mondays, none on Wednesdays (lab room + classroom C120).
- Hardware names from the lab sheets: "Pendulum cart · Labs 1–2" (Cart 1–3) and "Tumbller robot · Lab 3" (Tumbller 1–4).
- Sign-in: 60-second cooldown with a visible countdown, separate "Send a new code" and "Use a different email address" buttons, buttons that disable while sending, and a server-side cooldown. A refused resend no longer breaks the email already on its way.
- Optional Cloudflare Turnstile "I'm human" check on sign-in (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`; secret configured in Supabase via `configure-auth.mjs`).
- Home page is now the full semester schedule: tabs per hardware group, a day jump list (sticky bar on phones, sidebar on wide screens), free seats per day, past sessions folded at the bottom. The booking page has the same day jump list and shows every upcoming session.
- Booking app (Next.js 16, Supabase, Tailwind): code-based sign-in for university emails, lab seat grid, team or solo booking, open/closed turns, change/cancel, waitlist, walk-in self-report, My bookings.
- Postgres booking rules with row and advisory locks (capacity, one upcoming booking per lab, no overlaps, closed turns), RLS on every table, domain check on sign-up, hashed-key rate limiter.
- Emails via Resend or SMTP: day-before reminders with signed one-click links, waitlist offers, staff-cancellation notices, capacity warning.
- Admin area: overview with capacity report, settings, labs & kits, sessions, per-session bookings with manual reservations, admins, CSV export.
- Public seat-count schedule with printable day sheets; privacy notice; rules & help page.
- Daily Vercel cron; pg_cron jobs for data retention and rate-limit cleanup.
- Unit tests (14) and database tests (12, including concurrency and RLS).
- Docs: DEVELOPMENT, DEPLOYMENT (with go-live checklist), SEMESTER_SETUP, MANDATE_REQUEST; `scripts/configure-auth.mjs`, `scripts/add-admin.mjs`.
- `docs/PROJECT_BRIEF.md`: context, decisions, booking model, privacy plan, research on iLearn Scheduler, DFN-Terminplaner, Microsoft Bookings and Cal.com, tech stack and open questions.
- `docs/options-study.html`: 11-option comparison for the professor.
- Optional `EMAIL_REPLY_TO`: student replies to app emails go to the coordinator's university inbox.
- `/auth/confirm` also accepts Supabase's default `?code=` sign-in link, so sign-in works before custom SMTP is set.

- Production demo: Supabase project in Frankfurt and Vercel deployment at https://mro-lab-booking.vercel.app (custom SMTP still pending).

### Changed
- `docs/DEPLOYMENT.md`: current production facts and setup gotchas; SUGGESTIONS: email plan (domain + Brevo) and secrets storage.
- `scripts/configure-auth.mjs` only sends email templates and the email rate limit when SMTP is configured (Supabase free plan rejects them otherwise).
- Filled README, AGENTS, PREFERENCES, GUIDELINES, ASSUMPTIONS and `.ai-sync` plan for MRO Lab Booking.
- Initial project scaffold with `.ai-sync/`, `AGENTS.md`, `ASSUMPTIONS.md`, `CHANGELOG.md`, `GUIDELINES.md`, `PREFERENCES.md`, `SUGGESTIONS.md`, `README.md`.
