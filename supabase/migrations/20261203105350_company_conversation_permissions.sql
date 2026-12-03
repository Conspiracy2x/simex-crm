BEGIN;

CREATE FUNCTION private.comm_email_scope(_id uuid, _account public.comm_accounts)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN _account.channel IS DISTINCT FROM 'email' THEN NULL
    WHEN _account.owner_id IS NOT NULL OR _account.employee_managed
      OR EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = _id) THEN 'private'
    WHEN _account.company_email_archive_of IS NOT NULL THEN 'archived'
    ELSE 'company'
  END
$$;
REVOKE ALL ON FUNCTION private.comm_email_scope(uuid,public.comm_accounts) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.comm_inbox_metadata(_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_object_agg(c.id, jsonb_build_object(
    'assigned', auth.uid() = ANY(people.ids) OR COALESCE(l.owner_id = auth.uid(), false),
    'hasAssignment', cardinality(people.ids) > 0 OR l.owner_id IS NOT NULL,
    'followUp', CASE WHEN l.status NOT IN ('won','lost') THEN l.next_follow_up_at END,
    'needsReply', c.last_inbound_at IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.comm_messages m WHERE m.conversation_id = c.id
        AND m.direction = 'outbound' AND m.status IN ('accepted','sent','delivered','read')
        AND COALESCE(m.provider_timestamp, m.created_at) >= c.last_inbound_at),
    'inbox', EXISTS (SELECT 1 FROM public.comm_accounts a WHERE a.id = c.account_id AND
      CASE WHEN c.channel = 'whatsapp' THEN a.owner_id = auth.uid() ELSE private.comm_account_visible(a.id) END),
    'account', jsonb_build_object('name', a.display_name, 'address', a.address, 'status', a.status,
      'employee', CASE WHEN c.channel = 'whatsapp' THEN COALESCE(p.full_name, a.former_employee_name) END),
    'emailScope', private.comm_email_scope(c.id, a),
    'canCreateFollowUp', private.comm_email_scope(c.id, a) IS NOT DISTINCT FROM 'company'
      AND private.comm_level(c.organization_id, auth.uid(), c.channel) = 'full'
      AND c.lead_id IS NOT NULL AND private.can_contribute_lead(c.lead_id),
    'canReply', private.can_reply_conversation(c.id))), '{}')
  FROM public.comm_conversations c
  JOIN public.comm_accounts a ON a.id = c.account_id AND a.organization_id = c.organization_id AND a.channel = c.channel
  LEFT JOIN public.profiles p ON p.id = a.owner_id AND p.organization_id = a.organization_id
  LEFT JOIN public.leads l ON l.id = c.lead_id AND l.organization_id = c.organization_id AND l.deleted_at IS NULL
  LEFT JOIN public.comm_target_rules own ON own.organization_id = c.organization_id AND own.target_type = 'conversation' AND own.target_id = c.id
  LEFT JOIN public.comm_target_rules lead ON lead.organization_id = c.organization_id AND lead.target_type = 'lead' AND lead.target_id = c.lead_id
  CROSS JOIN LATERAL (SELECT array_remove(COALESCE(own.assignees, ARRAY[c.assigned_to]) || COALESCE(lead.assignees, '{}'), NULL) AS ids) people
  WHERE c.id = ANY(_ids[1:500]) AND c.organization_id = private.current_org() AND private.can_view_conversation(c.id)
$$;

