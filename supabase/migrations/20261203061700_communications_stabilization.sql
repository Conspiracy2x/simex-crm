BEGIN;

-- Keep the original echo row for audit, while showing only the attributed message.
ALTER TABLE public.comm_messages
  ADD COLUMN superseded_by uuid REFERENCES public.comm_messages(id) ON DELETE SET NULL,
  ADD COLUMN superseded_provider_id text;
ALTER POLICY comm_messages_read ON public.comm_messages USING (
  superseded_by IS NULL AND organization_id = (SELECT private.current_org())
  AND private.can_view_conversation(conversation_id)
);

ALTER FUNCTION public.comm_ingest(uuid,jsonb) RENAME TO comm_ingest_unlocked;
ALTER FUNCTION public.comm_ingest_unlocked(uuid,jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.comm_ingest_unlocked(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.comm_ingest(_account uuid, _m jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE pid text := _m->>'provider_message_id';
BEGIN
  IF pid IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_account::text || ':' || pid, 0));
  END IF;
  RETURN private.comm_ingest_unlocked(_account, _m);
END $$;
REVOKE ALL ON FUNCTION public.comm_ingest(uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_ingest(uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.comm_mark_outbound(_message uuid, _provider_id text, _ok boolean, _error jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE original public.comm_messages; echo public.comm_messages;
BEGIN
  SELECT * INTO original FROM public.comm_messages WHERE id = _message AND direction = 'outbound';
  IF original.id IS NULL OR original.superseded_by IS NOT NULL THEN RETURN; END IF;
  IF _ok AND _provider_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(original.account_id::text || ':' || _provider_id, 0));
  END IF;
  SELECT * INTO original FROM public.comm_messages WHERE id = _message FOR UPDATE;
  IF original.id IS NULL OR original.superseded_by IS NOT NULL THEN RETURN; END IF;

  IF _ok AND _provider_id IS NOT NULL THEN
    SELECT * INTO echo FROM public.comm_messages
      WHERE account_id = original.account_id AND provider_message_id = _provider_id AND id <> _message
      FOR UPDATE;
    IF echo.id IS NOT NULL THEN
      IF (original.sender_id IS NULL AND original.sender_display_name IS NULL) OR echo.sender_id IS NOT NULL OR echo.direction <> 'outbound'
        OR echo.organization_id <> original.organization_id OR echo.conversation_id <> original.conversation_id
        OR NOT EXISTS (SELECT 1 FROM public.comm_accounts WHERE id = original.account_id AND channel = 'whatsapp')
      THEN RAISE EXCEPTION 'Provider receipt matches a different message' USING ERRCODE = '23505'; END IF;
      UPDATE public.comm_messages SET superseded_by = _message,
        superseded_provider_id = provider_message_id, provider_message_id = NULL WHERE id = echo.id;
      IF NOT EXISTS (SELECT 1 FROM public.comm_attachments WHERE message_id = _message) THEN
        UPDATE public.comm_attachments SET message_id = _message WHERE message_id = echo.id;
      END IF;
    END IF;
  END IF;
  -- A late transport error must not overwrite an already confirmed receipt.
  IF NOT _ok AND original.provider_message_id IS NOT NULL THEN RETURN; END IF;
  UPDATE public.comm_messages SET
    provider_message_id = CASE WHEN _ok THEN COALESCE(_provider_id, provider_message_id) ELSE provider_message_id END,
    provider_timestamp = COALESCE(provider_timestamp, echo.provider_timestamp),
    status = CASE
      WHEN NOT _ok THEN 'failed'
      WHEN status IN ('read','delivered') THEN status
      WHEN echo.status IN ('read','delivered','sent') THEN echo.status
      WHEN status IN ('pending','failed') THEN 'accepted' ELSE status END,
    status_times = jsonb_build_object(CASE WHEN _ok THEN 'accepted' ELSE 'failed' END, now())
      || COALESCE(echo.status_times, '{}'::jsonb) || status_times,
    error = CASE WHEN _ok THEN NULL ELSE _error END
  WHERE id = _message;
END $$;

CREATE OR REPLACE FUNCTION public.comm_record_account_status(_account uuid, _delivery text, _idx int, _pid text,
  _status text, _ts timestamptz, _errors jsonb, _recipient text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _status NOT IN ('sent','delivered','read','failed') OR NOT EXISTS (
    SELECT 1 FROM public.comm_accounts WHERE id = _account AND channel = 'whatsapp')
  THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(_account::text || ':' || _pid, 0));
  INSERT INTO public.comm_status_updates (account_id, delivery_id, item_index, provider_message_id, status, provider_timestamp, errors, recipient)
  VALUES (_account, _delivery, _idx, _pid, _status, _ts, _errors, _recipient) ON CONFLICT (delivery_id, item_index) DO NOTHING;
  PERFORM private.comm_apply_account_status(_account, _pid);
END $$;

-- Legacy deliveries stay in the review queue. Only direct Meta events are automatically claimed.
ALTER TABLE public.whatsapp_webhook_events ADD COLUMN claim_token uuid, ADD COLUMN claim_until timestamptz;
CREATE INDEX comm_meta_due_idx ON public.whatsapp_webhook_events(next_attempt_at, id)
  WHERE processed_at IS NULL AND delivery_id LIKE 'meta:%' AND attempts < 10;
CREATE FUNCTION public.comm_claim_webhooks(_limit integer, _ids text[] DEFAULT NULL, _exclude uuid[] DEFAULT '{}')
RETURNS SETOF public.whatsapp_webhook_events LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH candidates AS (
    SELECT id FROM public.whatsapp_webhook_events
    WHERE processed_at IS NULL AND delivery_id LIKE 'meta:%' AND attempts < 10
      AND next_attempt_at <= now() AND (claim_until IS NULL OR claim_until <= now())
      AND (_ids IS NULL OR delivery_id = ANY(_ids))
      AND id <> ALL(COALESCE(_exclude, '{}'))
    ORDER BY next_attempt_at, id LIMIT LEAST(GREATEST(COALESCE(_limit, 0), 0), 16)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.whatsapp_webhook_events e SET claim_token = gen_random_uuid(), claim_until = now() + interval '2 minutes'
  FROM candidates c WHERE e.id = c.id RETURNING e.*
$$;
REVOKE ALL ON FUNCTION public.comm_claim_webhooks(integer,text[],uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_claim_webhooks(integer,text[],uuid[]) TO service_role;

CREATE FUNCTION public.comm_finish_webhook(_id uuid, _claim uuid, _organization uuid, _error text, _retry_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.whatsapp_webhook_events SET claim_token = NULL, claim_until = NULL,
    organization_id = COALESCE(_organization, organization_id),
    processed_at = CASE WHEN _error IS NULL THEN now() ELSE NULL END,
    processing_error = left(_error, 500),
    attempts = attempts + CASE WHEN _error IS NULL THEN 0 ELSE 1 END,
    next_attempt_at = COALESCE(_retry_at, next_attempt_at)
  WHERE id = _id AND claim_token = _claim AND processed_at IS NULL;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.comm_finish_webhook(uuid,uuid,uuid,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_finish_webhook(uuid,uuid,uuid,text,timestamptz) TO service_role;

CREATE TABLE private.comm_sync_runs (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_finished_at timestamptz NOT NULL,
  failures integer NOT NULL CHECK (failures >= 0)
);
ALTER TABLE private.comm_sync_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.comm_sync_runs FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.comm_record_sync_run(_failures integer) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO private.comm_sync_runs (last_finished_at, failures) VALUES (now(), GREATEST(_failures, 0))
  ON CONFLICT (singleton) DO UPDATE SET last_finished_at = EXCLUDED.last_finished_at, failures = EXCLUDED.failures
$$;
REVOKE ALL ON FUNCTION public.comm_record_sync_run(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_record_sync_run(integer) TO service_role;

CREATE FUNCTION public.comm_workspace_health() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org uuid := private.current_org();
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'scheduler', (SELECT jsonb_build_object('finishedAt', last_finished_at, 'failures', failures) FROM private.comm_sync_runs),
    'flags', (SELECT jsonb_build_object(
      'legacy', count(*) FILTER (WHERE delivery_id NOT LIKE 'meta:%'),
      'due', count(*) FILTER (WHERE delivery_id LIKE 'meta:%' AND attempts < 10 AND next_attempt_at <= now()),
      'terminal', count(*) FILTER (WHERE delivery_id LIKE 'meta:%' AND attempts >= 10),
      'oldest', min(received_at))
      FROM public.whatsapp_webhook_events WHERE organization_id = org AND processed_at IS NULL),
    'accounts', (SELECT jsonb_build_object('officeWhatsApp', count(*) FILTER (WHERE channel = 'whatsapp' AND owner_id IS NOT NULL),
      'companyEmail', count(*) FILTER (WHERE channel = 'email' AND owner_id IS NULL AND NOT employee_managed))
      FROM public.comm_accounts WHERE organization_id = org AND status = 'connected'));
END $$;

-- Review archived company WhatsApp or exact company email matches, without exposing content.
-- Private mailboxes and employee-owned WhatsApp history are outside this administrative review.
CREATE FUNCTION private.comm_history_candidates(_id uuid DEFAULT NULL)
RETURNS TABLE(conversation_id uuid, lead_id uuid, channel public.comm_channel, last_message_at timestamptz, contact_suffix text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id, CASE WHEN cardinality(m.ids) = 1 AND private.can_contribute_lead(m.ids[1]) THEN m.ids[1] END,
    c.channel, c.last_message_at, CASE WHEN c.channel = 'whatsapp' THEN right(c.contact_address, 4) END
  FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    AND a.organization_id = c.organization_id AND a.channel = c.channel
  CROSS JOIN LATERAL (SELECT private.comm_match_leads(c.organization_id, c.channel, c.contact_address) AS ids) m
  WHERE private.comm_admin_here() AND c.organization_id = private.current_org()
    AND c.lead_id IS NULL AND a.owner_id IS NULL AND NOT a.employee_managed
    AND (_id IS NULL OR c.id = _id)
    AND (a.channel = 'email' OR a.status = 'disconnected')
    AND (a.channel = 'whatsapp' OR (cardinality(m.ids) = 1 AND private.can_contribute_lead(m.ids[1])))
$$;
REVOKE ALL ON FUNCTION private.comm_history_candidates(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.comm_review_history() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(c)), '[]'::jsonb) FROM (
    SELECT * FROM private.comm_history_candidates() ORDER BY last_message_at DESC NULLS LAST, conversation_id LIMIT 100
  ) c
$$;
CREATE FUNCTION public.comm_link_reviewed_history(_conversation uuid, _lead uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE org uuid := private.current_org();
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.comm_conversations WHERE id = _conversation AND organization_id = org FOR UPDATE;
  IF _lead IS NULL OR NOT private.can_contribute_lead(_lead) OR NOT EXISTS (
    SELECT 1 FROM private.comm_history_candidates(_conversation) c
    WHERE c.lead_id = _lead OR (c.channel = 'whatsapp' AND c.lead_id IS NULL)
  )
    THEN RAISE EXCEPTION 'This match is no longer eligible for review' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_conversations SET lead_id = _lead, lead_match = 'manual'
    WHERE id = _conversation AND organization_id = org;
  PERFORM private.write_audit(org, 'communication.reviewed_history_link', 'comm_conversation', _conversation,
    NULL, jsonb_build_object('lead_id', _lead));
END $$;

CREATE FUNCTION public.comm_inbox_page(_folder text, _queue text, _channel text, _account uuid, _search text, _cursor jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH visible AS (
    SELECT c, c.id, r.archived_at, d.updated_at AS draft_at, l.next_follow_up_at AS follow_up,
      (c.last_inbound_at IS NOT NULL AND (r.last_read_at IS NULL OR r.last_read_at < c.last_inbound_at)) AS unread,
      (COALESCE(l.owner_id = auth.uid(), false) OR auth.uid() = ANY(assign.ids)) AS assigned,
      (l.owner_id IS NOT NULL OR cardinality(assign.ids) > 0) AS has_assignment,
      (r.archived_at IS NOT NULL AND (c.last_inbound_at IS NULL OR c.last_inbound_at <= r.archived_at)) AS archived,
      (c.last_inbound_at IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.comm_messages m WHERE m.conversation_id = c.id AND m.superseded_by IS NULL
          AND m.direction = 'outbound' AND m.status IN ('accepted','sent','delivered','read')
          AND COALESCE(m.provider_timestamp, m.created_at) >= c.last_inbound_at)) AS needs_reply,
      l.status AS lead_status
    FROM public.comm_conversations c
    JOIN public.comm_accounts a ON a.id = c.account_id AND a.organization_id = c.organization_id AND a.channel = c.channel
    LEFT JOIN public.comm_reads r ON r.conversation_id = c.id AND r.user_id = auth.uid()
    LEFT JOIN public.comm_drafts d ON d.conversation_id = c.id AND d.user_id = auth.uid()
    LEFT JOIN public.leads l ON l.id = c.lead_id AND l.organization_id = c.organization_id AND l.deleted_at IS NULL
    LEFT JOIN public.comm_target_rules cr ON cr.organization_id = c.organization_id AND cr.target_type = 'conversation' AND cr.target_id = c.id
    LEFT JOIN public.comm_target_rules lr ON lr.organization_id = c.organization_id AND lr.target_type = 'lead' AND lr.target_id = c.lead_id
    CROSS JOIN LATERAL (SELECT array_remove(COALESCE(cr.assignees, ARRAY[c.assigned_to]) || COALESCE(lr.assignees, '{}'), NULL) ids) assign
    WHERE auth.uid() IS NOT NULL AND c.organization_id = private.current_org() AND private.can_view_conversation(c.id)
      AND CASE WHEN c.channel = 'whatsapp' THEN a.owner_id = auth.uid()
        ELSE a.owner_id IS NULL AND NOT a.employee_managed END
      AND (_account IS NULL OR c.account_id = _account)
      AND (_channel IS NULL OR c.channel::text = _channel)
      AND (NULLIF(trim(_search), '') IS NULL OR
        strpos(lower(concat_ws(E'\n', c.contact_name, c.contact_address, c.subject, c.last_message_preview)), lower(left(trim(_search), 200))) > 0)
  ), eligible AS (
    SELECT *, CASE WHEN _folder = 'inbox' AND assigned THEN 1 ELSE 0 END AS priority,
      CASE WHEN _queue = 'follow-ups' THEN -extract(epoch FROM follow_up)
        ELSE COALESCE(extract(epoch FROM CASE _folder WHEN 'sent' THEN (c).last_outbound_at
          WHEN 'drafts' THEN draft_at ELSE (c).last_message_at END), 0) END AS sort_value
    FROM visible
    WHERE CASE _folder WHEN 'inbox' THEN NOT archived WHEN 'archived' THEN archived
      WHEN 'sent' THEN (c).last_outbound_at IS NOT NULL WHEN 'drafts' THEN draft_at IS NOT NULL ELSE false END
      AND CASE _queue WHEN 'all' THEN true WHEN 'mine' THEN assigned WHEN 'unassigned' THEN NOT has_assignment
        WHEN 'unread' THEN unread WHEN 'needs-reply' THEN needs_reply
        WHEN 'follow-ups' THEN follow_up IS NOT NULL AND lead_status NOT IN ('won','lost') ELSE false END
  ), page AS (
    SELECT * FROM eligible
    WHERE _cursor IS NULL OR (priority,sort_value,id) <
      ((_cursor->>'priority')::integer,(_cursor->>'sort')::numeric,(_cursor->>'id')::uuid)
    ORDER BY priority DESC, sort_value DESC, id DESC LIMIT 51
  ), shown AS (
    SELECT * FROM page ORDER BY priority DESC, sort_value DESC, id DESC LIMIT 50
  )
  SELECT jsonb_build_object('rows', COALESCE((SELECT jsonb_agg(
    jsonb_build_object('conversation', to_jsonb(c), 'assigned', assigned,
      'unread', unread, 'archived', archived, 'draft', draft_at IS NOT NULL)
    ORDER BY priority DESC, sort_value DESC, id DESC) FROM shown), '[]'::jsonb),
    'next', CASE WHEN (SELECT count(*) FROM page) > 50 THEN (
      SELECT jsonb_build_object('priority', priority, 'sort', sort_value::text, 'id', id)
      FROM shown ORDER BY priority, sort_value, id LIMIT 1) END)
$$;
REVOKE ALL ON FUNCTION public.comm_workspace_health(), public.comm_review_history(),
  public.comm_link_reviewed_history(uuid,uuid), public.comm_inbox_page(text,text,text,uuid,text,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_workspace_health(), public.comm_review_history(),
  public.comm_link_reviewed_history(uuid,uuid), public.comm_inbox_page(text,text,text,uuid,text,jsonb) TO authenticated;

CREATE INDEX leads_active_map_page_idx ON public.leads(organization_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX comm_inbox_account_activity_idx ON public.comm_conversations(account_id, last_message_at DESC, id DESC);
CREATE INDEX comm_visible_message_page_idx ON public.comm_messages(conversation_id, created_at DESC, id DESC)
  WHERE superseded_by IS NULL;

-- Keep both writes atomic and leave existing RLS and role-setting triggers in force.
CREATE FUNCTION public.save_org_configuration(_name text, _settings jsonb, _allow_admin_developer boolean DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE org uuid := private.current_org();
BEGIN
  IF auth.uid() IS NULL OR org IS NULL OR NOT private.is_org_admin()
     OR (_allow_admin_developer IS NOT NULL AND NOT private.comm_admin_here())
  THEN RAISE EXCEPTION 'Organization admin access required' USING ERRCODE = '42501'; END IF;
  IF _name IS NULL OR length(trim(_name)) NOT BETWEEN 2 AND 150
    OR COALESCE(_settings->>'map_tile_url', '') !~ '^https://[^[:space:]]+[{}]z[{}][^[:space:]]*[{}]x[{}][^[:space:]]*[{}]y[{}]'
    OR length(trim(COALESCE(_settings->>'map_tile_attribution', ''))) NOT BETWEEN 3 AND 1000
    OR COALESCE((_settings->>'map_center_lat')::double precision, 1000) NOT BETWEEN -90 AND 90
    OR COALESCE((_settings->>'map_center_lng')::double precision, 1000) NOT BETWEEN -180 AND 180
  THEN RAISE EXCEPTION 'Invalid organization configuration' USING ERRCODE = '22023'; END IF;
  UPDATE public.organizations SET name = trim(_name) WHERE id = org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization could not be saved'; END IF;
  UPDATE public.organization_settings SET
    location_stale_minutes = (_settings->>'location_stale_minutes')::integer,
    location_update_seconds = (_settings->>'location_update_seconds')::integer,
    map_tile_url = trim(_settings->>'map_tile_url'),
    map_tile_attribution = trim(_settings->>'map_tile_attribution'),
    map_center_lat = (_settings->>'map_center_lat')::double precision,
    map_center_lng = (_settings->>'map_center_lng')::double precision,
    map_default_zoom = (_settings->>'map_default_zoom')::integer,
    admins_can_grant_owner = COALESCE(_allow_admin_developer, admins_can_grant_owner)
  WHERE organization_id = org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization settings could not be saved'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.save_org_configuration(text,jsonb,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_org_configuration(text,jsonb,boolean) TO authenticated;

COMMIT;
