BEGIN;

ALTER TABLE public.comm_accounts
  ADD COLUMN company_email_archive_of uuid REFERENCES public.comm_accounts(id) ON DELETE RESTRICT,
  ADD COLUMN company_email_forward_only boolean NOT NULL DEFAULT false,
  ADD COLUMN email_sync_generation uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD CONSTRAINT comm_company_email_archive_disconnected
    CHECK (company_email_archive_of IS NULL OR (channel = 'email' AND status = 'disconnected'));

CREATE INDEX comm_email_archive_parent_idx ON public.comm_accounts(company_email_archive_of)
  WHERE company_email_archive_of IS NOT NULL;

CREATE TABLE private.comm_private_email_threads (
  conversation_id uuid PRIMARY KEY REFERENCES public.comm_conversations(id) ON DELETE CASCADE,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
ALTER TABLE private.comm_private_email_threads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.comm_private_email_threads FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.comm_review_company_mailbox(_address text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE org uuid := private.current_org(); address_key text := lower(btrim(_address));
BEGIN
  IF NOT private.comm_admin_here() THEN
    RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'accounts', COALESCE(jsonb_agg(jsonb_build_object(
        'id', a.id, 'address', a.address, 'status', a.status,
        'private', a.employee_managed OR a.owner_id IS NOT NULL,
        'formerEmployee', COALESCE(p.full_name, a.former_employee_name)) ORDER BY a.id), '[]'),
      'forwardOnly', COALESCE(bool_or(a.company_email_forward_only), false))
    FROM public.comm_accounts a
    LEFT JOIN public.profiles p ON p.id = a.owner_id AND p.organization_id = org
    WHERE a.organization_id = org AND a.channel = 'email' AND a.company_email_archive_of IS NULL
      AND lower(btrim(a.address)) = address_key
  );
