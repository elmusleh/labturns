-- Per-lab participant access modes (open, domains, invite_only) + optional private schedule + email allow-list.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS access_mode text NOT NULL DEFAULT 'open'
    CHECK (access_mode IN ('open', 'domains', 'invite_only')),
  ADD COLUMN IF NOT EXISTS private_schedule boolean NOT NULL DEFAULT false;

-- Backfill existing labs that already configure allowed_domains to 'domains' mode.
UPDATE public.projects
SET access_mode = 'domains'
WHERE coalesce(cardinality(allowed_domains), 0) > 0
  AND access_mode = 'open';

CREATE TABLE IF NOT EXISTS public.project_allowlist (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND email <> ''),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, email)
);

CREATE INDEX IF NOT EXISTS project_allowlist_email_idx ON public.project_allowlist (email);

ALTER TABLE public.project_allowlist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS project_allowlist_admin ON public.project_allowlist;
CREATE POLICY project_allowlist_admin ON public.project_allowlist
  FOR ALL TO authenticated
  USING (public.is_project_admin(project_id))
  WITH CHECK (public.is_project_admin(project_id));

GRANT SELECT, INSERT, DELETE ON TABLE public.project_allowlist TO authenticated;
GRANT ALL ON TABLE public.project_allowlist TO service_role;

-- Keep the unit-loan request guard intact when this migration is applied to a
-- database whose 000500 policy was created before the ownership checks landed.
DROP POLICY IF EXISTS kit_loans_own_request ON public.kit_loans;
CREATE POLICY kit_loans_own_request ON public.kit_loans
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'requested'
    AND approved_at IS NULL
    AND returned_at IS NULL
    AND staff_note IS NULL
    AND borrower_email = lower(auth.jwt() ->> 'email')
    AND EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id = project_id AND p.borrowing_enabled = true
    )
    AND EXISTS (
      SELECT 1 FROM public.kits k
      WHERE k.id = kit_id AND k.project_id = kit_loans.project_id
    )
  );

-- Checks whether the current signed-in user's email is on a lab's invite list (without exposing the table).
CREATE OR REPLACE FUNCTION public.is_project_invited(p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.project_allowlist a
    WHERE a.project_id = p_project_id
      AND a.email = lower(coalesce((SELECT auth.jwt() ->> 'email'), ''))
  );
$$;

