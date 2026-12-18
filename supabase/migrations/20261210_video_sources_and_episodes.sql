-- Preserve every authorized playback source and episode imported into HC.Clip.
create table if not exists public.video_episodes (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos(id) on delete cascade,
  title text not null,
  episode_number integer not null default 1,
  description text,
  poster_path text,
  created_at timestamptz not null default now(),
  unique (video_id, episode_number)
);

create table if not exists public.video_sources (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references public.videos(id) on delete cascade,
  episode_id uuid references public.video_episodes(id) on delete cascade,
  label text not null default 'Default',
  source_type text not null check (source_type in ('mp4', 'webm', 'hls', 'embed')),
  source_url text not null,
  priority integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists video_episodes_video_order_idx
  on public.video_episodes(video_id, episode_number);
create index if not exists video_sources_video_priority_idx
  on public.video_sources(video_id, episode_id, priority);

alter table public.video_episodes enable row level security;
alter table public.video_sources enable row level security;

drop policy if exists "Published episodes are readable" on public.video_episodes;
create policy "Published episodes are readable"
  on public.video_episodes for select to anon, authenticated
  using (exists (
    select 1 from public.videos v
    where v.id = video_episodes.video_id and v.status = 'published'
  ));

drop policy if exists "Admins manage episodes" on public.video_episodes;
create policy "Admins manage episodes"
  on public.video_episodes for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "Published sources are readable" on public.video_sources;
create policy "Published sources are readable"
  on public.video_sources for select to anon, authenticated
  using (exists (
    select 1 from public.videos v
    where v.id = video_sources.video_id and v.status = 'published'
  ));

drop policy if exists "Admins manage sources" on public.video_sources;
create policy "Admins manage sources"
  on public.video_sources for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- Backfill legacy single-source records so existing videos keep working.
insert into public.video_sources (video_id, label, source_type, source_url, priority)
select v.id, 'Nguồn chính',
  case when lower(v.video_path) like '%.m3u8%' then 'hls'
       when lower(v.video_path) like '%.webm%' then 'webm'
       else 'mp4' end,
  v.video_path, 0
from public.videos v
where v.video_path is not null and btrim(v.video_path) <> ''
  and not exists (select 1 from public.video_sources s where s.video_id = v.id);
