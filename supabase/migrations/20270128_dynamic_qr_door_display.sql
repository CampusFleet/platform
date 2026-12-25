-- No static QR any more (docs/BOARDING_LAYERS.md). validation_locks.staticQr (bus door/seat QR) is renamed to
-- dynamicQr, which now means the ESP32 door display (rolling QR). The old dynamicQr (retired student pass, always
-- false) is dropped. attendance_mode 'STATIC_QR' becomes 'DYNAMIC_QR'. GPS check-in and the Face ID pilot fields
-- are added with their defaults. Safe to re-run.
update public.transport_settings
set validation_locks =
      (coalesce(validation_locks, '{}'::jsonb) - 'staticQr' - 'dynamicQr')
      || jsonb_build_object('dynamicQr', coalesce((validation_locks ->> 'staticQr')::boolean, (validation_locks ->> 'dynamicQr')::boolean, false))
      || case when validation_locks ? 'gps' then '{}'::jsonb else '{"gps": true}'::jsonb end
      || case when validation_locks ? 'gpsRadiusM' then '{}'::jsonb else '{"gpsRadiusM": 100}'::jsonb end
      || case when validation_locks ? 'faceIdBusIds' then '{}'::jsonb else '{"faceIdBusIds": []}'::jsonb end
where validation_locks is not null and (validation_locks ? 'staticQr' or not validation_locks ? 'gps');

update public.transport_settings set attendance_mode = 'DYNAMIC_QR' where attendance_mode = 'STATIC_QR';

alter table public.transport_settings
  alter column validation_locks set default
  '{"gps": true, "gpsRadiusM": 100, "faceId": true, "faceIdBusIds": [], "rfid": true, "dynamicQr": true}'::jsonb;
