-- The project's URL code: every project page lives under /<project_slug>/…
-- (e.g. /mro-m-1-f26/book). One segment that carries course + term, so a new
-- run of the same course gets a new code (mro-m-1-f27) without clashing.
-- previous_project_slugs keeps old codes so links shared before a rename
-- still redirect to the current code.
alter table public.settings
  add column project_slug text not null default 'mro-m-1-f26',
  add column previous_project_slugs text[] not null default '{}';

alter table public.settings alter column project_slug drop default;

-- Lowercase letters/digits in hyphen-separated parts, 3–40 chars, and never a
-- name the platform itself uses at the top level of the URL.
alter table public.settings
  add constraint settings_project_slug_format check (
    char_length(project_slug) between 3 and 40
    and project_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and project_slug not in (
      'admin', 'api', 'app', 'auth', 'book', 'claim', 'contact', 'guide', 'help', 'login', 'logout',
      'me', 'new', 'now', 'privacy', 'project', 'projects', 'schedule', 'settings', 'signout',
      'static', 'terms', 'www', 'favicon.ico', 'robots.txt', 'sitemap.xml'
    )
  );
