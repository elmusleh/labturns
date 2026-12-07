-- Staff profiles: a job title and a room for each staff member, and an opt-in to appear on the
-- lab's public Contact page. Still email only: no names or phone numbers are stored for staff.

alter table public.project_staff
  add column title text check (title is null or char_length(title) between 1 and 60),
  add column room text check (room is null or char_length(room) between 1 and 80),
  add column show_on_contact boolean not null default false;

comment on column public.project_staff.title is 'Role shown to students, e.g. Lab assistant or Supervisor (optional).';
comment on column public.project_staff.room is 'Where to find this person, e.g. B 1.23 (optional).';
comment on column public.project_staff.show_on_contact is 'Listed on the public Contact page. Only the staff member can switch this on or off.';

-- Admins of the lab may edit its staff rows (title, room).
create policy "project_staff_update" on public.project_staff for update to authenticated
  using (public.is_project_admin(project_id))
  with check (public.is_project_admin(project_id));

-- Publishing an email is the person's own choice, and a row's identity never changes.
create or replace function public.project_staff_guard() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.email <> old.email or new.project_id <> old.project_id then
    raise exception 'staff_identity_fixed' using errcode = 'P0001';
  end if;
  if new.show_on_contact is distinct from old.show_on_contact
     and coalesce(auth.role(), '') <> 'service_role'
     and new.email <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'only_self_can_publish' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.project_staff_guard() from public, anon, authenticated;

create trigger project_staff_guard before update on public.project_staff
  for each row execute function public.project_staff_guard();

-- What the public Contact page may show: only staff who opted in, and only email, title and room.
create or replace function public.public_staff_contacts(p_project_id uuid)
  returns table (email text, title text, room text)
  language sql stable security definer set search_path = ''
as $$
  select s.email, s.title, s.room
  from public.project_staff s
  where s.project_id = p_project_id and s.show_on_contact
  order by s.title nulls last, s.email;
$$;
grant execute on function public.public_staff_contacts(uuid) to anon, authenticated;