REVOKE ALL ON FUNCTION public.is_project_invited(uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_project_invited(uuid) TO service_role;
GRANT ALL ON FUNCTION public.is_project_invited(uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_project_invited(uuid) TO anon;

-- Update participation check used by waitlist RLS and client checks.
CREATE OR REPLACE FUNCTION public.can_participate_in_project(p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
declare
  v_p record;
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_domain text := split_part(v_email, '@', 2);
begin
  if public.is_project_admin(p_project_id) then
    return true;
  end if;
  select p.status, p.access_mode, p.allowed_domains into v_p from public.projects p where p.id = p_project_id;
  if not found or v_p.status <> 'open' or v_email = '' then
    return false;
  end if;
  if v_p.access_mode = 'invite_only' then
    return public.is_project_invited(p_project_id);
  end if;
  if coalesce(cardinality(v_p.allowed_domains), 0) > 0 then
    return v_domain = any (v_p.allowed_domains);
  end if;
  return v_domain <> '';
end;
$$;

-- Update booking guard: invite_only uses the invite list; every other mode keeps the domain list rule.
CREATE OR REPLACE FUNCTION public._require_bookable(p_project_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
declare
  v_p record;
  v_email text := lower(coalesce((select auth.jwt() ->> 'email'), ''));
  v_domain text := split_part(v_email, '@', 2);
begin
  select p.status, p.access_mode, p.allowed_domains into v_p from public.projects p where p.id = p_project_id;
  if not found then
    raise exception 'turn_not_found' using errcode = 'P0001';
  end if;
  if public.is_project_admin(p_project_id) then
    return;
  end if;
  if v_p.status <> 'open' then
    raise exception 'project_closed' using errcode = 'P0001';
  end if;
  if v_p.access_mode = 'invite_only' then
    if not public.is_project_invited(p_project_id) then
      raise exception 'invite_required' using errcode = 'P0001';
    end if;
    return;
  end if;
  if coalesce(cardinality(v_p.allowed_domains), 0) > 0 and not (v_domain = any (v_p.allowed_domains)) then
    raise exception 'domain_not_allowed' using errcode = 'P0001';
  end if;
end;
$$;

-- Enforce private_schedule inside public_schedule() so direct RPC calls cannot read hidden schedules.
CREATE OR REPLACE FUNCTION public.public_schedule(
  p_project_id uuid,
  p_from timestamp with time zone DEFAULT date_trunc('day'::text, now()),
  p_to timestamp with time zone DEFAULT (date_trunc('day'::text, now()) + '14 days'::interval)
)
RETURNS TABLE(
  session_id uuid,
  session_kind text,
  session_room text,
  session_note text,
  lab_group text,
  lab_group_sort integer,
  kit_label text,
  kit_available boolean,
  starts_at timestamp with time zone,
  ends_at timestamp with time zone,
  seats_total integer,
  seats_taken integer,
  closed boolean,
  turn_id uuid,
  lab_group_id uuid,
  session_max_people integer,
  session_starts_at timestamp with time zone,
  session_ends_at timestamp with time zone,
  letter text,
  session_contact text,
  session_title text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  select se.id, se.kind, se.room, se.note, g.name, g.sort, k.label, k.available,
         t.starts_at, t.ends_at,
         g.seats_per_turn::int,
         coalesce(agg.taken, 0)::int,
         coalesce(agg.closed, false),
         t.id, g.id, se.max_people::int, se.starts_at, se.ends_at, t.letter, se.contact, se.title
  from public.turns t
  join public.kits k on k.id = t.kit_id
  join public.lab_groups g on g.id = k.lab_group_id
  join public.sessions se on se.id = t.session_id
  join public.projects p on p.id = t.project_id
  left join lateral (
    select sum(b.seats) as taken,
           bool_or(not b.open_to_join and b.kind in ('team', 'reserved')) as closed
    from public.bookings b
    where b.turn_id = t.id and b.status = 'active'
  ) agg on true
  where t.project_id = p_project_id
    and (
      not (p.access_mode = 'invite_only' and p.private_schedule)
      or (select auth.role()) = 'service_role'
      or public.is_project_admin(p_project_id)
      or public.is_project_invited(p_project_id)
    )
    and not se.cancelled
    and t.starts_at >= p_from
    and t.starts_at < p_to
    and p_to - p_from <= interval '200 days'
  order by t.starts_at, g.sort, k.label;
$$;

-- Include project_allowlist (and keep 000500's kit_loans cleanup) in automatic GDPR cleanup.
CREATE OR REPLACE FUNCTION public.purge_personal_data(p_force boolean DEFAULT false, p_project_id uuid DEFAULT NULL::uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
declare
  v_project record;
  v_cutoff timestamptz;
  v_projects int := 0;
  v_rolling_bookings int := 0;
  v_deleted_projects int := 0;
  v_abandoned_drafts int := 0;
  v_users int;
  v_rows int;
begin
  -- Step 1a: semester-mode projects past delete_after -> purge all personal data and archive.
  for v_project in
    select p.id from public.projects p
    where p.purged_at is null
      and p.retention_mode = 'semester'
      and (p_project_id is null or p.id = p_project_id)
      and (p_force or current_date > p.delete_after)
  loop
    delete from public.bookings b where b.project_id = v_project.id;
    delete from public.waitlist w where w.project_id = v_project.id;
    delete from public.walkin_done w where w.project_id = v_project.id;
    delete from public.project_members m where m.project_id = v_project.id;
    delete from public.project_allowlist a where a.project_id = v_project.id;
    delete from public.kit_loans l where l.project_id = v_project.id;
    update public.projects set purged_at = now(), status = 'archived' where id = v_project.id;
    v_projects := v_projects + 1;
  end loop;

  -- Step 1b: rolling-mode active projects -> purge only old past records, keep lab & upcoming bookings alive.
  for v_project in
    select p.id, p.rolling_retention_days from public.projects p
    where p.retention_mode = 'rolling'
      and p.status <> 'archived'
      and (p_project_id is null or p.id = p_project_id)
  loop
    v_cutoff := now() - make_interval(days => v_project.rolling_retention_days);

    delete from public.bookings b
    where b.project_id = v_project.id
      and exists (
        select 1 from public.turns t
        where t.id = b.turn_id
          and t.ends_at < v_cutoff
      );
    get diagnostics v_rows = row_count;
    v_rolling_bookings := v_rolling_bookings + v_rows;

    delete from public.waitlist w
    where w.project_id = v_project.id
      and (
        (w.session_id is not null and exists (
          select 1 from public.sessions s
          where s.id = w.session_id
            and s.ends_at < v_cutoff
        ))
        or (w.session_id is null and w.created_at < v_cutoff)
      );

    delete from public.walkin_done w
    where w.project_id = v_project.id
      and w.created_at < v_cutoff;

    delete from public.kit_loans l
    where l.project_id = v_project.id
      and l.status in ('returned', 'declined')
      and coalesce(l.returned_at, l.created_at) < v_cutoff;

    delete from public.project_members m
    where m.project_id = v_project.id
      and m.added_at < v_cutoff
      and not exists (select 1 from public.bookings b where b.project_id = v_project.id and b.user_id = m.user_id)
      and not exists (select 1 from public.waitlist w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (select 1 from public.walkin_done w where w.project_id = v_project.id and w.user_id = m.user_id)
      and not exists (
        select 1 from auth.users u
        join public.project_staff ps on ps.project_id = v_project.id and lower(ps.email) = lower(u.email)
        where u.id = m.user_id
      );
  end loop;

  -- Step 2: delete already-purged projects past delete_project_after.
  delete from public.projects p
  where p.purged_at is not null
    and p.delete_project_after is not null
    and (p_project_id is null or p.id = p_project_id)
    and current_date > p.delete_project_after;
  get diagnostics v_deleted_projects = row_count;

  -- Step 2b: on scheduled runs, reclaim untouched empty drafts older than 30 days.
  if p_project_id is null and not p_force then
    delete from public.projects p
    where p.status = 'draft'
      and not p.is_default
      and p.updated_at < now() - interval '30 days'
      and not exists (select 1 from public.sessions s where s.project_id = p.id)
      and not exists (select 1 from public.bookings b where b.project_id = p.id);
    get diagnostics v_abandoned_drafts = row_count;
  end if;

  -- Step 3: remove accounts with no remaining data anywhere after 30 days of inactivity.
  delete from auth.users u
  where lower(u.email) not in (select a.email from public.platform_admins a)
    and lower(u.email) not in (select s.email from public.project_staff s)
    and not exists (select 1 from public.bookings b where b.user_id = u.id)
    and not exists (select 1 from public.waitlist w where w.user_id = u.id)
    and not exists (select 1 from public.walkin_done w where w.user_id = u.id)
    and not exists (select 1 from public.kit_loans l where l.user_id = u.id and l.status in ('requested', 'active'))
    and (p_force or coalesce(u.last_sign_in_at, u.created_at) < now() - interval '30 days');
  get diagnostics v_users = row_count;

  -- Step 4: keep email_usage tidy (keep last 90 days of daily counters).
  delete from public.email_usage where day < current_date - 90;

  if v_projects = 0 and v_rolling_bookings = 0 and v_deleted_projects = 0 and v_abandoned_drafts = 0 and v_users = 0 then
    return 'not_due';
  end if;
  return format(
    'purged %s project(s); %s rolling booking(s); %s project(s) deleted; %s draft(s) reclaimed; %s accounts deleted',
    v_projects, v_rolling_bookings, v_deleted_projects, v_abandoned_drafts, v_users
  );
end;
$$;

revoke execute on function public.purge_personal_data(boolean, uuid) from public, anon, authenticated;
grant execute on function public.purge_personal_data(boolean, uuid) to service_role;
