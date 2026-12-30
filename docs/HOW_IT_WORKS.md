# How LabTurns Works

This guide walks through how LabTurns works in practice — for instructors, lab coordinators, and students — from browsing live hardware availability to team QR links, walk-in fallbacks, and automatic post-semester data deletion.

For *why* LabTurns was built instead of using generic calendars or core-facility suites, see [`WHY_LABTURNS.md`](WHY_LABTURNS.md).

---

## 1. The three-layer operating model

LabTurns is designed so that software helps organize lab day without ever becoming a single point of failure:

1. **LabTurns (coordination & priority):** Shows live free hardware per session and time turn. Students book, move, resize, or cancel themselves; reminders and waitlist alerts run automatically.
2. **Walk-in access (always underneath):** Booking is voluntary and grants priority, not an exclusive lock. Open seats stay usable by walk-ins, and during an in-progress session walk-ins already using a kit keep priority.
3. **Plan-B offline sheet (backup on lab day):** Coordinators can print a landscape schedule sheet (`/[project]/schedule`) or download an identical formatted Excel (`.xlsx`) workbook at any time — including blank rows for walk-ins — so lab day runs smoothly even if the network fails.

---

## 2. Core building blocks

Every lab hosted in LabTurns follows a simple four-level structure:

```text
Physical Lab (e.g. /robotics-lab-cham)
├── Optional Courses                   (e.g. /mro-m-1-f26, /autsys-ws26-27 — own rules, invites & GDPR scope)
├── Hardware groups & physical units   (e.g. "Pendulum cart": 3 units; "Robot kit": 4 units — shared or course-only, with optional per-course booking modes)
└── Sessions (Official or Optional)    (e.g. Wed 09:45–13:00, Room C120 — course-only or shared with dynamic pool / split quotas)
    └── Time turns                     (e.g. 09:45–11:15, 11:15–12:45 — generated automatically)
        └── Bench groups (A, B, C…)    (room-unique letters; each letter = 1 physical unit, single-course per bench)
```

- **Multi-course labs with shared hardware:** When multiple courses share one physical lab room and hardware fleet, a Lab Admin manages all physical kits and sessions in one workspace under **Admin → Courses**, while each course keeps its own clean student URL, access list (domains or invite-only), booking rules, and optional GDPR-isolated Course Staff. Two courses can even book the same physical robot differently (e.g. 5-student bench vs solo), share optional sessions with either a dynamic first-come pool or per-course unit quotas (with optional timed auto-release before the session), and never double-book a physical unit or mix two courses on one bench.
- **Public schedule without sign-in:** Anyone with the lab or course link/code can view live sessions, bench letters, hardware labels, and free seat counts without logging in (unless `private_schedule` is enabled). Student emails are never shown publicly, and benches booked by another course on a shared session appear as muted `"other course"` blocks with zero PII.
- **Day-unique bench letters (`A, B, C…`):** Every bench across a session day gets its own clear letter (e.g., `A`–`G` in turn 1, `H`–`N` in turn 2) so teammates can simply say *"Meet me at Group B"* without confusion.
- **Dynamic hardware binding:** Empty benches start unassigned and bind to a specific hardware type when the first student books them (capped by the number of available physical units and any optional room limit).

![LabTurns live lab schedule showing sessions, bench groups, and free seats](screenshots/schedule.png)

---

## 3. Flexible turns: teams and solo students on the same bench

Instead of forcing teams to lock half-empty kits (which wastes scarce hardware), **bench groups stay open until full** (each hardware type sets its own group size, e.g. 5 at a pendulum cart, 3 at a robot). Both full teams and solo students share the exact same schedule cleanly:

```text
Time turn: 09:45 – 11:15   (5 seats per bench)

Group A · Robot kit     [■ ■ ■ ■ ■]   Full (5/5) — e.g. a team of 5, or 3 + 2 combined
Group B · Robot kit     [■ ■ ■ □ □]   3 booked, 2 free — solo joiners auto-match here first
Group C · (unassigned)  [□ □ □ □ □]   Empty bench — preserved for a full team or another kit
```

### Booking flow (3 steps)