CREATE OR REPLACE FUNCTION public.comm_edit_target(_kind text, _target uuid, _assignees uuid[], _restricted boolean, _allowed uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o uuid := private.current_org();
  previous uuid[]; member_id uuid;
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  IF _kind = 'conversation' THEN
    PERFORM 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
      WHERE c.id = _target AND c.organization_id = o AND a.organization_id = o AND a.owner_id IS NULL AND a.company_email_archive_of IS NULL
      AND (c.channel <> 'email' OR private.comm_email_scope(c.id, a) = 'company') FOR UPDATE OF c;
    IF NOT FOUND THEN RAISE EXCEPTION 'Company conversation unavailable' USING ERRCODE = '42501'; END IF;
  ELSIF _kind = 'lead' THEN
    PERFORM 1 FROM public.leads WHERE id = _target AND organization_id = o AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lead unavailable' USING ERRCODE = '42501'; END IF;
  ELSE
    RAISE EXCEPTION 'Invalid target' USING ERRCODE = '22023';
  END IF;
  _assignees := ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(_assignees, '{}')) u ORDER BY u);
  _allowed := CASE WHEN COALESCE(_restricted, false)
    THEN ARRAY(SELECT DISTINCT u FROM unnest(COALESCE(_allowed, '{}')) u ORDER BY u) ELSE '{}' END;
  IF cardinality(_assignees) > 100 OR cardinality(_allowed) > 100 OR EXISTS (
    SELECT 1 FROM unnest(_assignees || _allowed) u WHERE NOT EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = u AND p.organization_id = o AND p.status = 'active'))
  THEN RAISE EXCEPTION 'Select active members of this organization' USING ERRCODE = '22023'; END IF;
  SELECT r.assignees INTO previous FROM public.comm_target_rules r
    WHERE r.organization_id = o AND r.target_type = _kind AND r.target_id = _target;
  IF previous IS NULL AND _kind = 'conversation' THEN
    SELECT array_remove(ARRAY[c.assigned_to], NULL) INTO previous FROM public.comm_conversations c WHERE c.id = _target;
  END IF;
  INSERT INTO public.comm_target_rules VALUES (o, _kind, _target, _assignees, COALESCE(_restricted, false), _allowed)
    ON CONFLICT (organization_id, target_type, target_id) DO UPDATE
      SET assignees = EXCLUDED.assignees, restricted = EXCLUDED.restricted, allowed = EXCLUDED.allowed;
  PERFORM private.write_audit(o, 'communication.target_changed', CASE WHEN _kind = 'lead' THEN 'lead' ELSE 'comm_conversation' END,
    _target, NULL, jsonb_build_object('assignees', _assignees, 'restricted', _restricted, 'allowed', _allowed));
  FOREACH member_id IN ARRAY _assignees LOOP
    IF NOT (member_id = ANY(COALESCE(previous, '{}'))) AND _kind = 'conversation'
       AND private.comm_view_as(_target, member_id) THEN
      PERFORM private.notify(member_id, o, 'communication_assigned', 'Conversation assigned', NULL,
        '/communications?c=' || _target::text, 'comm_conversation', _target);
    ELSIF NOT (member_id = ANY(COALESCE(previous, '{}'))) AND _kind = 'lead'
       AND private.comm_target_allowed(o, member_id, 'lead', _target)
       AND (private.comm_level(o, member_id, 'email') <> 'none' OR private.comm_level(o, member_id, 'whatsapp') <> 'none') THEN
      PERFORM private.notify(member_id, o, 'communication_assigned', 'Client follow-up assigned', NULL,
        '/communications?queue=mine', 'comm_lead_assignment', _target);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.comm_target_preferences(_kind text, _target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org(); old_assignee uuid;
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  IF _kind = 'conversation' THEN
    SELECT c.assigned_to INTO old_assignee FROM public.comm_conversations c
      JOIN public.comm_accounts a ON a.id = c.account_id AND a.owner_id IS NULL
      WHERE c.id = _target AND c.organization_id = o AND a.organization_id = o
      AND a.company_email_archive_of IS NULL
      AND (c.channel <> 'email' OR private.comm_email_scope(c.id, a) = 'company');
    IF NOT FOUND THEN RAISE EXCEPTION 'Company conversation unavailable' USING ERRCODE = '42501'; END IF;
  ELSIF _kind IS DISTINCT FROM 'lead' OR NOT EXISTS (SELECT 1 FROM public.leads WHERE id = _target AND organization_id = o AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Lead unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_build_object('assignees', x.assignees, 'restricted', x.restricted, 'allowed', x.allowed)
    FROM public.comm_target_rules x WHERE x.organization_id = o AND x.target_type = _kind AND x.target_id = _target),
    jsonb_build_object('assignees', array_remove(ARRAY[old_assignee], NULL), 'restricted', false, 'allowed', '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.comm_link_lead(_conversation uuid, _lead uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations;
BEGIN
  SELECT * INTO _c FROM public.comm_conversations WHERE id = _conversation FOR UPDATE;
  IF _c.id IS NULL OR NOT private.can_view_conversation(_conversation) OR NOT (private.comm_admin_here() OR
      (_c.channel = 'whatsapp' AND _c.lead_id IS NULL AND _lead IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.comm_accounts a WHERE a.id = _c.account_id AND a.owner_id = auth.uid()))) THEN
    RAISE EXCEPTION 'You cannot change this conversation' USING ERRCODE = '42501'; END IF;
  IF _c.channel = 'email' AND NOT EXISTS (
    SELECT 1 FROM public.comm_accounts a WHERE a.id = _c.account_id AND a.organization_id = _c.organization_id
      AND private.comm_email_scope(_c.id, a) = 'company'
  ) THEN RAISE EXCEPTION 'Only company email conversations can be linked to a lead' USING ERRCODE = '42501'; END IF;
  IF _c.channel = 'whatsapp' AND _c.lead_id IS NOT NULL AND _lead IS NULL THEN
    RAISE EXCEPTION 'Choose the correct lead to move this business conversation' USING ERRCODE = '42501'; END IF;
  IF _lead IS NOT NULL AND NOT private.can_contribute_lead(_lead) THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_conversations SET lead_id = _lead, lead_match = CASE WHEN _lead IS NULL THEN 'none' ELSE 'manual' END
  WHERE id = _conversation;
  PERFORM private.write_audit(_c.organization_id, CASE WHEN _lead IS NULL THEN 'communication.unlink' ELSE 'communication.link' END,
    'comm_conversation', _conversation, jsonb_build_object('lead_id', _c.lead_id), jsonb_build_object('lead_id', _lead));
END $$;

CREATE OR REPLACE FUNCTION private.comm_ingest_unlocked(_account uuid, _m jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a public.comm_accounts; _conv public.comm_conversations; _contact text; _key text; _matches uuid[]; _mid uuid;
  _dir public.comm_direction := COALESCE(_m->>'direction', 'inbound')::public.comm_direction; _att jsonb; _prev timestamptz;
  _ts timestamptz := NULLIF(_m->>'provider_timestamp', '')::timestamptz; _recipients uuid[]; _u uuid; _refs text[];
BEGIN
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _account;
  IF _a.id IS NULL THEN RAISE EXCEPTION 'Unknown account'; END IF;
  IF _a.channel = 'whatsapp' AND (_a.status = 'disconnected' OR _a.owner_id IS NULL OR NOT EXISTS
    (SELECT 1 FROM public.profiles WHERE id = _a.owner_id AND organization_id = _a.organization_id AND status = 'active'))
  THEN RETURN jsonb_build_object('created', false); END IF;
  IF (_m->>'provider_message_id') IS NOT NULL THEN
    SELECT id, conversation_id INTO _mid, _conv.id FROM public.comm_messages WHERE account_id = _account AND provider_message_id = _m->>'provider_message_id';
    IF _mid IS NOT NULL THEN RETURN jsonb_build_object('message_id', _mid, 'conversation_id', _conv.id, 'created', false); END IF;
  END IF;
  _contact := CASE WHEN _a.channel = 'whatsapp' THEN private.comm_normalize_contact(_a.channel, COALESCE(_m->>'contact_address', ''))
                   ELSE lower(trim(COALESCE(_m->>'contact_address', ''))) END;
  IF _contact = '' THEN RAISE EXCEPTION 'Missing contact'; END IF;
  _refs := ARRAY(SELECT jsonb_array_elements_text(COALESCE(_m->'references', '[]'::jsonb)));
  IF _a.channel = 'email' THEN
    -- If a mail client mixes public and private references, keep its quoted history private.
    IF _a.company_email_forward_only OR _a.company_email_archive_of IS NOT NULL THEN
      SELECT c.* INTO _conv FROM public.comm_conversations c
      JOIN private.comm_private_email_threads h ON h.conversation_id = c.id
      WHERE c.account_id = _account AND (
        c.thread_key = ANY(_refs || ARRAY[_m->>'in_reply_to', _m->>'provider_message_id'])
        OR EXISTS (SELECT 1 FROM public.comm_messages m WHERE m.conversation_id = c.id
            AND m.provider_message_id = ANY(_refs || ARRAY[_m->>'in_reply_to'])))
      ORDER BY c.id LIMIT 1;
    END IF;
    IF _conv.id IS NULL THEN
      SELECT c.* INTO _conv FROM public.comm_messages x JOIN public.comm_conversations c ON c.id = x.conversation_id
        WHERE x.account_id = _account AND x.provider_message_id = ANY(_refs || ARRAY[_m->>'in_reply_to'])
        ORDER BY x.created_at LIMIT 1;
    END IF;
    _key := COALESCE(_refs[1], _m->>'in_reply_to', _m->>'provider_message_id', gen_random_uuid()::text);
  ELSE
    _key := _contact;
  END IF;
  IF _conv.id IS NULL THEN
    SELECT * INTO _conv FROM public.comm_conversations WHERE account_id = _account AND thread_key = _key;
  END IF;
  IF _conv.id IS NULL THEN
    _matches := private.comm_match_leads(_a.organization_id, _a.channel, _contact);
    INSERT INTO public.comm_conversations (organization_id, account_id, channel, contact_address, contact_name, subject, thread_key, lead_id, lead_match)
    VALUES (_a.organization_id, _account, _a.channel, _contact, NULLIF(_m->>'contact_name', ''), NULLIF(_m->>'subject', ''), _key,
      CASE WHEN cardinality(_matches) = 1 THEN _matches[1] END,
      CASE WHEN cardinality(_matches) = 1 THEN 'auto' WHEN cardinality(_matches) > 1 THEN 'multiple' ELSE 'none' END)
    ON CONFLICT (account_id, thread_key) DO UPDATE SET contact_name = COALESCE(public.comm_conversations.contact_name, EXCLUDED.contact_name)
    RETURNING * INTO _conv;
  ELSE
    SELECT * INTO _conv FROM public.comm_conversations WHERE id = _conv.id FOR UPDATE;
    IF _conv.lead_id IS NULL AND _conv.lead_match IN ('none','multiple')
      AND NOT EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = _conv.id) THEN
      _matches := private.comm_match_leads(_a.organization_id, _a.channel, _contact);
      IF cardinality(_matches) = 1 THEN
        UPDATE public.comm_conversations SET lead_id = _matches[1], lead_match = 'auto'
          WHERE id = _conv.id AND lead_id IS NULL RETURNING * INTO _conv;
      END IF;
    END IF;
    IF _conv.contact_name IS NULL AND NULLIF(_m->>'contact_name', '') IS NOT NULL THEN
      UPDATE public.comm_conversations SET contact_name = _m->>'contact_name' WHERE id = _conv.id;
    END IF;
  END IF;
  _prev := _conv.last_inbound_at;
  INSERT INTO public.comm_messages (organization_id, conversation_id, account_id, direction, provider_message_id, from_address,
    to_addresses, cc_addresses, subject, body, kind, status, in_reply_to, email_references, provider_timestamp, status_times)
  VALUES (_a.organization_id, _conv.id, _account, _dir, _m->>'provider_message_id', _m->>'from_address',
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(_m->'to', '[]'::jsonb))),
    ARRAY(SELECT jsonb_array_elements_text(COALESCE(_m->'cc', '[]'::jsonb))),
    NULLIF(_m->>'subject', ''), left(COALESCE(_m->>'body', ''), 100000), COALESCE(_m->>'kind', 'text'),
    CASE WHEN _dir = 'inbound' THEN 'received' ELSE COALESCE(_m->>'status', 'sent') END,
    _m->>'in_reply_to', _refs, _ts,
    CASE WHEN _ts IS NOT NULL AND _dir = 'outbound' THEN jsonb_build_object('sent', _ts) ELSE '{}'::jsonb END)
  ON CONFLICT (account_id, provider_message_id) DO NOTHING
  RETURNING id INTO _mid;
  IF _mid IS NULL THEN
    SELECT id INTO _mid FROM public.comm_messages WHERE account_id = _account AND provider_message_id = _m->>'provider_message_id';
    RETURN jsonb_build_object('message_id', _mid, 'conversation_id', _conv.id, 'created', false);
  END IF;
  FOR _att IN SELECT * FROM jsonb_array_elements(COALESCE(_m->'attachments', '[]'::jsonb)) LOOP
    INSERT INTO public.comm_attachments (organization_id, message_id, file_name, mime_type, size_bytes, provider_media_id, storage_path, status, last_error)
    VALUES (_a.organization_id, _mid, left(COALESCE(NULLIF(_att->>'file_name', ''), 'attachment'), 200),
      COALESCE(NULLIF(_att->>'mime_type', ''), 'application/octet-stream'), NULLIF(_att->>'size_bytes', '')::bigint,
      _att->>'provider_media_id', _att->>'storage_path', COALESCE(_att->>'status', 'pending'), _att->>'last_error');
  END LOOP;
  IF _dir = 'inbound' AND COALESCE((_m->>'notify')::boolean, true)
     AND (_prev IS NULL OR COALESCE(_ts, now()) - _prev > interval '10 minutes') THEN
    SELECT array_agg(DISTINCT p.id) INTO _recipients
    FROM public.profiles p
    LEFT JOIN public.comm_target_rules convo ON convo.organization_id = _a.organization_id
      AND convo.target_type = 'conversation' AND convo.target_id = _conv.id
    LEFT JOIN public.comm_target_rules lead ON lead.organization_id = _a.organization_id
      AND lead.target_type = 'lead' AND lead.target_id = _conv.lead_id
    WHERE p.organization_id = _a.organization_id AND private.comm_view_as(_conv.id, p.id)
      AND (p.id = _a.owner_id OR p.id = ANY(COALESCE(convo.assignees, ARRAY[_conv.assigned_to]))
        OR p.id = ANY(COALESCE(lead.assignees, '{}'))
        OR p.id = (SELECT owner_id FROM public.leads WHERE id = _conv.lead_id)
        OR private.comm_developer(_a.organization_id, p.id));
    FOREACH _u IN ARRAY COALESCE(_recipients, '{}') LOOP
      PERFORM private.notify(_u, _a.organization_id, 'communication_message',
        'New ' || CASE WHEN _a.channel = 'whatsapp' THEN 'WhatsApp message' ELSE 'email' END ,
        NULL,
        '/communications?c=' || _conv.id::text, 'comm_conversation', _conv.id);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('message_id', _mid, 'conversation_id', _conv.id, 'created', true);
