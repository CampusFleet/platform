-- Store private proof photo and GPS fix on bus-camera attendance check-ins (att-buscam-*).
-- Existing rows remain valid (all columns nullable). Purged after 30 days by runBiometricRetention.
alter table public.attendance_records
  add column if not exists evidence_blob_key text,
  add column if not exists evidence_purged_at timestamptz,
  add column if not exists latitude double precision,
  add column if not exists longitude double precision;

create index if not exists idx_attendance_records_evidence_retention
  on public.attendance_records (timestamp)
  where evidence_blob_key is not null and evidence_purged_at is null;