END $$;
REVOKE ALL ON FUNCTION public.comm_review_company_mailbox(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.comm_review_company_mailbox(text) TO authenticated;

CREATE FUNCTION public.comm_connect_company_mailbox(
  _actor uuid, _display_name text, _address text, _settings jsonb, _ciphertext text,
  _confirmed uuid[] DEFAULT NULL, _cursor jsonb DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid; address_key text := lower(btrim(_address)); matched uuid[]; private_ids uuid[];
  canonical public.comm_accounts; account_id uuid; forward_only boolean; reset_cursor boolean;
BEGIN
  SELECT p.organization_id INTO org FROM public.profiles p WHERE p.id = _actor AND p.status = 'active';
  IF org IS NULL OR NOT private.comm_developer(org, _actor) THEN
    RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501';
  END IF;
  IF address_key IS NULL OR address_key = '' OR COALESCE(_ciphertext, '') !~ '^v3:' THEN
    RAISE EXCEPTION 'Verified provider configuration required' USING ERRCODE = '22023';
  END IF;

  -- Serialize company connection, conversion and disconnection for the organization.
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text || ':email:', 0));
  PERFORM 1 FROM public.comm_accounts a
    WHERE a.organization_id = org AND a.channel = 'email' AND a.company_email_archive_of IS NULL
      AND (lower(btrim(a.address)) = address_key
           OR (a.status <> 'disconnected' AND a.owner_id IS NULL AND NOT a.employee_managed))
    ORDER BY a.id FOR UPDATE;
  SELECT COALESCE(array_agg(a.id ORDER BY a.id), '{}'),
    COALESCE(array_agg(a.id ORDER BY a.id) FILTER (WHERE a.employee_managed OR a.owner_id IS NOT NULL), '{}')
    INTO matched, private_ids
    FROM public.comm_accounts a
    WHERE a.organization_id = org AND a.channel = 'email' AND a.company_email_archive_of IS NULL
      AND lower(btrim(a.address)) = address_key;
  IF (cardinality(private_ids) > 0 AND _confirmed IS DISTINCT FROM matched)
    OR (cardinality(private_ids) = 0 AND _confirmed IS NOT NULL) THEN
    RAISE EXCEPTION 'Mailbox registrations changed or require confirmation. Review the mailbox again.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO canonical FROM public.comm_accounts a WHERE a.id = ANY(matched)
    ORDER BY (a.owner_id IS NULL AND NOT a.employee_managed) DESC,
      a.employee_managed ASC, (lower(a.address) = address_key) DESC, a.created_at, a.id LIMIT 1;
  account_id := canonical.id;
  forward_only := COALESCE(canonical.company_email_forward_only, false) OR cardinality(private_ids) > 0;
  reset_cursor := cardinality(private_ids) > 0 OR (forward_only AND (
    canonical.settings->>'imap_host' IS DISTINCT FROM _settings->>'imap_host'
    OR canonical.settings->>'imap_port' IS DISTINCT FROM _settings->>'imap_port'
    OR canonical.settings->>'username' IS DISTINCT FROM _settings->>'username'));
  IF reset_cursor AND (jsonb_typeof(_cursor) IS DISTINCT FROM 'object'
    OR COALESCE(_cursor->'INBOX'->>'v', '') !~ '^[1-9][0-9]*$'
    OR COALESCE(_cursor->'INBOX'->>'last', '') !~ '^[0-9]+$') THEN
    RAISE EXCEPTION 'A verified inbox cutoff is required to protect private history' USING ERRCODE = '22023';
  END IF;

  -- Record thread privacy before reclassifying the account. A missing owner leaves the thread sealed.
  INSERT INTO private.comm_private_email_threads (conversation_id, owner_id)
    SELECT c.id, a.owner_id FROM public.comm_conversations c
    JOIN public.comm_accounts a ON a.id = c.account_id AND a.organization_id = c.organization_id
    WHERE a.id = ANY(private_ids) AND c.channel = 'email'
    ON CONFLICT (conversation_id) DO NOTHING;

  -- If company and legacy rows both exist, keep their records and history in place.
  UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL,
    company_email_archive_of = account_id, email_sync_generation = gen_random_uuid()
    WHERE id = ANY(matched) AND id <> account_id;

  WITH retired AS (
    UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL,
      email_sync_generation = gen_random_uuid()
      WHERE organization_id = org AND channel = 'email' AND owner_id IS NULL AND NOT employee_managed
        AND status <> 'disconnected' AND id IS DISTINCT FROM account_id RETURNING id
  ) DELETE FROM public.comm_account_secrets s USING retired r WHERE s.account_id = r.id;

  IF account_id IS NULL THEN
    INSERT INTO public.comm_accounts (organization_id, channel, display_name, address, status, settings, created_by)
      VALUES (org, 'email', left(btrim(_display_name), 120), address_key, 'connected', COALESCE(_settings, '{}'), _actor)
      RETURNING id INTO account_id;
  ELSE
    UPDATE public.comm_accounts SET display_name = left(btrim(_display_name), 120),
      owner_id = NULL, employee_managed = false, company_email_forward_only = forward_only,
      status = 'connected', settings = COALESCE(_settings, '{}'), last_error = NULL, sync_status = NULL,
      sync_cursor = CASE WHEN reset_cursor THEN _cursor ELSE sync_cursor END,
      email_sync_generation = gen_random_uuid()
      WHERE id = account_id;
  END IF;
  INSERT INTO public.comm_account_secrets (account_id, ciphertext, updated_at) VALUES (account_id, _ciphertext, now())
    ON CONFLICT ON CONSTRAINT comm_account_secrets_pkey DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = EXCLUDED.updated_at;
  INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, new_values)
    VALUES (org, _actor, CASE WHEN cardinality(private_ids) > 0 THEN 'communication.mailbox_converted'
      ELSE 'communication.account_connected' END, 'comm_account', account_id,
      jsonb_build_object('channel', 'email', 'address', address_key, 'private_source_ids', private_ids));
  RETURN account_id;
END $$;
REVOKE ALL ON FUNCTION public.comm_connect_company_mailbox(uuid,text,text,jsonb,text,uuid[],jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.comm_connect_company_mailbox(uuid,text,text,jsonb,text,uuid[],jsonb) TO service_role;

-- Keep legacy server callers on the same email connection guard and leave WhatsApp on its existing path.
ALTER FUNCTION public.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.comm_switch_account(_actor uuid, _channel public.comm_channel, _display_name text,
  _address text, _settings jsonb, _ciphertext text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _channel = 'email' THEN
    RETURN public.comm_connect_company_mailbox(_actor, _display_name, _address, _settings, _ciphertext);
  END IF;
  RETURN private.comm_switch_account(_actor, _channel, _display_name, _address, _settings, _ciphertext);
END $$;
REVOKE ALL ON FUNCTION public.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) TO service_role;


CREATE OR REPLACE FUNCTION private.comm_view_as(_conversation uuid, _user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a
      ON a.id = c.account_id AND a.organization_id = c.organization_id AND a.channel = c.channel
    LEFT JOIN private.comm_private_email_threads h ON h.conversation_id = c.id
    WHERE c.id = _conversation AND private.comm_level(c.organization_id, _user, c.channel) <> 'none'
      AND CASE WHEN c.channel = 'whatsapp' THEN
        (CASE WHEN c.lead_id IS NULL THEN a.owner_id = _user
               ELSE private.comm_lead_visible_as(c.organization_id, c.lead_id, _user) END)
        WHEN h.conversation_id IS NOT NULL THEN h.owner_id = _user
        ELSE (a.owner_id = _user OR (NOT a.employee_managed AND a.owner_id IS NULL
          AND (c.lead_id IS NULL OR private.comm_lead_visible_as(c.organization_id, c.lead_id, _user)))) END
      AND private.comm_target_allowed(c.organization_id, _user, 'conversation', c.id)
      AND private.comm_target_allowed(c.organization_id, _user, 'lead', c.lead_id)
      AND private.comm_contact_allowed(c.organization_id, _user, c.channel, c.contact_address))
$$;

CREATE OR REPLACE FUNCTION private.can_reply_conversation(_c uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.can_view_conversation(_c) AND EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    WHERE c.id = _c
      AND NOT EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = c.id)
      AND a.status = 'connected' AND (c.lead_id IS NULL OR private.can_contribute_lead(c.lead_id))
      AND CASE WHEN c.channel = 'whatsapp' THEN a.owner_id = auth.uid()
               ELSE NOT a.employee_managed AND a.owner_id IS NULL END
      AND private.comm_level(c.organization_id, auth.uid(), c.channel) = 'full')
