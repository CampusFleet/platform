-- Prevent student rows from saving a stop that does not belong to their assigned route.
-- Only fires on INSERT or when primary_route_id, primary_stop_id, or auto_assigned_stop_id changes,
-- and only for accounts with role = 'student', so legacy rows and unrelated updates are unaffected.

CREATE OR REPLACE FUNCTION public.check_student_stop_on_route()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  IF NEW.primary_route_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_role FROM users WHERE id = NEW.user_id;
  IF COALESCE(v_role, 'student') <> 'student' THEN
    RETURN NEW;
  END IF;

  IF NEW.primary_stop_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM route_stops rs
    WHERE rs.route_id = NEW.primary_route_id AND rs.stop_id = NEW.primary_stop_id
  ) THEN
    RAISE EXCEPTION 'Pickup stop % is not on route %', NEW.primary_stop_id, NEW.primary_route_id
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.auto_assigned_stop_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM route_stops rs
    WHERE rs.route_id = NEW.primary_route_id AND rs.stop_id = NEW.auto_assigned_stop_id
  ) THEN
    RAISE EXCEPTION 'Assigned stop % is not on route %', NEW.auto_assigned_stop_id, NEW.primary_route_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_student_stop_on_route ON public.students;
CREATE TRIGGER trg_check_student_stop_on_route
BEFORE INSERT OR UPDATE OF primary_route_id, primary_stop_id, auto_assigned_stop_id
ON public.students
FOR EACH ROW
EXECUTE FUNCTION public.check_student_stop_on_route();

