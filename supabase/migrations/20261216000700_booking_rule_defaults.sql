-- Sensible default booking caps for newly created labs (never modifies existing labs).
-- Admins can change or clear either value to unlimited anytime in Admin -> Bookings -> Booking settings.

alter table public.projects
  alter column max_upcoming_bookings set default 3,
  alter column max_bookings_per_hardware set default 1;
