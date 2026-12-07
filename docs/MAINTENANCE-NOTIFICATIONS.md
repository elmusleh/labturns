# Maintenance Notifications (Notes)

> Status: design/ops note for later. No broadcast feature is implemented in LabTurns today.

## Question

If a developer/admin needs to announce planned maintenance, how do they notify signed-in or registered users, and is that normal/legal?

## Current state in LabTurns

- LabTurns has **no "message all users" admin feature**.
- User emails are primarily stored in **Supabase Auth** (`auth.users`). Most app tables store `user_id` (bookings, waitlist, project members, kit loans), while some tables store emails directly (`platform_admins`, `project_staff`, `project_allowlist`).
- Outbound email already goes through `src/lib/email/send.ts` / `src/lib/notify.ts` using the configured SMTP/Resend setup. It is designed for transactional messages (confirmations, reminders, alerts), not bulk broadcasts.
- Operational constraint: the current email plan/quota is small (see `.ai-sync/HANDOFF.md` notes; project has hit a daily quota before). A broadcast can exhaust quota or fail partially.

## How to identify recipient emails (technical)

Use a **server-side, privileged** path only (never expose emails to normal UI):

- **All registered users:** list users via Supabase Auth Admin API (`createAdminClient()` / `src/lib/supabase/admin.ts`) or authorized Supabase dashboard access.
- **Users affected by one lab:** query lab-related rows (bookings/waitlist/project members/kit loans/staff) and resolve emails server-side; only include users who are actually affected.
- **Do not** export addresses to ad-hoc spreadsheets, personal inboxes, or shared files. Minimize access and keep an audit trail.

## Is it normal?

- **Normal:** service/operational notices (planned maintenance, downtime, degraded service, security incidents, important service changes) sent to affected users.
- **Not normal / risky:** using service emails for unrelated marketing, messaging a much broader audience than necessary, or exposing the recipient list.

## Legal / privacy (EU/GDPR context, not legal advice)

This depends on jurisdiction, the privacy notice, and the reason for the message.

- Maintenance/security notices are often treated as **service communications** (legitimate interest and/or contract-related), but they must still follow data-minimization and purpose-limitation rules.
- Marketing/promotional messages are different and usually require consent.
- Before sending a broad notice, confirm with the project owner/DPO/privacy notice:
  - Is this purpose covered by `/privacy` / `/terms`?
  - Is the audience limited to affected users?
  - Is the message content strictly service-related?
  - Is there a contact channel for questions?

## How it should happen (recommended)

1. **Define audience narrowly** (e.g. users with upcoming bookings in affected lab, or all active users) and document why.
2. **Prefer in-product notice first** (site banner/status line) so users see it without an inbox blast.
3. **If email is needed**, send individually through the existing server-side email pipeline (`src/lib/email/send.ts`), not manual To/CC lists.
4. **Safety controls for any future tool:**
   - admin-only action (platform admin)
   - dry-run / recipient count preview
   - explicit audience selector
   - subject/body template with maintenance window + timezone + impact + contact
   - batching + rate/quota awareness (current quota is limited)
   - idempotency / "already sent" record
   - logging/audit (who sent, when, audience, template version) without storing unnecessary personal data
5. **Do not leak recipients:** never use CC; send one message per recipient (or a vetted provider batch API with per-recipient addressing).
6. **After sending:** record outcome (sent/failed counts) and keep the message text for accountability.

## Smallest safe implementation shape (if built later)

- Server action or script: `sendMaintenanceNotice({ audience, projectId?, subject, body, dryRun })`
- Audience options: `platform_admins`, `project_staff`, `users_with_upcoming_bookings`, `all_registered_users` (highest risk/cost).
- Resolve recipients server-side with service role; dedupe lowercase emails.
- Dry-run returns count + sample domains (not full list) unless explicitly authorized.
- Real send uses existing `sendEmail()` with throttling and quota checks.
- Add tests for audience selection/dedupe/dry-run; do not test by sending real mail.

## Related code/docs

- `src/lib/supabase/admin.ts` — service-role Supabase client (privileged, server-only)
- `src/lib/email/send.ts` — email transport (SMTP/Resend), logs failures, no throw
- `src/lib/notify.ts` — transactional notification orchestration/templates usage
- `src/lib/email/templates.ts` — email templates
- `docs/ARCHITECTURE.md` — email pipeline / data model
- `.ai-sync/HANDOFF.md` — operational notes (quota/alerts)
- `SUGGESTIONS.md` — existing follow-ups (avoid duplicating)
