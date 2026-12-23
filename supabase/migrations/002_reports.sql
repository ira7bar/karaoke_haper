-- Bug reports and suggestions from the public page. Safe to run more than once.
create table if not exists public.karaoke_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  message text not null,
  name text,
  image_path text -- in the private karaoke-reports bucket
);

-- No policies: only the server, which uses the service role, can read or write.
alter table public.karaoke_reports enable row level security;
grant all on public.karaoke_reports to service_role;
