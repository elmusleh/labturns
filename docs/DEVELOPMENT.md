---
purpose: How to run, test and change the app locally
read_when: before running the app, writing code, or changing the database
owner: Mohammad El-Musleh (coordinator)
last_reviewed: 2026-12-05
---

# Development

## Requirements
Node 22+, Docker (for the local Supabase stack).

## First run
```bash
npm install
npm run db:start          # starts local Supabase in Docker (first run downloads images)
npm run db:reset          # applies supabase/migrations and supabase/seed.sql
cp .env.example .env.local  # then fill keys from `npx supabase status`
npm run admin:add -- you@stud.th-deg.de
npm run dev               # http://localhost:3000
```
Sign-in emails go to the local Mailpit inbox: http://127.0.0.1:54324. App emails (reminders, waitlist) also go there via SMTP port 54325.

## Checks (run before every commit)
```bash
npm run lint
npm run typecheck   # next typegen + tsc
npm test            # unit tests + database tests (database tests need the local stack)
npm run build
```

Browser smoke test (Playwright, against the local stack; sign-in codes are read from Mailpit):
```bash
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build   # Cloudflare's always-pass test key (or no key)
npm start -- -p 3100 &
npm run test:e2e        # E2E_BASE_URL defaults to http://localhost:3100; never point it at production
npm run build           # rebuild with your real .env.local before using the build again
```
CI (`.github/workflows/ci.yml`) runs all of the above on every push, with a throwaway Supabase on the runner.
Brand icons: edit `assets/brand/labturns-mark.svg`, then `node scripts/build-icons.mjs`.

For a complete continuation guide, including routes, booking invariants, production diagnostics, email state and safe AI-agent handoff, read [`AI_HANDS_ON.md`](AI_HANDS_ON.md).

## Where things live
| Path | What |
|---|---|
| `supabase/migrations/` | Schema, RLS, booking rules (`book_turn`, `update_booking`, `cancel_booking`), admin functions, capacity report, retention, rate limiter, pg_cron jobs |
| `supabase/seed.sql` | WS 2026/27 course data (labs, kits, sessions). No admins |
| `supabase/templates/sign-in.html` | Sign-in email (6-digit code + confirm link) |
| `src/app/` | Root layout (html/body only), `not-found.tsx`, metadata images, `/api/cron/daily` (loops over open projects). |
| `src/app/(platform)/` | Pages without a project in the URL: `/` (open by code, Your projects, `ManageProjects` for admins), `/new` (create/copy a project), `/login`, `/auth/*`, `/claim/[token]`, `/r/[token]`; header/footer via `SiteFrame slug={null}`. |
| `src/app/[project]/` | Project pages under `/{project code}/`: schedule, `/book`, `/book/turn/[id]`, `/me`, `/now`, `/schedule`, `/guide`, `/contact`, `/privacy`, `/terms`, `/admin/*`. The layout 404s any other code and renders the header/footer (`src/components/SiteFrame.tsx`); `src/proxy.ts` redirects old paths (rule: `projectRedirectTarget()` in `src/lib/paths.ts`). |
| `src/lib/` | Supabase clients, auth helpers, email, notifications, tokens, time (Europe/Berlin) |
| `tests/unit`, `tests/db` | Vitest. DB tests create throwaway `test-*@stud.th-deg.de` users and delete them |

## Design rules
- **Every booking rule is enforced in Postgres** (row lock on the turn plus a per-user advisory lock). The UI only shows the messages. Never let students write `bookings` directly.
- **RLS on every table.** `anon` gets only `public_schedule()` (seat counts).
- **Service-role client** (`createAdminClient`) only for emails, signed links, rate limiting and the cron job.
- **Cache Components is off** (`next.config.ts`): every page is per-user and request-time.
- After changing SQL: `npm run db:reset && npm run db:types`.
- Error codes raised in SQL (`raise exception 'turn_closed'`) map to messages in `src/lib/errors.ts`.
