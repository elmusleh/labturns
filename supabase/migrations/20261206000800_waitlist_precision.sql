-- Precise waitlist alerts: optional exact time slot (`slot_starts_at`) and minimum
-- seats needed (`min_seats`), plus partial unique indexes so a user can watch multiple
-- specific time slots independently without colliding.

alter table public.waitlist
  add column if not exists slot_starts_at timestamptz,
  add column if not exists min_seats integer not null default 1;

alter table public.waitlist
  drop constraint if exists waitlist_min_seats_check,
  add constraint waitlist_min_seats_check check (min_seats between 1 and 20);

alter table public.waitlist
  drop constraint if exists waitlist_slot_requires_session_check,
  add constraint waitlist_slot_requires_session_check check (slot_starts_at is null or session_id is not null);

drop index if exists public.waitlist_user_group_session;
drop index if exists public.waitlist_user_group_any;
drop index if exists public.waitlist_user_group_slot;

create unique index waitlist_user_group_slot
  on public.waitlist (user_id, lab_group_id, session_id, slot_starts_at)
  where session_id is not null and slot_starts_at is not null;

create unique index waitlist_user_group_session
  on public.waitlist (user_id, lab_group_id, session_id)
  where session_id is not null and slot_starts_at is null;

create unique index waitlist_user_group_any
  on public.waitlist (user_id, lab_group_id)
  where session_id is null and slot_starts_at is null;

-- Allow users to update their own waitlist row (e.g. changing min_seats).
drop policy if exists waitlist_own_update on public.waitlist;
create policy waitlist_own_update on public.waitlist for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
