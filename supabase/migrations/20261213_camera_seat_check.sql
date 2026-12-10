-- Camera seat check (src/lib/mdvr/seat-check.ts, face-service POST /v1/seats).
-- Seats are marked once per camera on an empty-bus picture; empty-bus reference pictures (small JPEGs, no
-- people in them) are collected automatically when the bus is parked; each check during a trip is stored.
-- Service role only (RLS on, no policies).

create table if not exists public.camera_seat_calibrations (
  bus_id bigint not null references public.buses(id) on delete cascade,
  channel text not null check (channel ~ '^CH([1-9]|1[0-6])$'),
  -- { "1A": [x1, y1, x2, y2], ... } as fractions of the picture
  seats jsonb not null,
  -- [x1, y1, x2, y2] fractions: people outside it (road seen through windows / door) are ignored
  cabin jsonb,
  width integer not null,
  height integer not null,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (bus_id, channel)
);
alter table public.camera_seat_calibrations enable row level security;

create table if not exists public.camera_seat_references (
  id uuid primary key default gen_random_uuid(),
  bus_id bigint not null references public.buses(id) on delete cascade,
  channel text not null,
  taken_at timestamptz not null default now(),
  jpeg_b64 text not null check (length(jpeg_b64) < 400000),
  -- 'calibration' (the picture the seats were marked on) or 'auto' (parked, nobody seen)
  source text not null default 'auto' check (source in ('calibration', 'auto'))
);
create index if not exists idx_camera_seat_references_bus on public.camera_seat_references (bus_id, channel, taken_at desc);
alter table public.camera_seat_references enable row level security;

create table if not exists public.bus_seat_checks (
  id uuid primary key default gen_random_uuid(),
  bus_id bigint not null references public.buses(id) on delete cascade,
  trip_id text,
  channel text not null,
  checked_at timestamptz not null default now(),
  camera_moved boolean not null default false,
  people integer,
  not_on_seat integer,
  occupied text[] not null default '{}',
  unmarked text[] not null default '{}',
  hidden text[] not null default '{}',
  far text[] not null default '{}'
);
create index if not exists idx_bus_seat_checks_bus on public.bus_seat_checks (bus_id, checked_at desc);
alter table public.bus_seat_checks enable row level security;

-- Save the seat boxes and the picture they were drawn on (it becomes the first empty-bus reference) together.
create or replace function public.save_seat_calibration(
  p_bus_id bigint, p_channel text, p_seats jsonb, p_cabin jsonb, p_width integer, p_height integer,
  p_jpeg_b64 text, p_updated_by text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.camera_seat_calibrations (bus_id, channel, seats, cabin, width, height, updated_by, updated_at)
  values (p_bus_id, p_channel, p_seats, p_cabin, p_width, p_height, p_updated_by, now())
  on conflict (bus_id, channel) do update
    set seats = excluded.seats, cabin = excluded.cabin, width = excluded.width, height = excluded.height,
        updated_by = excluded.updated_by, updated_at = now();
  -- New marking = the camera view may have changed: old references no longer apply.
  delete from public.camera_seat_references where bus_id = p_bus_id and channel = p_channel;
  insert into public.camera_seat_references (bus_id, channel, jpeg_b64, source) values (p_bus_id, p_channel, p_jpeg_b64, 'calibration');
end;
$$;
revoke all on function public.save_seat_calibration(bigint, text, jsonb, jsonb, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.save_seat_calibration(bigint, text, jsonb, jsonb, integer, integer, text, text) to service_role;
