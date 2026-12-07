-- Existing Audit Log and lead activities are read in place. Only missing event types need new storage.
CREATE TABLE private.leads_log_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  actor_id uuid,
  conversation_id uuid,
  event_key text UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  action text NOT NULL,
  old_values jsonb,
  new_values jsonb
);
ALTER TABLE private.leads_log_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.leads_log_events FROM PUBLIC, anon, authenticated;
CREATE INDEX leads_log_events_org_time ON private.leads_log_events (organization_id, occurred_at DESC, id);
CREATE INDEX leads_log_audit_org_time ON public.audit_logs (organization_id, created_at DESC, entity_id)
  WHERE entity_type = 'lead';
CREATE INDEX leads_log_activity_org_time ON public.lead_activities (organization_id, occurred_at DESC, id);

CREATE POLICY "Organization members receive leads log signals" ON realtime.messages FOR SELECT TO authenticated
  USING (realtime.topic() = 'leads-log:' || (SELECT private.current_org())::text);

CREATE FUNCTION private.leads_log_ring() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid;
  signal text := 'changed';
BEGIN
  IF TG_TABLE_NAME = 'audit_logs' THEN
    IF NEW.action IN ('communication.access_changed','communication.link','communication.unlink',
       'communication.reviewed_history_link','communication.target_changed') THEN
      signal := 'access_changed';
    ELSIF NEW.entity_type <> 'lead' THEN
      RETURN NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'comm_target_rules' THEN
    signal := 'access_changed';
  END IF;
  org := CASE WHEN TG_OP = 'DELETE' THEN OLD.organization_id ELSE NEW.organization_id END;
  IF org IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, signal, 'leads-log:' || org::text, true);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER leads_log_audit_ring AFTER INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.leads_log_ring();
CREATE TRIGGER leads_log_activity_ring AFTER INSERT ON public.lead_activities
  FOR EACH ROW EXECUTE FUNCTION private.leads_log_ring();
CREATE TRIGGER leads_log_event_ring AFTER INSERT ON private.leads_log_events
  FOR EACH ROW EXECUTE FUNCTION private.leads_log_ring();
CREATE TRIGGER leads_log_rules_ring AFTER INSERT OR UPDATE OR DELETE ON public.comm_target_rules
  FOR EACH ROW EXECUTE FUNCTION private.leads_log_ring();

-- Projection of committed mutations absent from the existing audit trail.
CREATE FUNCTION private.capture_leads_log_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous jsonb;
  next_value jsonb;
  record_data jsonb;
  lead uuid;
  org uuid;
  event_action text;
