-- No backfill: existing completed leads remain eligible for management review.
ALTER TYPE public.activity_type ADD VALUE 'project_lock_in';

ALTER TABLE public.leads
  ADD COLUMN locked_in_value numeric(16,2),
  ADD COLUMN locked_in_at timestamptz,
  ADD COLUMN locked_in_by uuid REFERENCES public.profiles(id),
  ADD COLUMN lock_in_method text CHECK (lock_in_method IN ('manual', 'automatic')),
  ADD COLUMN unlocked_at timestamptz,
  ADD COLUMN unlocked_by uuid REFERENCES public.profiles(id),
  ADD COLUMN lock_change_reason text CHECK (length(lock_change_reason) <= 500),
  ADD CONSTRAINT valid_locked_in_project CHECK (
    locked_in_value IS NULL OR
    (locked_in_value > 0 AND locked_in_value <> 'NaN'::numeric AND locked_in_at IS NOT NULL
      AND lock_in_method IS NOT NULL AND deleted_at IS NULL AND status <> 'lost')
  );

CREATE INDEX leads_secured_org_date_idx ON public.leads (organization_id, locked_in_at DESC, id)
  WHERE locked_in_value IS NOT NULL;
CREATE INDEX leads_secured_org_value_idx ON public.leads (organization_id, locked_in_value DESC, id)
  WHERE locked_in_value IS NOT NULL;

CREATE FUNCTION private.guard_lead_lock_in() RETURNS trigger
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
CREATE TRIGGER leads_secure_project_before_write BEFORE INSERT OR UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.guard_lead_lock_in();

CREATE FUNCTION private.audit_lead_lock_in() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  event_name text;
  description text;
BEGIN
  IF NEW.locked_in_value IS NOT DISTINCT FROM OLD.locked_in_value THEN RETURN NULL; END IF;
  IF NEW.locked_in_value IS NULL THEN
    event_name := 'unlocked';
    description := 'Project unlocked. ' || NEW.lock_change_reason;
  ELSIF OLD.locked_in_value IS NOT NULL THEN
    event_name := 'revised';
    description := 'Secured project value revised from ৳ ' || OLD.locked_in_value || ' to ৳ ' || NEW.locked_in_value || '.';
  ELSIF OLD.unlocked_at IS NOT NULL THEN
    event_name := 'relocked';
    description := 'Project locked in again at ৳ ' || NEW.locked_in_value || '.';
  ELSIF NEW.lock_in_method = 'automatic' THEN
    event_name := 'automatically_locked';
    description := 'Project automatically locked in at ৳ ' || NEW.locked_in_value || '.';
  ELSE
    event_name := 'locked';
    description := 'Project locked in at ৳ ' || NEW.locked_in_value || '.';
  END IF;

  PERFORM private.write_audit(NEW.organization_id, 'lead.project_' || event_name, 'lead', NEW.id,
    jsonb_build_object('value', OLD.locked_in_value::text, 'currency', 'BDT',
      'locked_at', OLD.locked_in_at, 'locked_by', OLD.locked_in_by, 'method', OLD.lock_in_method),
    jsonb_build_object('value', NEW.locked_in_value::text, 'currency', 'BDT',
      'method', CASE WHEN NEW.locked_in_value IS NULL THEN NULL ELSE NEW.lock_in_method END,
      'reason', NEW.lock_change_reason));
  INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
  VALUES (NEW.organization_id, NEW.id, auth.uid(), 'project_lock_in', description,
    jsonb_build_object('event', event_name, 'currency', 'BDT', 'previous', OLD.locked_in_value::text,
      'value', NEW.locked_in_value::text, 'method', coalesce(NEW.lock_in_method, OLD.lock_in_method), 'reason', NEW.lock_change_reason));
  RETURN NULL;
END $$;
CREATE TRIGGER leads_secure_project_audit AFTER UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.audit_lead_lock_in();

