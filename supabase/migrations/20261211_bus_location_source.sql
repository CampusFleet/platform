-- Bus Data Sources: which device a bus's live position comes from.
-- auto = best device reporting now (recorder, then GPS unit, then driver phone); otherwise only that device,
-- falling back in the auto order when it has been silent for 90 s. Read by src/lib/telematics/sources.ts.
alter table public.buses
  add column if not exists location_source text not null default 'auto';
do $$ begin
  alter table public.buses
    add constraint buses_location_source_check check (location_source in ('auto', 'recorder', 'gps_device', 'phone'));
exception when duplicate_object then null; end $$;
comment on column public.buses.location_source is 'Bus Data Sources: auto | recorder | gps_device | phone';
