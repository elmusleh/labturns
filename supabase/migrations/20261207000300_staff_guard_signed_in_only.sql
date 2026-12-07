-- The "only the person can publish themselves" rule is for people using the app. Direct database
-- maintenance (SQL editor, migrations, the service role) has no signed-in user and may fix any row.

create or replace function public.project_staff_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.email <> old.email or new.project_id <> old.project_id then
    raise exception 'staff_identity_fixed' using errcode = 'P0001';
  end if;
  if new.show_on_contact is distinct from old.show_on_contact
     and coalesce(auth.jwt() ->> 'role', '') = 'authenticated'
     and new.email <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'only_self_can_publish' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.project_staff_guard() from public, anon, authenticated;