CREATE FUNCTION public.change_lead_lock_in(
  _lead uuid, _action text, _expected timestamptz, _value text DEFAULT NULL, _reason text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  lead public.leads%ROWTYPE;
  amount numeric(16,2);
  reason text := btrim(_reason);
BEGIN
  IF auth.uid() IS NULL OR NOT private.can_edit_lead(_lead) THEN
    RAISE EXCEPTION 'Lead is unavailable or cannot be edited' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO lead FROM public.leads WHERE id = _lead AND organization_id = private.current_org()
    AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT private.can_edit_lead(_lead) THEN
    RAISE EXCEPTION 'Lead is unavailable or cannot be edited' USING ERRCODE = '42501';
  END IF;
  IF _action = 'lock' AND lead.locked_in_value IS NOT NULL THEN RETURN; END IF;
  IF lead.updated_at IS DISTINCT FROM _expected THEN
    RAISE EXCEPTION 'The lead changed. Refresh and review the latest values.' USING ERRCODE = '40001';
  END IF;
  IF _action = 'lock' THEN
    IF lead.status = 'lost' OR lead.estimated_value IS NULL OR lead.estimated_value <= 0
      OR lead.estimated_value = 'NaN'::numeric THEN
      RAISE EXCEPTION 'Enter a positive project value on an active lead before locking it in';
    END IF;
    UPDATE public.leads SET locked_in_value = lead.estimated_value, locked_in_at = statement_timestamp(),
      locked_in_by = auth.uid(), lock_in_method = 'manual', lock_change_reason = NULL WHERE id = _lead;
    RETURN;
  END IF;
  IF _action IS NULL OR _action NOT IN ('unlock', 'revise') THEN RAISE EXCEPTION 'Unknown lock-in action'; END IF;
  IF private.lead_access(_lead) NOT IN ('admin', 'manager') THEN
    RAISE EXCEPTION 'Only authorized management can correct locked-in amounts' USING ERRCODE = '42501';
  END IF;
  IF lead.locked_in_value IS NULL THEN RAISE EXCEPTION 'This project is no longer locked in'; END IF;
  IF reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Enter a correction reason'; END IF;
  IF _action = 'unlock' THEN
    UPDATE public.leads SET locked_in_value = NULL, locked_in_at = NULL, locked_in_by = NULL,
      lock_in_method = NULL, unlocked_at = statement_timestamp(),
      unlocked_by = auth.uid(), lock_change_reason = reason WHERE id = _lead;
  ELSE
    IF _value IS NULL OR _value !~ '^[0-9]{1,14}(\.[0-9]{1,2})?$' THEN
      RAISE EXCEPTION 'Enter a positive amount with no more than two decimal places';
    END IF;
    amount := _value::numeric(16,2);
    IF amount <= 0 OR amount = lead.locked_in_value THEN RAISE EXCEPTION 'Enter a different positive amount'; END IF;
    UPDATE public.leads SET locked_in_value = amount, lock_change_reason = reason WHERE id = _lead;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.change_lead_lock_in(uuid,text,timestamptz,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_lead_lock_in(uuid,text,timestamptz,text,text) TO authenticated;

-- RLS on leads and collaborators applies to both totals and detail rows.
CREATE FUNCTION public.secured_projects(
  _employee uuid DEFAULT NULL, _team uuid DEFAULT NULL, _territory uuid DEFAULT NULL,
  _search text DEFAULT '', _from date DEFAULT NULL, _to date DEFAULT NULL,
  _sort text DEFAULT 'value', _page integer DEFAULT 0, _include_rows boolean DEFAULT false,
  _eligible boolean DEFAULT false
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH visible AS MATERIALIZED (
    SELECT l.id, l.name, l.company_name, l.progress, l.owner_id, l.team_id,
      l.latitude, l.longitude, l.locked_in_at, l.updated_at,
      CASE WHEN _eligible THEN l.estimated_value ELSE l.locked_in_value END AS amount
    FROM public.leads l
    WHERE l.organization_id = private.current_org() AND l.deleted_at IS NULL AND l.status <> 'lost'
      AND (CASE WHEN _eligible THEN l.locked_in_value IS NULL AND l.unlocked_at IS NULL AND l.progress = 100
        AND l.estimated_value > 0 AND l.estimated_value <> 'NaN'::numeric
        AND ((SELECT private.is_org_admin()) OR private.lead_access(l.id) = 'manager')
        ELSE l.locked_in_value IS NOT NULL END)
      AND (_employee IS NULL OR l.owner_id = _employee OR EXISTS (
        SELECT 1 FROM public.lead_collaborators c WHERE c.lead_id = l.id AND c.user_id = _employee))
      AND (_team IS NULL OR l.team_id = _team)
      AND (_territory IS NULL OR l.territory_id = _territory)
      AND (_from IS NULL OR l.locked_in_at >= _from::timestamp AT TIME ZONE 'Asia/Dhaka')
      AND (_to IS NULL OR l.locked_in_at < (_to + 1)::timestamp AT TIME ZONE 'Asia/Dhaka')
      AND (coalesce(_search, '') = '' OR strpos(lower(coalesce(l.company_name, '') || ' ' || l.name),
        lower(left(_search, 200))) > 0)
  ), result_page AS (
    SELECT id, name, company_name, progress, owner_id, team_id, latitude, longitude, locked_in_at,
      updated_at, amount::text
    FROM visible WHERE _include_rows
    ORDER BY CASE WHEN _sort = 'company' THEN lower(coalesce(company_name, name)) END,
      CASE WHEN _sort = 'date' THEN locked_in_at END DESC NULLS LAST,
      CASE WHEN _sort NOT IN ('company', 'date') THEN visible.amount END DESC, id
    LIMIT 25 OFFSET greatest(0, least(coalesce(_page, 0), 10000)) * 25
  )
  SELECT jsonb_build_object(
    'currency', 'BDT', 'count', count(*), 'total', coalesce(sum(amount), 0)::text,
    'month', coalesce(sum(amount) FILTER (WHERE locked_in_at >=
      date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka'
      AND locked_in_at < (date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka') + interval '1 month')
        AT TIME ZONE 'Asia/Dhaka'), 0)::text,
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(result_page)) FROM result_page), '[]'::jsonb)
  ) FROM visible
$$;
REVOKE ALL ON FUNCTION public.secured_projects(uuid,uuid,uuid,text,date,date,text,integer,boolean,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secured_projects(uuid,uuid,uuid,text,date,date,text,integer,boolean,boolean) TO authenticated;

-- Broadcast only invalidation signals. Re-fetch under the current caller's RLS.
CREATE POLICY "Organization members receive project refresh signals" ON realtime.messages
  FOR SELECT TO authenticated USING (realtime.topic() = 'secured-projects:' || (SELECT private.current_org())::text);

CREATE FUNCTION private.ring_secured_projects() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_org uuid;
  next_org uuid;
  topic_event text := 'access_changed';
BEGIN
  IF TG_TABLE_NAME = 'leads' AND TG_OP = 'UPDATE' THEN
    IF ROW(OLD.owner_id, OLD.team_id, OLD.deleted_at) IS NOT DISTINCT FROM
       ROW(NEW.owner_id, NEW.team_id, NEW.deleted_at) THEN topic_event := 'changed'; END IF;
    IF topic_event = 'changed' AND OLD.locked_in_value IS NULL AND NEW.locked_in_value IS NULL
      AND OLD.progress <> 100 AND NEW.progress <> 100 THEN RETURN NULL; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN previous_org := OLD.organization_id; END IF;
  IF TG_OP <> 'DELETE' THEN next_org := NEW.organization_id; END IF;
  IF next_org IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, topic_event, 'secured-projects:' || next_org::text, true);
  END IF;
  IF previous_org IS NOT NULL AND previous_org IS DISTINCT FROM next_org THEN
    PERFORM realtime.send('{}'::jsonb, topic_event, 'secured-projects:' || previous_org::text, true);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER leads_secured_projects_refresh AFTER UPDATE OR DELETE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER collaborators_secured_projects_refresh AFTER INSERT OR UPDATE OR DELETE ON public.lead_collaborators
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER roles_secured_projects_refresh AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER profiles_secured_projects_refresh AFTER UPDATE OF status, organization_id ON public.profiles
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER team_members_secured_projects_refresh AFTER INSERT OR UPDATE OR DELETE ON public.team_memberships
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();

REVOKE ALL ON FUNCTION private.guard_lead_lock_in(), private.audit_lead_lock_in(),
  private.ring_secured_projects() FROM PUBLIC, anon, authenticated;
