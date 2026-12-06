-- 1. Add optional per-session room contact person/info (e.g. lab assistant name/email).
-- 2. Expose session_contact in public_schedule().
-- 3. Remove empty "Labs 4–7" placeholder hardware group (and its unused lab rows) if it has no kits.

alter table public.sessions
  add column contact text;

comment on column public.sessions.contact is 'Optional room contact person or assistant info shown on the schedule.';

delete from public.labs
where lab_group_id in (
  select g.id from public.lab_groups g
  where g.name = 'Labs 4–7'
    and not exists (select 1 from public.kits k where k.lab_group_id = g.id)
);

delete from public.lab_groups g
where g.name = 'Labs 4–7'
  and not exists (select 1 from public.kits k where k.lab_group_id = g.id);

drop function public.public_schedule(timestamptz, timestamptz);
create function public.public_schedule(p_from timestamptz default date_trunc('day', now()), p_to timestamptz default date_trunc('day', now()) + interval '14 days')
returns table (
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort int,
  kit_label text,
  kit_available boolean,
  starts_at timestamptz,
  ends_at timestamptz,
  seats_total int,
  seats_taken int,
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people int,
  session_starts_at timestamptz,
  session_ends_at timestamptz,
  letter text,
  session_contact text
)
language sql
stable
security definer
set search_path = ''
as $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         (select s.seats_per_turn::int from public.settings s where s.id = 1),
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

grant execute on function public.public_schedule(timestamptz, timestamptz) to anon, authenticated;
