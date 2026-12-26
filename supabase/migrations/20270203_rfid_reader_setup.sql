-- RFID readers set up over USB by transport engineers (docs/CODEMAP.md "RFID readers and cards",
-- protocol in CampusFleet/campusfleet-rfid-reader docs/PROTOCOL.md).
--   A reader is a gate_devices row (kind ESP32_RFID). Its device key is derived from GATE_DEVICE_MASTER_KEY + MAC +
--   key_version on the server and never stored; the setup screen only forwards it sealed to the board.
--   One active reader per bus: setting up a new one revokes the old one, so a lost or moved reader stops at once.
--   buses.rfid_device_id stays a copy of the active reader's MAC (Bus data sources, older app builds).
-- Service role only, like the other server functions. Re-run safe (CREATE OR REPLACE).
BEGIN;

-- Finish a setup after the board proved it holds the key for p_key_version.
-- p_key_version must be the reader's current version + 1 (1 for a new board): a setup started twice cannot both win.
CREATE OR REPLACE FUNCTION public.activate_rfid_reader(
  p_bus_id BIGINT,
  p_mac TEXT,
  p_key_version INTEGER,
  p_actor TEXT,
  p_firmware TEXT
) RETURNS TABLE (device_id UUID, replaced_macs TEXT, moved_from_bus BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.gate_devices%ROWTYPE;
  v_id UUID;
  v_replaced TEXT;
  v_moved BIGINT;
BEGIN
  IF p_mac IS NULL OR p_mac !~ '^([0-9A-F]{2}:){5}[0-9A-F]{2}$' OR p_key_version IS NULL OR p_key_version < 1 THEN
    RAISE EXCEPTION 'RFID_READER_BAD_INPUT';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rfid_reader:' || p_mac, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rfid_reader_bus:' || p_bus_id::TEXT, 0));
  PERFORM 1 FROM public.buses b WHERE b.id = p_bus_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RFID_READER_NO_BUS';
  END IF;

  SELECT * INTO v_row FROM public.gate_devices g WHERE g.device_mac = p_mac FOR UPDATE;
  IF FOUND THEN
    IF v_row.kind <> 'ESP32_RFID' THEN
      RAISE EXCEPTION 'RFID_READER_MAC_IN_USE';
    END IF;
    IF v_row.key_version <> p_key_version - 1 THEN
      RAISE EXCEPTION 'RFID_READER_STALE_SETUP';
    END IF;
    IF v_row.revoked_at IS NULL AND v_row.bus_id IS DISTINCT FROM p_bus_id THEN
      v_moved := v_row.bus_id;
    END IF;
    UPDATE public.gate_devices g
       SET bus_id = p_bus_id, door = 'BOTH', key_version = p_key_version, paired_at = now(), paired_by = p_actor,
           revoked_at = NULL, firmware_version = LEFT(p_firmware, 40), health = '{}'::jsonb
     WHERE g.id = v_row.id;
    v_id := v_row.id;
  ELSE
    IF p_key_version <> 1 THEN
      RAISE EXCEPTION 'RFID_READER_STALE_SETUP';
    END IF;
    INSERT INTO public.gate_devices (device_mac, kind, bus_id, door, key_version, paired_at, paired_by, firmware_version)
    VALUES (p_mac, 'ESP32_RFID', p_bus_id, 'BOTH', 1, now(), p_actor, LEFT(p_firmware, 40))
    RETURNING id INTO v_id;
  END IF;

  -- One reader per bus: the bus's other readers stop working now.
  WITH revoked AS (
    UPDATE public.gate_devices g SET revoked_at = now()
     WHERE g.bus_id = p_bus_id AND g.kind = 'ESP32_RFID' AND g.id <> v_id AND g.revoked_at IS NULL
    RETURNING g.device_mac
  )
  SELECT string_agg(r.device_mac, ', ') INTO v_replaced FROM revoked r;

  UPDATE public.buses b SET rfid_device_id = NULL
   WHERE upper(replace(b.rfid_device_id, '-', ':')) = p_mac AND b.id <> p_bus_id;
  UPDATE public.buses b SET rfid_device_id = p_mac WHERE b.id = p_bus_id;

  RETURN QUERY SELECT v_id, v_replaced, v_moved;