After signing in once with a **passwordless 6-digit email code** (restricted to the lab's allowed email domains, plus optional Cloudflare Turnstile bot protection), a student clicks a time turn and picks:

1. **Hardware** (e.g., which physical kit or bench type they need)
2. **Number of people** (`1 — just me`, or `2` to `N` for a team)
3. **Bench group** (visual seat-box picker with a smart default)

![LabTurns booking screen with hardware selector, team size picker, and group selection](screenshots/book-hardware.png)

### Four built-in mechanics that keep benches full and fair

- **Smart best-fit packing:** When booking for `1` person, LabTurns automatically selects an existing open bench using that hardware (like `Group B` above) so empty benches (`Group C`) remain free for full teams — while still letting the student pick any open letter if they prefer.
- **Claim-a-seat link & QR code (for team bookings):** When one student reserves 2 or more seats, their Manage Booking page generates a **signed Claim-a-Seat link and QR code** (`/claim/[token]`). Teammates can scan or click it to claim 1 seat as their own (receiving their own reminders and ability to manage/cancel independently). Claiming is completely optional — if teammates never click it, nothing expires and the original booker keeps all seats.
- **Join-group link & QR code (for solo bookings):** When a solo student books 1 seat in an open bench, they get a **Join-Group link and QR code** pointing straight to that bench letter so friends can book into the same bench in two taps.
- **Fragmented-seat guidance:** If a team needs 4 seats and no single bench has 4 free, but 4+ seats are free across two benches (e.g. 2 in `Group A` and 2 in `Group B`), LabTurns tells them explicitly and suggests swapping benches in the room, asking the coordinator to consolidate a booking, or picking another turn.

---

## 4. Handling real-world lab friction

Lab schedules change constantly. LabTurns automates the most common edge cases so coordinators do not have to manage them by email:

| Real-world situation | How LabTurns handles it |
|---|---|
| **Need to move time or bench** | Atomic move (`move_booking` RPC): your old seat is kept until the new slot succeeds — no risk of losing your spot if someone else clicks first. |
| **Wrong hardware selected** | Same-time hardware switcher shows the exact resulting bench before saving. |
| **One teammate drops out** | Reduce **Number of people** (e.g., `4 → 3`) instead of cancelling the whole booking — the freed seat immediately triggers waitlist alerts while teammates keep their spots. |
| **Finished with the kit early** | During an active session, click **Free remaining time** so walk-ins or waiting students can take the kit right away. |
| **Forgot about tomorrow's lab** | Daily cron sends a **day-before reminder email** with a signed 1-click manage / free-seat link (`/r/[token]`) — works without signing in. |
| **Session is full** | Students join the **waitlist** for a hardware type (specific day or any upcoming day). Whenever a seat opens (cancel, move, seat reduction, or account deletion), waiting students are emailed (with a 10-minute anti-spam cooldown) and the first to book gets it. |
| **Slot hoarding or double-booking** | Enforced atomically in Postgres RPCs: configurable **max upcoming bookings**, optional **booking window** (e.g., opens *N* days ahead), **no overlapping times**, and row/advisory locks against race conditions. |
| **Hardware unit breaks** | Coordinator toggles the unit *Out of service* in **Admin → Hardware** (preserving history) — affected students are emailed automatically to rebook. |
| **Room changes** | Coordinator edits the session room in **Admin → Sessions** — booked students receive a room-change email automatically. |
| **Capacity running short** | Daily cron checks remaining seats against demand (plain arithmetic, no AI or external service) and emails the coordinator a **capacity warning** when extra optional slots may be needed. |

> **App rules vs. room policy:** LabTurns enforces capacity, overlaps, booking caps, and windows automatically in the database. In-room conventions — such as a **10-minute grace rule** (unclaimed turns go to walk-ins after 10 minutes) — are operational lab policies that coordinators can publish directly on the lab's `/guide` page (`Admin → Settings`).

---

## 5. Running a lab as coordinator

Everything course-specific is configuration — no code changes are needed to run a new course or roll over a semester:

1. **Create a lab (`/new`):** Starts in **Draft** status (visible only to staff) with a clean URL code (e.g. `/robotics-lab-s27`).
2. **Configure Hardware, Sessions, and Settings:** Add hardware groups/units, schedule official and optional sessions, set allowed email domains, seats per turn, turn duration, booking caps, and data retention dates.
3. **Add Staff:** Invite tutors or co-coordinators under **Admin → Staff** (they receive a welcome email with a direct link to `/admin`).
4. **Go Live & Share:** Switch status from **Draft** to **Live** and share the lab link or QR code.
5. **Lab Day Plan-B:** Print the landscape schedule sheet (`/[project]/schedule`) or export `.xlsx` / CSV from **Admin → Bookings**.

See [`SEMESTER_SETUP.md`](SEMESTER_SETUP.md) for the step-by-step semester checklist.

---

## 6. Privacy by design & data lifecycle

LabTurns is built around **data minimisation** so university data-protection reviews stay straightforward:

| Category | Details |
|---|---|
| **Stored** | University email address (for sign-in codes, reminders, waitlist alerts, and schedule notices) and booking/waitlist records (hardware, time, seat count). |
| **Never stored** | Student names, matriculation numbers, attendance records, or grades. |
| **Optional lab teams** | If a coordinator enables lab teams, the member emails of each auto-numbered team (`Team 1`, `Team 2`, …) are stored, visible only to that team and lab admins, and deleted with the lab's other personal data. |
| **Visibility** | Other students see **only seat counts** — never who booked a bench. Row Level Security (RLS) is enforced on every database table. |
| **Self-service deletion** | Any user can permanently delete their account and booking data at any time (with a live countdown showing the scheduled auto-delete date). |
| **Automatic post-semester purge** | A scheduled Postgres job (`pg_cron` → `purge_personal_data`) automatically wipes personal data after each lab's configurable `delete_after` date, and optionally deletes expired labs after `delete_project_after`. |

---

## Related documentation

- Why LabTurns was built & comparison with existing tools: [`WHY_LABTURNS.md`](WHY_LABTURNS.md)
- New semester & lab rollover checklist: [`SEMESTER_SETUP.md`](SEMESTER_SETUP.md)
- Self-hosting on Supabase + Vercel: [`SELF_HOSTING.md`](SELF_HOSTING.md)
- Technical architecture, routes, and database invariants: [`ARCHITECTURE.md`](ARCHITECTURE.md)
