-- Kido Desk SMM Studio — Separate Supabase Schema (ialvmeuqxmefmfxahdvd)

create table if not exists public.smm_posts (
  id text primary key,
  platform text not null check (platform in ('instagram', 'threads')),
  format text not null check (format in ('post', 'reel', 'thread')),
  title text not null,
  hook text not null default '',
  caption text not null default '',
  design_brief text not null default '',
  audience text not null default 'parents',
  rubric text not null default 'Боли Бишкека',
  scheduled_at timestamptz not null,
  reminder_days_before int not null default 3,
  status text not null default 'needs_media',
  media jsonb not null default '[]'::jsonb,
  published_url text,
  published_at timestamptz,
  metrics jsonb not null default '{"views":0,"likes":0,"comments":0,"saves":0,"clicks":0,"follows":0,"updatedAt":null}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_smm_posts_scheduled_at
  on public.smm_posts (scheduled_at asc);

create index if not exists idx_smm_posts_platform
  on public.smm_posts (platform, scheduled_at asc);

create table if not exists public.smm_notifications (
  id text primary key,
  type text not null,
  title text not null,
  body text not null,
  post_id text references public.smm_posts(id) on delete set null,
  platform text,
  priority text not null default 'normal',
  dismissed boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_smm_notifications_created_at
  on public.smm_notifications (created_at desc);

create table if not exists public.smm_runtime_state (
  id text primary key default 'default',
  settings jsonb not null default '{"autoPublish":false,"lastStatsSync":null}'::jsonb,
  playwright_state jsonb not null default '{"instagram":{"status":"unknown","lastCheckedAt":null,"message":"Не проверялось"},"threads":{"status":"unknown","lastCheckedAt":null,"message":"Не проверялось"},"logs":[]}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.smm_runtime_state (id)
values ('default')
on conflict (id) do nothing;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on table public.smm_posts to anon, authenticated;
grant select, insert, update, delete on table public.smm_notifications to anon, authenticated;
grant select, insert, update, delete on table public.smm_runtime_state to anon, authenticated;

-- Enable Row Level Security (configure stricter policies before public release)
alter table public.smm_posts enable row level security;
alter table public.smm_notifications enable row level security;
alter table public.smm_runtime_state enable row level security;

drop policy if exists "smm_posts_all" on public.smm_posts;
create policy "smm_posts_all" on public.smm_posts
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "smm_notifications_all" on public.smm_notifications;
create policy "smm_notifications_all" on public.smm_notifications
  for all to anon, authenticated using (true) with check (true);

drop policy if exists "smm_runtime_state_all" on public.smm_runtime_state;
create policy "smm_runtime_state_all" on public.smm_runtime_state
  for all to anon, authenticated using (true) with check (true);

-- Storage bucket for post designs and Reels videos
insert into storage.buckets (id, name, public)
values ('smm-media', 'smm-media', true)
on conflict (id) do nothing;

drop policy if exists "smm_media_read" on storage.objects;
create policy "smm_media_read" on storage.objects
  for select to anon, authenticated using (bucket_id = 'smm-media');

drop policy if exists "smm_media_insert" on storage.objects;
create policy "smm_media_insert" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'smm-media');

drop policy if exists "smm_media_delete" on storage.objects;
create policy "smm_media_delete" on storage.objects
  for delete to anon, authenticated using (bucket_id = 'smm-media');