BEGIN
  IF TG_OP <> 'INSERT' THEN previous := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN next_value := to_jsonb(NEW); END IF;
  record_data := coalesce(next_value, previous);
  org := (record_data->>'organization_id')::uuid;

  IF TG_TABLE_NAME = 'tasks' THEN
    lead := (record_data->>'lead_id')::uuid;
    event_action := CASE
      WHEN TG_OP = 'INSERT' THEN 'follow_up.created'
      WHEN TG_OP = 'DELETE' THEN 'follow_up.deleted'
      WHEN NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status THEN 'follow_up.completed'
      ELSE 'follow_up.updated' END;
    -- Only explicitly selected fields can appear in this log.
    IF previous IS NOT NULL THEN
      previous := jsonb_build_object('title', previous->'title', 'due_at', previous->'due_at',
        'assigned_to', previous->'assigned_to', 'status', previous->'status', 'priority', previous->'priority');
    END IF;
    IF next_value IS NOT NULL THEN
      next_value := jsonb_build_object('title', next_value->'title', 'due_at', next_value->'due_at',
        'assigned_to', next_value->'assigned_to', 'status', next_value->'status', 'priority', next_value->'priority');
    END IF;
    IF TG_OP = 'UPDATE' AND previous IS NOT DISTINCT FROM next_value AND NEW.lead_id IS NOT DISTINCT FROM OLD.lead_id
       AND NEW.description IS NOT DISTINCT FROM OLD.description THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND NEW.lead_id IS DISTINCT FROM OLD.lead_id AND OLD.lead_id IS NOT NULL THEN
      INSERT INTO private.leads_log_events (organization_id, lead_id, actor_id, action)
        VALUES (OLD.organization_id, OLD.lead_id, auth.uid(), 'follow_up.unlinked');
      previous := NULL;
      event_action := 'follow_up.linked';
    END IF;
  ELSIF TG_TABLE_NAME = 'lead_assets' THEN
    IF TG_OP = 'DELETE' THEN
      IF NOT OLD.ready THEN RETURN NULL; END IF;
      event_action := 'file.deleted';
    ELSE
      IF NOT NEW.ready OR (TG_OP = 'UPDATE' AND OLD.ready) THEN RETURN NULL; END IF;
      event_action := 'file.uploaded';
    END IF;
    lead := (record_data->>'lead_id')::uuid;
    IF previous IS NOT NULL AND TG_OP = 'DELETE' THEN
      previous := jsonb_build_object('file_id', previous->'id', 'name', previous->'name',
        'direction', previous->'direction', 'category', previous->'category');
    ELSE
      previous := NULL;
    END IF;
    IF next_value IS NOT NULL THEN
      next_value := jsonb_build_object('file_id', next_value->'id', 'name', next_value->'name',
        'direction', next_value->'direction', 'category', next_value->'category');
    END IF;
  ELSIF TG_TABLE_NAME = 'lead_activities' THEN
    IF record_data->>'type' <> 'note' THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND NEW.description IS NOT DISTINCT FROM OLD.description THEN RETURN NULL; END IF;
    lead := (record_data->>'lead_id')::uuid;
    event_action := CASE WHEN TG_OP = 'DELETE' THEN 'note.deleted' ELSE 'note.updated' END;
    -- Lead notes are lead-scoped. Personal notes use a different table and are never captured.
    previous := CASE WHEN previous IS NOT NULL THEN jsonb_build_object('note', left(previous->>'description', 2000)) END;
    next_value := CASE WHEN next_value IS NOT NULL THEN jsonb_build_object('note', left(next_value->>'description', 2000)) END;
  ELSE
    IF OLD.deleted_at IS NULL OR NEW.deleted_at IS NOT NULL THEN RETURN NULL; END IF;
    lead := NEW.id;
    event_action := 'lead.restored';
    previous := NULL;
    next_value := NULL;
  END IF;

  IF lead IS NOT NULL THEN
    INSERT INTO private.leads_log_events (organization_id, lead_id, actor_id, action, old_values, new_values)
      VALUES (org, lead, auth.uid(), event_action, previous, next_value);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER leads_log_follow_up AFTER INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.capture_leads_log_change();
CREATE TRIGGER leads_log_attachment AFTER INSERT OR UPDATE OF ready OR DELETE ON public.lead_assets
  FOR EACH ROW EXECUTE FUNCTION private.capture_leads_log_change();
CREATE TRIGGER leads_log_note_change AFTER UPDATE OR DELETE ON public.lead_activities
  FOR EACH ROW EXECUTE FUNCTION private.capture_leads_log_change();
CREATE TRIGGER leads_log_lead_restore AFTER UPDATE OF deleted_at ON public.leads
  FOR EACH ROW WHEN (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL)
  EXECUTE FUNCTION private.capture_leads_log_change();

-- Observe persisted communication outcomes. Store no subject, address, preview, note, or message content.
CREATE FUNCTION private.capture_leads_log_communication() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  conversation public.comm_conversations;
  conversation_id uuid;
  event_action text;
  event_actor uuid;
  dedupe_key text;
BEGIN
  conversation_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.conversation_id ELSE NEW.conversation_id END;
  SELECT * INTO conversation FROM public.comm_conversations c WHERE c.id = conversation_id;
  IF NOT FOUND OR conversation.lead_id IS NULL THEN RETURN NULL; END IF;

  IF TG_TABLE_NAME = 'comm_messages' THEN
    IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
    event_action := CASE
      WHEN NEW.direction = 'inbound' AND NEW.status = 'received' THEN 'communication.received'
      WHEN NEW.direction = 'outbound' AND NEW.status IN ('accepted','sent','delivered','read') THEN 'communication.sent'
      WHEN NEW.direction = 'outbound' AND NEW.status = 'failed' THEN 'communication.failed' END;
    IF event_action IS NULL THEN RETURN NULL; END IF;
    event_actor := CASE WHEN NEW.direction = 'outbound' THEN NEW.sender_id END;
    dedupe_key := NEW.id::text || ':' || event_action;
    event_action := event_action || '_' || conversation.channel::text;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.body IS NOT DISTINCT FROM OLD.body THEN RETURN NULL; END IF;
    event_actor := coalesce(auth.uid(), CASE WHEN TG_OP = 'INSERT' THEN NEW.author_id END);
    event_action := CASE TG_OP WHEN 'INSERT' THEN 'communication.note_added'
      WHEN 'DELETE' THEN 'communication.note_removed' ELSE 'communication.note_edited' END;
  END IF;

  INSERT INTO private.leads_log_events (organization_id, lead_id, actor_id, conversation_id, event_key, action)
    VALUES (conversation.organization_id, conversation.lead_id, event_actor, conversation.id, dedupe_key, event_action)
    ON CONFLICT (event_key) DO NOTHING;
  RETURN NULL;
