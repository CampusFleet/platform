-- Mobile app auth & native push notifications (React Native / Expo).
-- Service role only (RLS on, no public/anon policies).

create table if not exists public.mobile_refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  token_hash text not null unique,
  device_label text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  replaced_by_id uuid references public.mobile_refresh_tokens(id) on delete set null,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_mobile_refresh_tokens_user on public.mobile_refresh_tokens (user_id, created_at desc);
create index if not exists idx_mobile_refresh_tokens_active on public.mobile_refresh_tokens (expires_at) where revoked_at is null;
alter table public.mobile_refresh_tokens enable row level security;

create table if not exists public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  expo_push_token text not null unique,
  platform text not null check (platform in ('ios', 'android')),
  device_label text,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_device_push_tokens_user_active on public.device_push_tokens (user_id) where disabled_at is null;
alter table public.device_push_tokens enable row level security;