END;
$$;

-- Remove a reader (lost, broken, taken off the bus): its key stops working at once.
CREATE OR REPLACE FUNCTION public.remove_rfid_reader(p_device_id UUID)
RETURNS TABLE (removed_mac TEXT, removed_bus_id BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mac TEXT;
  v_bus BIGINT;
BEGIN
  UPDATE public.gate_devices g SET revoked_at = now()
   WHERE g.id = p_device_id AND g.kind = 'ESP32_RFID' AND g.revoked_at IS NULL
  RETURNING g.device_mac, g.bus_id INTO v_mac, v_bus;
  IF v_mac IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.buses b SET rfid_device_id = NULL WHERE upper(replace(b.rfid_device_id, '-', ':')) = v_mac;
  RETURN QUERY SELECT v_mac, v_bus;
END;
$$;

-- Give a card to a student (every row of the same account), or take it away (p_card NULL).
-- A card held by someone else: CONFLICT (nothing changed) unless p_force, then it moves to this student.
CREATE OR REPLACE FUNCTION public.assign_rfid_card(p_student_id TEXT, p_card TEXT, p_force BOOLEAN)
RETURNS TABLE (outcome TEXT, holder_id TEXT, holder_name TEXT, holder_campus_id TEXT, previous_card TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student public.students%ROWTYPE;
  v_holder_id TEXT;
  v_holder_name TEXT;
  v_holder_campus TEXT;
BEGIN
  SELECT * INTO v_student FROM public.students s WHERE s.id = p_student_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT;
    RETURN;
  END IF;

  IF p_card IS NULL THEN
    UPDATE public.students s SET rfid_card_id = NULL
     WHERE s.id = v_student.id OR (v_student.user_id IS NOT NULL AND s.user_id = v_student.user_id);
    RETURN QUERY SELECT 'UNLINKED'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT, v_student.rfid_card_id;
    RETURN;
  END IF;

  IF p_card !~ '^([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$' THEN
    RAISE EXCEPTION 'RFID_CARD_BAD_UID';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rfid_card:' || p_card, 0));

  SELECT s.id, s.full_name, s.campus_id INTO v_holder_id, v_holder_name, v_holder_campus
    FROM public.students s
   WHERE s.rfid_card_id = p_card AND s.id <> v_student.id
     AND (v_student.user_id IS NULL OR s.user_id IS DISTINCT FROM v_student.user_id)
   LIMIT 1
     FOR UPDATE;
  IF v_holder_id IS NOT NULL AND NOT COALESCE(p_force, FALSE) THEN
    RETURN QUERY SELECT 'CONFLICT'::TEXT, v_holder_id, v_holder_name, v_holder_campus, v_student.rfid_card_id;
    RETURN;
  END IF;

  UPDATE public.students s SET rfid_card_id = NULL
   WHERE s.rfid_card_id = p_card AND s.id <> v_student.id
     AND (v_student.user_id IS NULL OR s.user_id IS DISTINCT FROM v_student.user_id);
  UPDATE public.students s SET rfid_card_id = p_card
   WHERE s.id = v_student.id OR (v_student.user_id IS NOT NULL AND s.user_id = v_student.user_id);
  RETURN QUERY SELECT 'ASSIGNED'::TEXT, v_holder_id, v_holder_name, v_holder_campus, v_student.rfid_card_id;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_rfid_reader(BIGINT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_rfid_reader(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assign_rfid_card(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_rfid_reader(BIGINT, TEXT, INTEGER, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.remove_rfid_reader(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.assign_rfid_card(TEXT, TEXT, BOOLEAN) TO service_role;

COMMIT;
