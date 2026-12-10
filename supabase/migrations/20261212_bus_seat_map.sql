-- Seat map: the real seats of each bus (src/lib/seat-map.ts).
-- buses.seat_map = { "v": 1, "layout": "2x2", "rows": 8, "backBench": true, "removed": ["1C", "1D"] }
-- A bus without a map keeps the generated grid. Teacher seats stay "the first teacher_seats_count seats in
-- seat order (front first)"; the map only decides which seats exist.

alter table public.buses add column if not exists seat_map jsonb;
comment on column public.buses.seat_map is 'Seat map v1: layout, rows, backBench, removed seat names (src/lib/seat-map.ts)';

-- Save a map and, in the same transaction, set capacity to the real seat count and free seats that no
-- longer exist on today's and future trips (chosen_seat = null), so the seating engine gives those riders a
-- real seat on the next read. Returns how many reservations were freed.
create or replace function public.save_bus_seat_map(p_bus_id integer, p_seat_map jsonb, p_seats text[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_freed integer := 0;
  v_n integer;
begin
  if p_seats is null or array_length(p_seats, 1) is null then
    raise exception 'seat map has no seats';
  end if;
  update public.buses set seat_map = p_seat_map, capacity = array_length(p_seats, 1) where id = p_bus_id;
  if not found then
    raise exception 'bus % not found', p_bus_id;
  end if;

  update public.bus_reservations r
     set chosen_seat = null, auto_assigned_seat = null
    from public.trips t
   where r.trip_id = t.id and t.bus_id = p_bus_id and t.trip_date >= v_today
     and r.chosen_seat is not null and not (r.chosen_seat = any (p_seats))
     and coalesce(r.status, '') not in ('CANCELLED', 'SWITCHED');
  get diagnostics v_n = row_count;
  v_freed := v_freed + v_n;

  if to_regclass('public.teacher_reservations') is not null then
    execute
      'update public.teacher_reservations r set chosen_seat = null
         from public.trips t
        where r.trip_id = t.id and t.bus_id = $1 and t.trip_date >= $2
          and r.chosen_seat is not null and not (r.chosen_seat = any ($3))
          and coalesce(r.status, '''') <> ''CANCELLED'''
      using p_bus_id, v_today, p_seats;
    get diagnostics v_n = row_count;
    v_freed := v_freed + v_n;
  end if;
  return v_freed;
end;
$$;
revoke all on function public.save_bus_seat_map(integer, jsonb, text[]) from public, anon, authenticated;
grant execute on function public.save_bus_seat_map(integer, jsonb, text[]) to service_role;

-- Bus 4 (recorder 118202502855), checked on the CH1 camera and confirmed by the transport office (Dec 2026):
-- 2 + 2 seats, front door on the right (no 1C, 1D), 7 rows left and 6 right, back bench of 5 = 31 seats.
-- Only set when it has no map yet, so an admin's later edit is never overwritten.
do $$
declare v_id integer;
begin
  select id into v_id from public.buses where bus_number = 4 and seat_map is null limit 1;
  if v_id is not null then
    perform public.save_bus_seat_map(
      v_id,
      '{"v":1,"layout":"2x2","rows":8,"backBench":true,"removed":["1C","1D"]}'::jsonb,
      array['1A','1B','2A','2B','2C','2D','3A','3B','3C','3D','4A','4B','4C','4D','5A','5B','5C','5D',
            '6A','6B','6C','6D','7A','7B','7C','7D','8A','8B','8M','8C','8D']
    );
    update public.buses set seat_layout = '2x2', total_rows = 8 where id = v_id;
  end if;
end $$;
