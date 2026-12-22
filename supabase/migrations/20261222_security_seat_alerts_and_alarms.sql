-- Security Center upgrade:
-- 1. Resolution workflow columns on mdvr_alarms (keeps all existing alarm rows intact).
-- 2. Non-human object + proof evidence columns on bus_seat_checks.
-- 3. seat_check_alerts: one row per actionable seat-check alert (unmarked rider, non-human object, camera moved),
--    with optional private Vercel Blob proof key + normalized overlay boxes for manager inspection and resolution.
-- Service role only (RLS on, no client policies), matching bus_seat_checks and mdvr_alarms.

alter table public.mdvr_alarms
  add column if not exists status text not null default 'OPEN' check (status in ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  add column if not exists resolution_kind text check (resolution_kind in ('ACKNOWLEDGED_ISSUE', 'NON_HUMAN_OR_NOISE', 'FALSE_ALARM', 'HARDWARE_ISSUE', 'OTHER')),
  add column if not exists resolution_notes text,
  add column if not exists resolved_by text,
  add column if not exists resolved_at timestamptz;

create index if not exists idx_mdvr_alarms_status_time on public.mdvr_alarms (status, alarm_at desc);

alter table public.bus_seat_checks
  add column if not exists object_seats text[] not null default '{}',
  add column if not exists seat_details jsonb,
  add column if not exists evidence_blob_key text,
  add column if not exists evidence_purged_at timestamptz,
  add column if not exists overlay_boxes jsonb;

create table if not exists public.seat_check_alerts (
  id uuid primary key default gen_random_uuid(),
  seat_check_id uuid references public.bus_seat_checks(id) on delete set null,
  bus_id bigint not null references public.buses(id) on delete cascade,
  -- Internal operational trip reference; never returned to public/student views or rendered raw.
  trip_id text,
  channel text not null check (channel ~ '^CH([1-9]|1[0-6])$'),
  alert_kind text not null check (alert_kind in ('UNMARKED_RIDER', 'NON_HUMAN_OBJECT', 'CAMERA_MOVED')),
  seats text[] not null default '{}',
  object_labels jsonb,
  evidence_blob_key text,
  evidence_purged_at timestamptz,
  overlay_boxes jsonb,
  people_count integer,
  status text not null default 'OPEN' check (status in ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  resolution_kind text check (resolution_kind in ('STUDENT_BOARDED', 'NON_HUMAN_OBJECT', 'FALSE_ALARM', 'CAMERA_ISSUE', 'OTHER')),
  resolution_notes text,
  resolved_by text,
  resolved_at timestamptz,
  detected_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_seat_check_alerts_status_time on public.seat_check_alerts (status, detected_at desc);
create index if not exists idx_seat_check_alerts_bus_time on public.seat_check_alerts (bus_id, detected_at desc);
create index if not exists idx_seat_check_alerts_evidence_retention on public.seat_check_alerts (detected_at) where evidence_blob_key is not null and evidence_purged_at is null;

alter table public.seat_check_alerts enable row level security;
