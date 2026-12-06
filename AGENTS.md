# AI Agent Instructions — MRO Lab Booking

Independent project under `~/dev/`. See `~/dev/AGENTS.md` for shared rules.

## Project docs (standard set)
- `README.md` — project overview and setup.
- `AGENTS.md` — this file (agent instructions).
- `GUIDELINES.md` — coding standards and conventions.
- `PREFERENCES.md` — user/project preferences and owner knowledge profile.
- `ASSUMPTIONS.md` — AI-to-human ledger of unspoken assumptions and blind spots (read/update on non-trivial choices or spotted risks).
- `CHANGELOG.md` — change history (Keep a Changelog format).
- `SUGGESTIONS.md` — post-implementation suggestions ledger (with Priority, Effort, Reversibility, and Trigger to Act).
- `.ai-sync/` — HANDOFF.md, PLAN.md, PROGRESS.md (agent continuity).

## On Start
1. Read this file and `.ai-sync/HANDOFF.md` (if present).
2. Read `docs/PROJECT_BRIEF.md` before planning, coding or changing app behaviour — it is the single source of truth for context, decisions (D1–D11), privacy rules (P1–P10) and open questions.
3. Read `~/docs/agents/supabase.md` before any Supabase work. This app needs its **own** Supabase project (Frankfurt); never reuse the mawqiei.net or other projects.
4. Read `docs/DEVELOPMENT.md` before running or changing code or SQL; `docs/DEPLOYMENT.md` before touching production; `docs/SEMESTER_SETUP.md` when a semester ends.
5. Read `docs/TEAM_INVITES_PLAN.md` before building teammate invitations (design, edge cases, privacy; not built yet).
6. Read `docs/MULTI_PROJECT_PLAN.md` before platform-naming (LabTurns), domain, email-sender, de-branding or multi-project schema work (step-by-step plan, owner reviews each step).
7. Read `docs/AI_HANDS_ON.md` when taking over the project, debugging production, or needing the complete operational runbook.
8. Match existing code patterns in this project.

## Rules
1. This project is NOT synced to the phone (huge file count/storage) — keep it that way; don't add large binaries unless asked.
2. Run verification (build + typecheck) before stopping.
3. **Commit every completed change before reporting back** — stage explicit paths, never `git add -A`; a dirty `git status` claim of "done" is not done. Never commit another writer's in-flight edits. See `~/dev/AGENTS.md` § Commit After Every Implementation.
4. Document decisions; the next agent has zero context.

## .ai-sync
If `.ai-sync/` is missing in this project, create it (HANDOFF.md, PROGRESS.md, PLAN.md, sessions/) before starting work, using the scaffold from `~/dev/AGENTS.md`. Keep it updated on stop.

## Post-Implementation Suggestions
After each implementation, give the user up to 9 NEW potential improvements or next-step suggestions for this project, each with a priority percentage (how critical it is) and a plain-English what/why/how so a non-expert can judge them. Record unimplemented/deferred/skipped items in `SUGGESTIONS.md` and **delete** items once implemented (do not mark them done or keep a completed archive; `CHANGELOG.md` and git commits record completed work). Must not repeat already-done/suggested items; see `~/dev/AGENTS.md` § Post-Implementation Suggestions.

<!-- Updated: 2026-11-01 -->


## Agent Documentation Rules

When creating, finding, or updating Markdown docs for this project, follow `~/AGENTS.md` § Agent Documentation Rules: keep this file short, put topic detail in its own file with a `read_when` trigger, keep one owner per fact, search before creating a new file, and fix or delete stale docs.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