$$;

CREATE OR REPLACE FUNCTION private.comm_history_candidates(_id uuid DEFAULT NULL)
RETURNS TABLE(conversation_id uuid, lead_id uuid, channel public.comm_channel, last_message_at timestamptz, contact_suffix text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.id, CASE WHEN cardinality(m.ids) = 1 AND private.can_contribute_lead(m.ids[1]) THEN m.ids[1] END,
    c.channel, c.last_message_at, CASE WHEN c.channel = 'whatsapp' THEN right(c.contact_address, 4) END
  FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    AND a.organization_id = c.organization_id AND a.channel = c.channel
  CROSS JOIN LATERAL (SELECT private.comm_match_leads(c.organization_id, c.channel, c.contact_address) AS ids) m
  WHERE private.comm_admin_here() AND c.organization_id = private.current_org()
    AND c.lead_id IS NULL AND a.owner_id IS NULL AND NOT a.employee_managed
    AND a.company_email_archive_of IS NULL
    AND NOT EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = c.id)
    AND (_id IS NULL OR c.id = _id)
    AND (a.channel = 'email' OR a.status = 'disconnected')
    AND (a.channel = 'whatsapp' OR (cardinality(m.ids) = 1 AND private.can_contribute_lead(m.ids[1])))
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
      AND NOT EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = c.id) FOR UPDATE OF c;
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
      AND NOT EXISTS (SELECT 1 FROM private.comm_private_email_threads h WHERE h.conversation_id = c.id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Company conversation unavailable' USING ERRCODE = '42501'; END IF;
  ELSIF _kind IS DISTINCT FROM 'lead' OR NOT EXISTS (SELECT 1 FROM public.leads WHERE id = _target AND organization_id = o AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Lead unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_build_object('assignees', x.assignees, 'restricted', x.restricted, 'allowed', x.allowed)
    FROM public.comm_target_rules x WHERE x.organization_id = o AND x.target_type = _kind AND x.target_id = _target),
    jsonb_build_object('assignees', array_remove(ARRAY[old_assignee], NULL), 'restricted', false, 'allowed', '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.comm_ingest(_account uuid, _m jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  pid text := _m->>'provider_message_id'; a public.comm_accounts; target uuid := _account;
  refs text[];
BEGIN
  SELECT * INTO a FROM public.comm_accounts WHERE id = _account FOR SHARE;
  IF a.channel = 'email' THEN
    IF a.status <> 'connected' OR a.owner_id IS NOT NULL OR a.employee_managed OR a.company_email_archive_of IS NOT NULL
      OR ((a.company_email_forward_only OR _m ? 'sync_generation')
        AND (_m->>'sync_generation' IS DISTINCT FROM a.email_sync_generation::text OR a.sync_status IS DISTINCT FROM 'syncing')) THEN
      RAISE EXCEPTION 'Mailbox connection changed during sync' USING ERRCODE = '55000';
    END IF;
    IF a.company_email_forward_only THEN
      -- Never copy old messages to a visible thread or expose replies that reference private archives.
      refs := ARRAY(SELECT jsonb_array_elements_text(COALESCE(_m->'references', '[]'::jsonb))) || ARRAY[_m->>'in_reply_to'];
      IF EXISTS (SELECT 1 FROM public.comm_accounts archived
        JOIN public.comm_messages m ON m.account_id = archived.id
        WHERE archived.company_email_archive_of = _account AND m.provider_message_id = pid) THEN
        RETURN jsonb_build_object('created', false);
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
  IF pid IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(target::text || ':' || pid, 0));
  END IF;
  RETURN private.comm_ingest_unlocked(target, _m);
END $$;

COMMIT;
