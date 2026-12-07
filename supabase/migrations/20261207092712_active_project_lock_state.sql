-- Keep previous unlock decisions durable without changing existing rows or audit data.
CREATE OR REPLACE FUNCTION private.guard_lead_lock_in() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      IF num_nonnulls(NEW.locked_in_value, NEW.locked_in_at, NEW.locked_in_by,
        NEW.lock_in_method, NEW.unlocked_at, NEW.unlocked_by, NEW.lock_change_reason) > 0 THEN
        RAISE EXCEPTION 'Use the project lock-in action' USING ERRCODE = '42501';
      END IF;
    ELSIF ROW(NEW.locked_in_value, NEW.locked_in_at, NEW.locked_in_by, NEW.lock_in_method,
        NEW.unlocked_at, NEW.unlocked_by, NEW.lock_change_reason) IS DISTINCT FROM
      ROW(OLD.locked_in_value, OLD.locked_in_at, OLD.locked_in_by, OLD.lock_in_method,
        OLD.unlocked_at, OLD.unlocked_by, OLD.lock_change_reason) THEN
      RAISE EXCEPTION 'Use the project lock-in action' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status = 'lost' OR NEW.deleted_at IS NOT NULL THEN
    IF NEW.locked_in_value IS NOT NULL THEN
      -- A lifecycle action must not become another way to remove secured value.
      IF auth.uid() IS NOT NULL AND coalesce(private.lead_access(NEW.id), '') NOT IN ('admin', 'manager') THEN
        RAISE EXCEPTION 'Only authorized management can close or delete a locked-in project' USING ERRCODE = '42501';
      END IF;
      NEW.locked_in_value := NULL;
      NEW.locked_in_at := NULL;
      NEW.locked_in_by := NULL;
      NEW.lock_in_method := NULL;
      NEW.unlocked_at := statement_timestamp();
      NEW.unlocked_by := auth.uid();
      NEW.lock_change_reason := CASE WHEN NEW.deleted_at IS NOT NULL THEN 'Lead deleted' ELSE 'Lead marked Lost' END;
    END IF;
  ELSIF TG_OP = 'UPDATE'
    AND OLD.locked_in_value IS NULL AND NEW.locked_in_value IS NULL
    -- A previous unlock opts this lead out of automatic lock-in. The manual RPC still locks it.
    AND OLD.unlocked_at IS NULL
    AND NEW.progress = 100 AND NEW.estimated_value > 0 AND NEW.estimated_value <> 'NaN'::numeric
    AND (OLD.progress <> 100 OR OLD.estimated_value IS DISTINCT FROM NEW.estimated_value)
    AND auth.uid() IS NOT NULL AND private.can_edit_lead(NEW.id) THEN
    NEW.locked_in_value := NEW.estimated_value;
    NEW.locked_in_at := statement_timestamp();
    NEW.locked_in_by := auth.uid();
    NEW.lock_in_method := 'automatic';
    NEW.lock_change_reason := NULL;
  END IF;
  RETURN NEW;
END $$;
