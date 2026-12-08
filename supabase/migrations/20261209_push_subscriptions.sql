-- Web Push subscriptions: one row per browser/phone that allowed notifications.
-- Written and read only by the server (service role) through /api/push/subscribe and src/lib/push/send.ts.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  last_error text
);

create index if not exists idx_push_subscriptions_user_id on public.push_subscriptions (user_id);

-- RLS on with no policies: anon/authenticated clients get nothing; the service role bypasses RLS.
alter table public.push_subscriptions enable row level security;
