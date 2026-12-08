-- Staff accounts keep their old student profile after a role change (everyone signs up as a student first).
-- That profile kept getting daily bus bookings and "Do you need the bus home?" messages, and held a seat
-- nobody used. Rule from now on: only users whose role is 'student' get commuter bookings.
--
-- Mechanism (covers every booking job, because they all skip suspended students):
--   students.transport_access_suspended = true with suspended_reason = 'NOT_A_STUDENT' while the linked user
--   is not a student; today's and future bookings are cancelled (seat released). Changing the role back to
--   'student' lifts only this automatic suspension (a manual suspension stays).
BEGIN;

ALTER TABLE public.students ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

CREATE OR REPLACE FUNCTION public.release_student_profile_for_role(p_user_id TEXT, p_role TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_cancelled INTEGER := 0;
BEGIN
  IF p_role = 'student' THEN
    UPDATE students
       SET transport_access_suspended = false, suspended_reason = NULL
     WHERE user_id = p_user_id AND suspended_reason = 'NOT_A_STUDENT';
    RETURN 0;
  END IF;

  UPDATE students
     SET transport_access_suspended = true, suspended_reason = 'NOT_A_STUDENT'
   WHERE user_id = p_user_id
     AND (NOT COALESCE(transport_access_suspended, false) OR suspended_reason = 'NOT_A_STUDENT');

  UPDATE bus_reservations r
     SET status = 'CANCELLED'
    FROM students s
   WHERE s.user_id = p_user_id
     AND r.student_id = s.id
     AND r.reservation_date >= v_today
     AND r.status NOT IN ('CANCELLED', 'BOARDED', 'ALIGHTED', 'COMPLETED');
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;
  RETURN v_cancelled;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_users_role_release_student()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM public.release_student_profile_for_role(NEW.id::text, COALESCE(NEW.role, 'student'));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_role_release_student ON public.users;
CREATE TRIGGER users_role_release_student
  AFTER UPDATE OF role ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.trg_users_role_release_student();

-- One-time clean-up of existing staff accounts with a student profile.
DO $$
DECLARE r RECORD; n INTEGER := 0; c INTEGER;
BEGIN
  FOR r IN SELECT DISTINCT u.id, u.role FROM users u JOIN students s ON s.user_id = u.id WHERE COALESCE(u.role, 'student') <> 'student' LOOP
    c := public.release_student_profile_for_role(r.id::text, r.role);
    n := n + c;
  END LOOP;
  RAISE NOTICE 'Released % bookings held by non-student accounts', n;
END $$;

-- Old unread commuter messages sent to staff accounts are no longer relevant.
UPDATE notifications n
   SET is_read = true
  FROM users u
 WHERE u.id = n.user_id
   AND COALESCE(u.role, 'student') <> 'student'
   AND n.is_read = false
   AND (n.title ILIKE 'Do you need the bus home%' OR n.type IN ('SEAT_RELEASED', 'SEAT_ASSIGNED', 'SEAT_CONFIRM', 'SEAT_MOVED', 'EVENING_CONFIRM', 'MISSED_BUS'));

COMMIT;