END $$;

CREATE OR REPLACE FUNCTION public.comm_ingest(_account uuid, _m jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pid text := _m->>'provider_message_id'; a public.comm_accounts; target uuid := _account;
  refs text[];
BEGIN
  SELECT * INTO a FROM public.comm_accounts WHERE id = _account FOR SHARE;
  IF pid IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(_account::text || ':' || pid, 0));
  END IF;
  IF a.channel = 'email' THEN
    IF a.status <> 'connected' OR a.owner_id IS NOT NULL OR a.employee_managed OR a.company_email_archive_of IS NOT NULL
      OR ((a.company_email_forward_only OR _m ? 'sync_generation')
        AND (_m->>'sync_generation' IS DISTINCT FROM a.email_sync_generation::text OR a.sync_status IS DISTINCT FROM 'syncing')) THEN
      RAISE EXCEPTION 'Mailbox connection changed during sync' USING ERRCODE = '55000';
    END IF;
    IF a.company_email_forward_only THEN
      -- Never copy old messages to a visible thread or expose replies that reference private archives.
      refs := ARRAY(SELECT jsonb_array_elements_text(COALESCE(_m->'references', '[]'::jsonb))) || ARRAY[_m->>'in_reply_to'];
      -- Deduplicate the canonical mailbox and its private archives under the same message lock.
      IF EXISTS (SELECT 1 FROM public.comm_accounts archived
        JOIN public.comm_messages m ON m.account_id = archived.id
        WHERE archived.company_email_archive_of = _account AND m.provider_message_id = pid) THEN
        RETURN jsonb_build_object('created', false);
      END IF;
      IF EXISTS (SELECT 1 FROM public.comm_messages m WHERE m.account_id = _account AND m.provider_message_id = pid) THEN
        RETURN private.comm_ingest_unlocked(_account, _m);
      END IF;
      SELECT archived.id INTO target FROM public.comm_accounts archived
        JOIN public.comm_conversations c ON c.account_id = archived.id
        LEFT JOIN private.comm_private_email_threads h ON h.conversation_id = c.id
        WHERE archived.company_email_archive_of = _account AND h.conversation_id IS NOT NULL
          AND (c.thread_key = ANY(refs || ARRAY[pid]) OR EXISTS (
            SELECT 1 FROM public.comm_messages m WHERE m.conversation_id = c.id AND m.provider_message_id = ANY(refs)))
        ORDER BY archived.id, c.id LIMIT 1;
      target := COALESCE(target, _account);
    END IF;
  END IF;
  RETURN private.comm_ingest_unlocked(target, _m);
END $$;

COMMIT;
