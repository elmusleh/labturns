# Why LabTurns?

LabTurns is a lightweight, open-source scheduling layer built specifically for **university teaching labs with shared physical hardware**. This document explains the problem it solves, how it compares to existing tools in effort and fit, and when another tool is the better choice.

---

## The problem: the hardware bottleneck in teaching labs

In many hands-on engineering, robotics, electronics, and physics courses, a large class (often 100–200 students working in small teams) shares a small number of physical lab kits or test benches (often 3–5 units per experiment) across a handful of weekly lab sessions.

The bottleneck is **hardware, not room space**. Without live visibility into which kits are free and when:

- Most students arrive at the very start of the session, crowding the room while only a few teams can work.
- Instructors and tutors spend lab time directing traffic between benches instead of teaching.
- Students who wait an hour and still don't get a turn leave frustrated, and no one can see early enough whether extra optional sessions are needed before the report deadline.

---

## What a good teaching-lab solution must do

To work in a real university course without creating bureaucracy, a scheduling tool needs to satisfy seven practical requirements:

1. **Zero ongoing effort for the instructor** beyond approving the setup once.
2. **Stay voluntary:** walk-in access remains possible; a booking gives priority rather than locking anyone out.
3. **Live hardware visibility per time turn**, adjustable immediately when a unit breaks or extra equipment is added.
4. **Team and solo booking in one flow:** a team can reserve a bench together, while a solo student can join an open seat on a partially filled bench without wasting hardware.
5. **Self-healing no-shows and changes:** automatic reminders, 1-click cancellation, waitlist alerts, and fair booking limits so nobody has to police the schedule by hand.
6. **Privacy by design (GDPR-friendly):** store as little personal data as possible (no names, matriculation numbers, or grades), host in the EU if needed, and purge data automatically after the semester.
7. **Zero budget and reusable:** deployable without enterprise licences or long IT procurement cycles, and cleanly reusable for future semesters and other courses.

---

## Comparing the alternatives

Plenty of booking tools already exist — from university LMS plugins to commercial schedulers and cleanroom management suites. The table below compares twelve realistic approaches across **effort** (`None`, `Low`, `Medium`, `High`) and **teaching-lab fit**.

