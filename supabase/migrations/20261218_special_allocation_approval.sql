-- Owner approval for students on special shifts between campuses (roles plan O6). Re-run safe.
-- Existing allocations stay APPROVED. A new allocation is PENDING when the student would travel between
-- campuses: the chosen run (or any run of that shift) uses a route whose origin and destination campuses
-- differ, or the shift belongs to another campus than the student's. Otherwise it is APPROVED at once.
-- Needs 20261215_roles.sql and 20261217_campus_owned_fleet.sql (shifts.campus_id).

ALTER TABLE public.special_shift_allocations
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS requested_by TEXT,
  ADD COLUMN IF NOT EXISTS decided_by TEXT,
  ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS decision_reason TEXT;
ALTER TABLE public.special_shift_allocations DROP CONSTRAINT IF EXISTS special_shift_allocations_status_check;
ALTER TABLE public.special_shift_allocations ADD CONSTRAINT special_shift_allocations_status_check
  CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'));
CREATE INDEX IF NOT EXISTS idx_shift_alloc_pending ON public.special_shift_allocations (status) WHERE status = 'PENDING';

CREATE OR REPLACE FUNCTION public.request_special_allocation(p_actor TEXT, p_shift_id TEXT, p_student_id TEXT, p_trip_id TEXT, p_notes TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_student_campus TEXT;
  v_shift_campus TEXT;
  v_cross BOOLEAN := false;
  v_status TEXT;
  v_id UUID;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_actor;
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin', 'transport_admin', 'transport_manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot add students to special shifts.');
  END IF;
  SELECT campus_id INTO v_student_campus FROM students WHERE id = p_student_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Student not found.'); END IF;
  SELECT campus_id INTO v_shift_campus FROM shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Shift not found.'); END IF;
  IF EXISTS (SELECT 1 FROM special_shift_allocations WHERE shift_id = p_shift_id AND student_id = p_student_id) THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;

  v_cross := (v_shift_campus IS NOT NULL AND v_student_campus IS NOT NULL AND v_shift_campus <> v_student_campus)
    OR EXISTS (
      SELECT 1 FROM trips t JOIN routes r ON r.id = t.route_id
       WHERE (t.id = p_trip_id OR (p_trip_id IS NULL AND t.shift_id = p_shift_id))
         AND r.origin_campus_id IS NOT NULL AND r.destination_campus_id IS NOT NULL
         AND r.origin_campus_id <> r.destination_campus_id
    );
  v_status := CASE WHEN v_cross AND v_role <> 'owner' THEN 'PENDING' ELSE 'APPROVED' END;

  INSERT INTO special_shift_allocations (shift_id, student_id, trip_id, notes, allocated_by, requested_by, status, decided_by, decided_at)
  VALUES (p_shift_id, p_student_id, NULLIF(p_trip_id, ''), NULLIF(p_notes, ''), p_actor, p_actor, v_status,
          CASE WHEN v_status = 'APPROVED' AND v_cross THEN p_actor END,
          CASE WHEN v_status = 'APPROVED' AND v_cross THEN now() END)
  RETURNING id INTO v_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value)
  VALUES (p_actor, v_role, CASE WHEN v_status = 'PENDING' THEN 'SPECIAL_SHIFT_REQUESTED' ELSE 'SPECIAL_SHIFT_ALLOCATED' END,
          'Student', p_student_id, jsonb_build_object('shift_id', p_shift_id, 'trip_id', p_trip_id, 'between_campuses', v_cross, 'status', v_status));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', v_status, 'betweenCampuses', v_cross);
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_special_allocation(p_actor TEXT, p_id UUID, p_approve BOOLEAN, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_row RECORD;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_actor;
  IF v_role IS DISTINCT FROM 'owner' THEN RETURN jsonb_build_object('ok', false, 'error', 'Only the owner can approve students between campuses.'); END IF;
  SELECT * INTO v_row FROM special_shift_allocations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Request not found.'); END IF;
  IF v_row.status <> 'PENDING' THEN RETURN jsonb_build_object('ok', false, 'error', 'This request was already decided.'); END IF;
  IF NOT p_approve AND COALESCE(trim(p_reason), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Give a reason for the rejection.'); END IF;
  UPDATE special_shift_allocations
     SET status = CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,
         decided_by = p_actor, decided_at = now(), decision_reason = NULLIF(trim(p_reason), '')
   WHERE id = p_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value, reason)
  VALUES (p_actor, v_role, CASE WHEN p_approve THEN 'SPECIAL_SHIFT_APPROVED' ELSE 'SPECIAL_SHIFT_REJECTED' END,
          'Student', v_row.student_id, jsonb_build_object('status', 'PENDING'),
          jsonb_build_object('status', CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END, 'shift_id', v_row.shift_id),
          NULLIF(trim(p_reason), ''));
  RETURN jsonb_build_object('ok', true, 'status', CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,
                            'studentId', v_row.student_id, 'shiftId', v_row.shift_id, 'requestedBy', v_row.requested_by);
END;
$$;

REVOKE ALL ON FUNCTION public.request_special_allocation(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decide_special_allocation(TEXT, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_special_allocation(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.decide_special_allocation(TEXT, UUID, BOOLEAN, TEXT) TO service_role;
