---
purpose: How to run, test, and change LabTurns locally
read_when: before running the app, writing code, or changing the database
last_reviewed: 2026-12-06
---

# Development

## Requirements

- Node.js 22+
- Docker (for the local Supabase stack)

## First run

```bash
npm install
npm run db:start          # starts local Supabase in Docker (first run downloads images)
npm run db:reset          # applies supabase/migrations and supabase/seed.sql
cp .env.example .env.local  # fill Supabase keys from `npx supabase status`
npm run admin:add -- you@stud.th-deg.de
npm run dev               # http://localhost:3000
```

Sign-in emails go to the local Mailpit inbox at `http://127.0.0.1:54324`. App emails (reminders, waitlist, room changes) also go there via SMTP port `54325`.

## Verification (run before every commit)

```bash
npm run lint
npm run typecheck   # next typegen + tsc --noEmit
npm run test:unit   # fast Vitest unit tests
npm test            # unit tests + database tests (DB tests require local Supabase stack)
npm run build
```

### Browser smoke test (Playwright, against local stack)

```bash
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build
npm start -- -p 3100 &
npm run test:e2e        # E2E_BASE_URL defaults to http://localhost:3100; never point at production
npm run build           # rebuild with your real .env.local afterwards
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, unit tests, DB tests, and Playwright smoke tests on every push against a throwaway Supabase instance.

## SQL migrations & generated types

1. Add a new timestamped migration under `supabase/migrations/`.
2. Test locally and regenerate TypeScript types:
   ```bash
   npm run db:reset
   npm run db:types
   npm run test:db
   ```
3. Push to a linked remote Supabase project with `npx supabase db push --remote`.

## Brand icons

Edit `assets/brand/labturns-mark.svg`, then run:

```bash
node scripts/build-icons.mjs
```

## Further reading

- Architecture, routes, RLS/RPC invariants, email triggers, and UI conventions: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Production deployment & self-hosting: [`SELF_HOSTING.md`](SELF_HOSTING.md)
- Rolling over to a new semester: [`SEMESTER_SETUP.md`](SEMESTER_SETUP.md)