| Option | Instructor effort | Setup / IT effort | Weekly upkeep | Hardware + team/solo seats | Reminders & waitlist | Privacy (GDPR) | Cost | Reusable |
|---|---|---|---|---|---|---|---|---|
| **0. Walk-in only (do nothing)** | High *(traffic control)* | None | None | No | No | High *(no data)* | Free | Yes |
| **1. Paper sheet at the lab door** | Low | Low | Medium *(reprint)* | Partial | No | High *(offline)* | Free | Partial |
| **2. Book by email with coordinator** | None | None | High *(bottleneck)* | Manual | No | Medium | Free | No |
| **3. Shared spreadsheet** | None | Low | High *(overwrites)* | Partial | No | Low–Med | Free | Partial |
| **4. Chat polls (WhatsApp / Telegram)** | None | None | High *(buried)* | No | No | Low *(phone #s)* | Free | No |
| **5. University LMS (Moodle Scheduler / Choice)** | Medium | Medium *(plugins/roles)* | Medium | Partial *(rigid groups)* | Partial | High | Free | Yes |
| **6. Academic poll tools (DFN-Terminplaner)** | None | Low | Medium *(new poll/wk)* | Partial | No | High | Free | Partial |
| **7. Microsoft Bookings** | Medium | Medium *(IT licence)* | Low | Partial *(weak solo-in-team)* | Yes | High | Institutional | Yes |
| **8. Generic schedulers (Calendly / Cal.com)** | None | Low–High *(self-host)* | Low | Partial *(1:1 calendar model)* | Yes | Low–Med | Paid / Self-host | Yes |
| **9. Open-source resource schedulers (LibreBooking / MRBS)** | Low | High *(PHP/MySQL server)* | Low–Med | Partial *(no team QR claim)* | Partial | High | Self-host | Yes |
| **10. Research lab suites (NEMO / OpenIRIS / Clustermarket)** | High *(admin config)* | High *(IT / paid)* | Medium | Partial *(solo researchers)* | Yes | Med–High | Self-host / Paid | Yes |
| **11. LabTurns (hybrid with walk-in)** | **None** *(after 1× OK)* | **Low–Med** *(1× deploy; Low per lab)* | **Low** | **Yes** *(native)* | **Yes** *(native)* | **High** *(auto-purge)* | **Free** *(MIT)* | **Yes** |

> **Note:** Ratings for institutional tools (LMS plugins, Microsoft Bookings) depend on local university licences, installed plugins, and whether coordinators can be granted editing roles.

### Effort vs. teaching-lab fit at a glance

| Quadrant | Tools | Reality in a 100+ student lab |
|---|---|---|
| **Low setup, collapses at scale** | Walk-in only, paper sheet, email, shared spreadsheet, chat polls | Ready in 5 minutes, but breaks down under contention (overwrites, email floods, zero reminders, no hoarding caps). Best kept only as walk-in fallback or announcements. |
| **Official & compliant, rigid workflow** | Moodle Scheduler / Choice, DFN-Terminplaner, Microsoft Bookings | Strong institutional trust, but modelling rotating `hardware × turns × ad-hoc teams + solo joiners` requires awkward workarounds and manual upkeep. |
| **Powerful, heavy to run or pay for** | NEMO, OpenIRIS, QReserve, Clustermarket, LibreBooking, MRBS, self-hosted Cal.com | Built for cleanrooms, grant billing, safety SOPs, or generic meeting rooms — either enterprise-priced, server-heavy, or missing the shared-bench team flow. |
| **Purpose-built sweet spot** | **LabTurns** | Built directly around teaching-lab benches, flexible student teams, zero-friction domain OTP sign-in, automatic GDPR cleanup, and zero-cost managed hosting. |

---

## Why existing categories fall short

### 1. Ad-hoc & manual tools (walk-in, paper, email, spreadsheets, chat polls)
- **Strengths:** Zero onboarding, immediately familiar, no IT tickets.
- **Limitations:** Paper sheets only work on campus and get crossed out; coordinating 100+ students by email creates a single-person bottleneck and double-bookings; shared spreadsheets expose names, lack booking caps or waitlists, and suffer accidental overwrites; chat polls bury slots in scrollback and expose phone numbers.
- **Verdict:** Unsuitable as the primary scheduler at class scale — though **walk-in access** and a **printed door sheet** remain essential fallback layers underneath any online app.

### 2. University LMS & institutional tools (Moodle, DFN-Terminplaner, Microsoft Bookings)
- **Strengths:** Official university platforms, existing student accounts, straightforward data-protection story.
- **Limitations:**
  - **Moodle Scheduler** is built for time-bound 1:1 or fixed-group appointments (like office hours) rather than selecting a specific shared hardware unit with flexible team sizes; **Moodle Choice / Group Choice** handles static semester groups well but breaks down for rotating weekly turns, overlap detection, waitlists, and dynamic broken-kit adjustments.
  - **DFN-Terminplaner** (and similar academic poll tools) is great as a short-term interim poll hosted in Germany, but lacks reminders, waitlists, and hardware-group mechanics — and requires setting up fresh polls every week.
  - **Microsoft Bookings** is a capable official alternative *if* the university licence includes it and IT enables staff setup, but it is awkward for solo students joining partially filled team benches and cannot easily be administered by student tutors.
- **Verdict:** Solid official options when already provisioned for simple 1:1 slots, but clunky for shared hardware benches and ad-hoc student teams.

### 3. Generic & commercial schedulers (Calendly, Cal.com)
- **Strengths:** Polished UIs, reminders, and seat-based event types (Cal.com).
- **Limitations:** Modeled around *human calendars and meetings* rather than a grid of physical benches shared across hardware types. Useful group features in Calendly require paid plans and raise EU data-residency questions; self-hosting Cal.com takes as much operational effort as a dedicated app while still requiring awkward one-event-per-kit workarounds and lacking built-in university email domain scoping.
- **Verdict:** Great for office hours, poor fit for shared hardware turns.

### 4. Open-source resource schedulers (LibreBooking / Booked Scheduler, MRBS)
- **Strengths:** Purpose-built for reserving physical rooms and equipment on a grid; 100% open source.
- **Limitations:** Closest open-source cousins to LabTurns, but built on traditional PHP/MySQL server stacks that require campus server maintenance and full username/password account management. They do not natively model **always-open bench groups with smart solo-packing**, **signed teammate claim-a-seat QR links**, or **automatic post-semester GDPR data purging**.
- **Verdict:** Strong choice if your department already maintains a campus server for room/asset bookings; heavy if a single course or lab needs a zero-maintenance tool.

### 5. Research core-facility suites & lab SaaS (NEMO, OpenIRIS, QReserve, Clustermarket, Quartzy)
- **Strengths:** Industry standard for shared research infrastructure — safety training gates, SOP acknowledgements, physical power interlocks, grant/account billing, and service ticketing.
- **Limitations:** Built for trained individual researchers in cleanrooms and core facilities, not 150 undergraduates sharing five robotics kits in a 90-minute teaching slot. Commercial platforms are paid or have retired/restricted academic free tiers (e.g., Clustermarket ended its free academic plan; Quartzy dropped equipment scheduling; QReserve is enterprise-priced), and third-party SaaS adds data-processing overhead for student emails.
- **Verdict:** Massive overkill (or over-budget) for a teaching course.

---

## Why LabTurns is a hybrid layer — not a strict gatekeeper

A key design lesson from running real university labs is that **software should reduce friction, never become a new blocker**. LabTurns therefore operates as a thin coordination layer backed by two safety nets:

1. **LabTurns (main layer):** Students browse free seats without logging in, sign in with a 6-digit university email code, book alone or for a team, and receive automatic reminders and waitlist alerts.
2. **Walk-in access (always underneath):** Booking is voluntary and grants priority — empty seats and unclaimed benches remain usable by anyone present.
3. **Plan-B offline sheet (if anything fails):** One click exports a printable landscape schedule sheet and formatted Excel (`.xlsx`) workbook, so lab day continues smoothly even if Wi-Fi or the web app is unreachable.

---

## When *not* to use LabTurns

LabTurns is intentionally focused. Another tool is a better fit if you need:

- **Physical hardware power interlocks, safety certification gates, or grant billing** (cleanrooms, electron microscopes, nanofabs) → use **[NEMO](https://github.com/usnistgov/NEMO)** or **[OpenIRIS](https://openiris.io/)**.
- **Multi-day equipment lending, barcodes, and asset inventory checkout** (cameras, laptops, loaner kits) → use **[LibreBooking](https://github.com/LibreBooking/librebooking)**, **[Snipe-IT](https://snipeitapp.com/)**, or **Shelf**.
- **Simple 1:1 office hours or grading slots** where your university already provides Moodle Scheduler or Microsoft Bookings → use your existing institutional tool.

Use **LabTurns** when you run a **shared-hardware teaching lab** where teams and solo students share limited benches in rotating sessions, want zero-cost deployment and minimal coordinator upkeep, and care about strict GDPR data minimisation.

---

## Further reading

- How turns, bench groups, team/solo seats, QR claim links, waitlists, and privacy cleanup work in practice: [`HOW_IT_WORKS.md`](HOW_IT_WORKS.md)
- Rolling over to a new semester or setting up a new lab: [`SEMESTER_SETUP.md`](SEMESTER_SETUP.md)
- Deploying your own instance on Supabase + Vercel: [`SELF_HOSTING.md`](SELF_HOSTING.md)
- Technical architecture, database schema, and RLS/RPC invariants: [`ARCHITECTURE.md`](ARCHITECTURE.md)