END $$;

CREATE TRIGGER leads_log_message_outcome AFTER INSERT OR UPDATE OF status ON public.comm_messages
  FOR EACH ROW EXECUTE FUNCTION private.capture_leads_log_communication();
CREATE TRIGGER leads_log_communication_note AFTER INSERT OR UPDATE OR DELETE ON public.comm_notes
  FOR EACH ROW EXECUTE FUNCTION private.capture_leads_log_communication();

CREATE FUNCTION private.leads_log_fields(_old jsonb, _new jsonb, _keys text[])
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('field', k, 'before', _old->>k, 'after', _new->>k) ORDER BY position), '[]'::jsonb)
  FROM unnest(_keys) WITH ORDINALITY AS fields(k, position)
  WHERE (_old->>k) IS DISTINCT FROM (_new->>k)
$$;

CREATE FUNCTION public.get_leads_log(
  _period text DEFAULT 'week', _from date DEFAULT NULL, _to date DEFAULT NULL,
  _actor uuid DEFAULT NULL, _category text DEFAULT NULL, _team uuid DEFAULT NULL,
  _source text DEFAULT NULL, _search text DEFAULT '', _lead_search text DEFAULT '',
  _oldest boolean DEFAULT false, _page integer DEFAULT 0, _export boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid := private.current_org();
  admin boolean := coalesce(private.is_org_admin(), false);
  can_export boolean;
  today date := (now() AT TIME ZONE 'Asia/Dhaka')::date;
  lower_bound timestamptz;
  upper_bound timestamptz;
  result jsonb;
BEGIN
  IF org IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'Active organization membership required' USING ERRCODE = '42501'; END IF;
  can_export := admin OR coalesce(private.my_role()::text = 'manager', false);
  IF _export AND NOT can_export THEN RAISE EXCEPTION 'Lead log export requires management access' USING ERRCODE = '42501'; END IF;
  IF _period IS NULL OR _period NOT IN ('today','yesterday','week','month30','month','custom','all') THEN
    RAISE EXCEPTION 'Invalid activity date range' USING ERRCODE = '22023';
  END IF;
  IF _period = 'custom' AND (_from IS NULL OR _to IS NULL OR _from > _to
      OR NOT isfinite(_from) OR NOT isfinite(_to) OR _from < '1900-01-01' OR _to > '9999-12-30') THEN
    RAISE EXCEPTION 'Select a valid start and end date' USING ERRCODE = '22023';
  END IF;

  lower_bound := (CASE _period WHEN 'today' THEN today WHEN 'yesterday' THEN today - 1
    WHEN 'week' THEN today - 6 WHEN 'month30' THEN today - 29
    WHEN 'month' THEN date_trunc('month', today::timestamp)::date
    WHEN 'custom' THEN _from ELSE '-infinity'::date END)::timestamp AT TIME ZONE 'Asia/Dhaka';
  upper_bound := (CASE _period WHEN 'yesterday' THEN today WHEN 'custom' THEN _to + 1
    WHEN 'all' THEN 'infinity'::date ELSE today + 1 END)::timestamp AT TIME ZONE 'Asia/Dhaka';

  WITH source AS (
    SELECT a.id, a.entity_id AS lead_id, a.actor_id, a.action, a.created_at AS occurred_at,
      CASE WHEN a.action IN ('lead.collaborator_added','lead.collaborator_removed')
        THEN coalesce(prior.new_values || coalesce(a.old_values,'{}'::jsonb),a.old_values)
        ELSE a.old_values END AS old_values,
      a.new_values, NULL::text AS description, NULL::uuid AS conversation_id, 'audit'::text AS origin
    FROM public.audit_logs a
    LEFT JOIN LATERAL (
      SELECT earlier.new_values FROM public.audit_logs earlier
      WHERE a.action IN ('lead.collaborator_added','lead.collaborator_removed','communication.target_changed')
        AND earlier.organization_id = a.organization_id AND earlier.entity_type = 'lead'
        AND earlier.entity_id = a.entity_id AND (earlier.created_at,earlier.id) < (a.created_at,a.id)
        AND (CASE WHEN a.action = 'communication.target_changed' THEN earlier.action = a.action
          ELSE earlier.action IN ('lead.collaborator_added','lead.collaborator_removed')
            AND coalesce(earlier.new_values->>'user_id',earlier.old_values->>'user_id')
              = coalesce(a.new_values->>'user_id',a.old_values->>'user_id') END)
      ORDER BY earlier.created_at DESC,earlier.id DESC LIMIT 1
    ) prior ON true
    WHERE a.organization_id = org AND a.entity_type = 'lead' AND a.entity_id IS NOT NULL
      AND a.created_at >= lower_bound AND a.created_at < upper_bound
      AND (_actor IS NULL OR a.actor_id = _actor)
      AND a.action IN ('lead.created','lead.updated','lead.deleted','lead.archived','lead.restored',
        'lead.assigned','lead.transferred','lead.status_changed','lead.progress_updated',
        'lead.project_locked','lead.project_automatically_locked','lead.project_relocked','lead.project_unlocked','lead.project_revised',
        'lead.collaborator_added','lead.collaborator_removed','lead.transfer_requested',
        'lead.transfer_approved','lead.transfer_rejected','file.uploaded','file.deleted',
        'communication.target_changed','communication.lead_contacts_updated')
      AND (a.action NOT IN ('lead.collaborator_added','communication.target_changed')
        OR a.new_values IS DISTINCT FROM prior.new_values)
    UNION ALL
    SELECT a.id, l.id, a.actor_id, a.action, a.created_at, NULL, NULL, NULL, a.entity_id, 'audit'
    FROM public.audit_logs a
    JOIN public.leads l ON l.organization_id = a.organization_id
      AND l.id::text = coalesce(a.new_values->>'lead_id', a.old_values->>'lead_id')
    WHERE a.organization_id = org AND a.entity_type = 'comm_conversation' AND a.entity_id IS NOT NULL
      AND a.created_at >= lower_bound AND a.created_at < upper_bound
      AND (_actor IS NULL OR a.actor_id = _actor)
      AND a.action IN ('communication.link','communication.unlink','communication.reviewed_history_link')
    UNION ALL
    SELECT a.id, a.lead_id, a.user_id,
      CASE WHEN a.type = 'note' THEN 'note.added' ELSE 'activity.' || a.type::text END,
      a.occurred_at, NULL, NULL,
      CASE WHEN a.type::text NOT IN ('email','note') THEN left(a.description, 2000) END, NULL, 'activity'
    FROM public.lead_activities a
    WHERE a.organization_id = org AND a.occurred_at >= lower_bound AND a.occurred_at < upper_bound
      AND (_actor IS NULL OR a.user_id = _actor)
      AND a.type::text IN ('note','call','meeting','visit','email','check_in')
    UNION ALL
    SELECT e.id, e.lead_id, e.actor_id, e.action, e.occurred_at, e.old_values, e.new_values, NULL,
      e.conversation_id, 'event'
    FROM private.leads_log_events e
    WHERE e.organization_id = org AND e.occurred_at >= lower_bound AND e.occurred_at < upper_bound
      AND (_actor IS NULL OR e.actor_id = _actor)
      AND (e.action NOT IN ('file.uploaded','file.deleted') OR NOT EXISTS (
        SELECT FROM public.audit_logs native
        WHERE native.organization_id = e.organization_id AND native.entity_type = 'lead'
          AND native.entity_id = e.lead_id AND native.action = e.action AND native.created_at = e.occurred_at
          AND coalesce(native.new_values->>'file_id',native.old_values->>'file_id')
            = coalesce(e.new_values->>'file_id',e.old_values->>'file_id')
      ))
  ), visible AS MATERIALIZED (
    SELECT s.*, l.name AS lead_name, l.company_name, l.deleted_at IS NULL AS active_lead,
      l.team_id AS current_team, coalesce(p.full_name, '') AS employee_name, t.name AS team_name
    FROM source s
    JOIN public.leads l ON l.id = s.lead_id AND l.organization_id = org
    LEFT JOIN public.profiles p ON p.id = s.actor_id AND p.organization_id = org
    LEFT JOIN public.teams t ON t.id = l.team_id AND t.organization_id = org
    WHERE (CASE WHEN l.deleted_at IS NULL THEN private.can_view_lead(l.id)
      ELSE admin OR coalesce(private.manages_team(l.team_id), false) END)
      AND (_source IS NULL OR (_source = 'employee' AND s.actor_id IS NOT NULL)
        OR (_source = 'system' AND s.actor_id IS NULL))
      AND (_team IS NULL OR coalesce(s.new_values->>'team_id', s.old_values->>'team_id', l.team_id::text) = _team::text)
      AND (s.conversation_id IS NULL OR (l.deleted_at IS NULL AND private.can_view_conversation(s.conversation_id)))
      AND (coalesce(btrim(_lead_search), '') = '' OR strpos(lower(concat_ws(' ',l.company_name,l.name)),
        lower(left(btrim(_lead_search),200))) > 0)
  ), fields AS (
    SELECT v.*,
      CASE
        WHEN action = 'lead.updated' THEN private.leads_log_fields(old_values,new_values,ARRAY[
          'name','company_name','contact_person','phone','email','address','latitude','longitude','source',
          'priority','next_follow_up_at','lead_date','progress','description','project_type','estimated_value','boq_status','boq_notes',
          'owner_id','team_id','status'])
        WHEN action = 'lead.progress_updated' THEN private.leads_log_fields(old_values,new_values,ARRAY['progress'])
        WHEN action = 'lead.status_changed' THEN private.leads_log_fields(old_values,new_values,ARRAY['status','lost_reason'])
        WHEN action IN ('lead.assigned','lead.transferred') THEN private.leads_log_fields(old_values,new_values,ARRAY['owner_id','team_id'])
        WHEN action LIKE 'lead.project_%' THEN private.leads_log_fields(old_values,new_values,ARRAY['value','reason','method'])
        WHEN action LIKE 'file.%' THEN private.leads_log_fields(old_values,new_values,ARRAY['name','direction','category'])
        WHEN action LIKE 'lead.collaborator_%' THEN private.leads_log_fields(old_values,new_values,ARRAY['user_id','role'])
        WHEN action LIKE 'follow_up.%' THEN private.leads_log_fields(old_values,new_values,ARRAY['title','due_at','assigned_to','status','priority'])
        WHEN action IN ('note.updated','note.deleted') THEN private.leads_log_fields(old_values,new_values,ARRAY['note'])
        WHEN action = 'communication.lead_contacts_updated' THEN private.leads_log_fields(old_values,new_values,ARRAY['additional_contacts'])
        ELSE '[]'::jsonb END AS changes
    FROM visible v
  ), classified AS (
    SELECT f.*,
      CASE WHEN action = 'lead.created' THEN 'created'
        WHEN action IN ('lead.deleted','lead.archived','lead.restored') THEN 'lifecycle'
        WHEN action LIKE 'lead.project_%' THEN 'lock_in'
        WHEN action IN ('lead.assigned','lead.transferred') OR action LIKE 'lead.transfer_%' THEN 'assignment'
        WHEN action = 'lead.status_changed' THEN 'status'
        WHEN action LIKE 'lead.collaborator_%' OR action = 'communication.target_changed' THEN 'access'
        WHEN action LIKE 'file.%' THEN 'attachment'
        WHEN action LIKE 'follow_up.%' THEN 'follow_up'
        WHEN action LIKE 'note.%' OR action LIKE 'communication.note_%' THEN 'note'
        WHEN action LIKE 'communication.%' AND action <> 'communication.lead_contacts_updated' OR action = 'activity.email' THEN 'communication'
        WHEN action = 'lead.progress_updated' OR changes @> '[{"field":"progress"}]' THEN 'progress'
        WHEN changes @> '[{"field":"estimated_value"}]' THEN 'value'
        WHEN changes @> '[{"field":"latitude"}]' OR changes @> '[{"field":"longitude"}]' OR changes @> '[{"field":"address"}]' THEN 'location'
        WHEN action = 'communication.lead_contacts_updated' OR changes @> '[{"field":"phone"}]' OR changes @> '[{"field":"email"}]' OR changes @> '[{"field":"contact_person"}]' THEN 'contact'
        WHEN action = 'lead.updated' THEN 'updated' ELSE 'activity' END AS category,
      CASE WHEN origin = 'audit' AND (action = 'lead.updated' OR action = 'lead.progress_updated' OR action LIKE 'lead.project_%'
        OR action IN ('lead.status_changed','lead.deleted','lead.assigned','lead.transferred'))
        THEN concat(lead_id, '/', coalesce(actor_id::text, 'system'), '/', occurred_at::text)
        ELSE id::text END AS save_key
    FROM fields f
    WHERE (action NOT IN ('lead.updated','lead.progress_updated') OR changes <> '[]'::jsonb)
      AND (action <> 'lead.progress_updated' OR NOT EXISTS (
        SELECT FROM visible parent WHERE parent.action='lead.updated' AND parent.lead_id=f.lead_id
          AND parent.actor_id IS NOT DISTINCT FROM f.actor_id AND parent.occurred_at=f.occurred_at
          AND parent.new_values ? 'progress'))
  ), grouped AS (
    SELECT min(id::text) AS id, save_key, lead_id, actor_id, employee_name, lead_name, company_name, team_name, active_lead,
      occurred_at, array_agg(DISTINCT category) AS categories, array_agg(DISTINCT action) AS actions,
      jsonb_agg(jsonb_build_object('action',action,'category',category,'description',description,'changes',changes)
        ORDER BY (action = 'lead.updated'), action, id) AS details
    FROM classified
    GROUP BY save_key, lead_id, actor_id, employee_name, lead_name, company_name, team_name, active_lead, occurred_at
  ), filtered AS MATERIALIZED (
    SELECT g.* FROM grouped g
    WHERE (_category IS NULL OR _category = ANY(categories) OR
      (_category = 'progress' AND details @> '[{"changes":[{"field":"progress"}]}]') OR
      (_category = 'value' AND details @> '[{"changes":[{"field":"estimated_value"}]}]') OR
      (_category = 'contact' AND (details @> '[{"changes":[{"field":"email"}]}]' OR details @> '[{"changes":[{"field":"phone"}]}]' OR details @> '[{"changes":[{"field":"contact_person"}]}]')) OR
      (_category = 'location' AND (details @> '[{"changes":[{"field":"latitude"}]}]' OR details @> '[{"changes":[{"field":"longitude"}]}]' OR details @> '[{"changes":[{"field":"address"}]}]')))
      AND (coalesce(btrim(_search),'') = '' OR strpos(lower(concat_ws(' ',company_name,lead_name,employee_name,team_name,
        replace(replace(array_to_string(actions,' '),'.',' '),'_',' '), details::text)),
        lower(left(btrim(_search),200))) > 0)
  ), paged AS (
    SELECT id, lead_id, actor_id, employee_name, lead_name, company_name, team_name, active_lead,
      occurred_at, categories, actions, details
    FROM filtered
    ORDER BY CASE WHEN _oldest THEN occurred_at END ASC, occurred_at DESC, id
    LIMIT CASE WHEN _export THEN 5000 ELSE 40 END
    OFFSET CASE WHEN _export THEN 0 ELSE greatest(0, least(coalesce(_page,0),100000)) * 40 END
  )
  SELECT jsonb_build_object('can_export',can_export,
    'total',count(*),
    'created',count(DISTINCT lead_id) FILTER (WHERE 'lead.created'=ANY(actions)),
    'updated',count(DISTINCT lead_id) FILTER (WHERE categories && ARRAY['updated','progress','value','contact','location','assignment','status','lock_in']),
    'deleted',count(DISTINCT lead_id) FILTER (WHERE 'lead.deleted'=ANY(actions)),
    'locked',count(DISTINCT lead_id) FILTER (WHERE actions && ARRAY['lead.project_locked','lead.project_relocked','lead.project_automatically_locked']),
    'rows',coalesce((SELECT jsonb_agg(to_jsonb(paged)) FROM paged),'[]'::jsonb))
  INTO result FROM filtered;
  IF _export AND (result->>'total')::integer > 5000 THEN
    RAISE EXCEPTION 'Narrow the filters to export at most 5000 activities' USING ERRCODE = '22023';
  END IF;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION private.leads_log_ring(), private.capture_leads_log_change(),
  private.capture_leads_log_communication(), private.leads_log_fields(jsonb,jsonb,text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_leads_log(text,date,date,uuid,text,uuid,text,text,text,boolean,integer,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_leads_log(text,date,date,uuid,text,uuid,text,text,text,boolean,integer,boolean) TO authenticated;
