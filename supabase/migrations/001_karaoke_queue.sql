create extension if not exists pgcrypto;

create table if not exists public.karaoke_songs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- User input
  query_text text not null,
  source_url text,
  language text not null default 'he' check (language in ('he', 'en', 'other')),
  requester_note text,

  -- Queue state machine
  status text not null default 'pending' check (
    status in (
      'pending',
      'processing',
      'uploaded_private',
      'approved',
      'rejected',
      'failed'
    )
  ),
  attempts int not null default 0,
  locked_by text,
  locked_at timestamptz,

  -- Pipeline artifacts & metadata
  title text,
  artist text,
  lyrics_text text,
  lyrics_source text, -- e.g. 'shironet', 'manual', 'fallback'
  youtube_video_id text,
  youtube_url text,
  preview_image_url text,
  error_message text
);

create index if not exists idx_karaoke_songs_queue
  on public.karaoke_songs (status, created_at asc);

-- Atomic claim function so two workers never grab the same row
create or replace function public.claim_next_karaoke_song(worker_id text)
returns setof public.karaoke_songs
language plpgsql
security definer
as $$
declare
  picked_id uuid;
begin
  select id into picked_id
  from public.karaoke_songs
  where status = 'pending'
  order by created_at asc
  for update skip locked
  limit 1;

  if picked_id is null then
    return;
  end if;

  update public.karaoke_songs
  set
    status = 'processing',
    attempts = attempts + 1,
    locked_by = worker_id,
    locked_at = now(),
    updated_at = now()
  where id = picked_id;

  return query
  select * from public.karaoke_songs where id = picked_id;
end;
$$;

-- Keep updated_at current
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_karaoke_songs_updated_at on public.karaoke_songs;
create trigger trg_karaoke_songs_updated_at
before update on public.karaoke_songs
for each row execute function public.set_updated_at();

-- RLS: public can submit & read non-sensitive queue status; service_role handles worker updates
alter table public.karaoke_songs enable row level security;

create policy "Anyone can queue a song"
  on public.karaoke_songs
  for insert
  to anon, authenticated
  with check (status = 'pending');

create policy "Anyone can read queue status"
  on public.karaoke_songs
  for select
  to anon, authenticated
  using (true);
