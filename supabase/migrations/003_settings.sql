-- Auto-approve mode for the admin page. Safe to run more than once.
create table if not exists public.karaoke_settings (
  id int primary key default 1 check (id = 1), -- always a single row
  auto_approve_until timestamptz -- new videos are published without review until then
);
insert into public.karaoke_settings (id) values (1) on conflict do nothing;

-- No policies: only the server and the worker, which use the service role, can read or write.
alter table public.karaoke_settings enable row level security;
grant all on public.karaoke_settings to service_role;
