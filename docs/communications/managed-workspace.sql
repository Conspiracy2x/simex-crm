-- Review in Lovable and generate a managed migration from this proposal.
-- Requires the two existing communications migrations.
BEGIN;

ALTER TABLE public.comm_accounts DROP CONSTRAINT comm_accounts_check;
-- Keep account and sender attribution when an employee profile is removed.
ALTER TABLE public.comm_accounts DROP CONSTRAINT comm_accounts_owner_id_fkey;
ALTER TABLE public.comm_accounts ADD CONSTRAINT comm_accounts_owner_id_fkey
  FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.comm_accounts ADD COLUMN former_employee_name text;
ALTER TABLE public.comm_accounts ADD COLUMN employee_managed boolean NOT NULL DEFAULT false;
UPDATE public.comm_accounts a SET former_employee_name = p.full_name, employee_managed = true
  FROM public.profiles p WHERE p.id = a.owner_id;
ALTER TABLE public.comm_messages ADD COLUMN reply_fingerprint text;
ALTER TABLE public.comm_messages ADD COLUMN sender_display_name text;
UPDATE public.comm_messages m SET sender_display_name = p.full_name FROM public.profiles p WHERE p.id = m.sender_id;
CREATE FUNCTION private.comm_preserve_sender() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.sender_id IS NOT NULL THEN SELECT p.full_name INTO NEW.sender_display_name FROM public.profiles p WHERE p.id = NEW.sender_id; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.comm_preserve_sender() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER comm_preserve_sender BEFORE INSERT ON public.comm_messages
  FOR EACH ROW EXECUTE FUNCTION private.comm_preserve_sender();

CREATE TABLE public.comm_lead_contacts (
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  channel public.comm_channel NOT NULL,
  address text NOT NULL,
  PRIMARY KEY (lead_id, channel, address)
);
CREATE INDEX comm_lead_contacts_match_idx ON public.comm_lead_contacts(organization_id, channel, address);
ALTER TABLE public.comm_lead_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comm_lead_contacts FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.comm_normalize_contact(_channel public.comm_channel, _input text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE WHEN _channel = 'email' THEN lower(btrim(_input))
   WHEN d ~ '^01[0-9]{9}$' THEN '88' || d
   WHEN d ~ '^00[0-9]{8,15}$' THEN substr(d, 3) ELSE d END
 FROM (SELECT regexp_replace(_input, '[^0-9]', '', 'g') d) v
$$;
CREATE OR REPLACE FUNCTION private.comm_match_leads(_org uuid, _channel public.comm_channel, _contact text)
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT COALESCE(array_agg(l.id ORDER BY l.id), '{}') FROM public.leads l
 WHERE l.organization_id = _org AND l.deleted_at IS NULL AND (
   private.comm_normalize_contact(_channel, CASE WHEN _channel = 'email' THEN l.email ELSE l.phone_normalized END)
      = private.comm_normalize_contact(_channel, _contact)
   OR EXISTS (SELECT 1 FROM public.comm_lead_contacts c WHERE c.lead_id = l.id AND c.organization_id = _org
       AND c.channel = _channel AND c.address = private.comm_normalize_contact(_channel, _contact))
 )
$$;

CREATE TABLE public.comm_channel_access (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel public.comm_channel NOT NULL,
  access_level text NOT NULL CHECK (access_level IN ('none', 'view', 'full')),
  PRIMARY KEY (organization_id, employee_id, channel)
);
CREATE TABLE public.comm_target_rules (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  target_type text NOT NULL CHECK (target_type IN ('lead', 'conversation')),
  target_id uuid NOT NULL,
  assignees uuid[] NOT NULL DEFAULT '{}',
  restricted boolean NOT NULL DEFAULT false,
  allowed uuid[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (organization_id, target_type, target_id)
);
CREATE INDEX comm_target_rules_employee_idx ON public.comm_target_rules USING gin (assignees);
CREATE FUNCTION private.comm_delete_target_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.comm_target_rules WHERE organization_id = OLD.organization_id
    AND target_type = TG_ARGV[0] AND target_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION private.comm_delete_target_rules() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER comm_clear_deleted_lead_rules AFTER DELETE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.comm_delete_target_rules('lead');
CREATE TRIGGER comm_clear_deleted_conversation_rules AFTER DELETE ON public.comm_conversations
  FOR EACH ROW EXECUTE FUNCTION private.comm_delete_target_rules('conversation');

CREATE TABLE public.comm_reusable_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000)
);
ALTER TABLE public.comm_channel_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_target_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_reusable_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comm_channel_access, public.comm_target_rules, public.comm_reusable_replies FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.comm_level(_org uuid, _user uuid, _channel public.comm_channel)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND p.organization_id = _org AND p.status = 'active') THEN 'none'
    WHEN _channel = 'whatsapp' THEN 'full'
    WHEN EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user AND r.organization_id = _org AND r.role = 'developer') THEN 'full'
    ELSE COALESCE((SELECT a.access_level FROM public.comm_channel_access a
      WHERE a.organization_id = _org AND a.employee_id = _user AND a.channel = _channel), 'none') END
$$;
CREATE FUNCTION private.comm_developer(_org uuid, _user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id = p.id
    AND r.organization_id = p.organization_id WHERE p.id = _user AND p.organization_id = _org
    AND p.status = 'active' AND r.role = 'developer')
$$;
CREATE FUNCTION private.comm_target_allowed(_org uuid, _user uuid, _kind text, _id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.comm_developer(_org, _user) OR NOT EXISTS (
    SELECT 1 FROM public.comm_target_rules x WHERE x.organization_id = _org AND x.target_type = _kind
    AND x.target_id = _id AND x.restricted AND NOT (_user = ANY(x.allowed)))
$$;
CREATE FUNCTION private.comm_contact_allowed(_org uuid, _user uuid, _channel public.comm_channel, _contact text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT NOT EXISTS (SELECT 1 FROM unnest(private.comm_match_leads(_org, _channel, _contact)) lead_id
    WHERE NOT private.comm_target_allowed(_org, _user, 'lead', lead_id))
$$;
CREATE FUNCTION private.comm_lead_visible_as(_org uuid, _lead uuid, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN _user = auth.uid() THEN private.can_view_lead(_lead)
    ELSE EXISTS (SELECT 1 FROM public.leads l WHERE l.id = _lead AND l.organization_id = _org
      AND l.deleted_at IS NULL AND (l.owner_id = _user OR private.comm_developer(_org, _user))) END
$$;
CREATE FUNCTION private.comm_view_as(_conversation uuid, _user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a
      ON a.id = c.account_id AND a.organization_id = c.organization_id AND a.channel = c.channel
    WHERE c.id = _conversation AND private.comm_level(c.organization_id, _user, c.channel) <> 'none'
      AND CASE WHEN c.channel = 'whatsapp' THEN
        (CASE WHEN c.lead_id IS NULL THEN a.owner_id = _user
               ELSE private.comm_lead_visible_as(c.organization_id, c.lead_id, _user) END)
        ELSE (a.owner_id = _user OR (NOT a.employee_managed AND a.owner_id IS NULL
          AND (c.lead_id IS NULL OR private.comm_lead_visible_as(c.organization_id, c.lead_id, _user)))) END
      AND private.comm_target_allowed(c.organization_id, _user, 'conversation', c.id)
      AND private.comm_target_allowed(c.organization_id, _user, 'lead', c.lead_id)
      AND private.comm_contact_allowed(c.organization_id, _user, c.channel, c.contact_address))
$$;
CREATE OR REPLACE FUNCTION private.can_view_conversation(_c uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.comm_view_as(_c, auth.uid())
$$;
CREATE OR REPLACE FUNCTION private.can_reply_conversation(_c uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.can_view_conversation(_c) AND EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    WHERE c.id = _c AND a.status = 'connected' AND (c.lead_id IS NULL OR private.can_contribute_lead(c.lead_id))
      AND CASE WHEN c.channel = 'whatsapp' THEN a.owner_id = auth.uid()
               ELSE NOT a.employee_managed AND a.owner_id IS NULL END
      AND private.comm_level(c.organization_id, auth.uid(), c.channel) = 'full')
$$;
CREATE FUNCTION private.comm_account_visible(_account uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.comm_accounts a WHERE a.id = _account
    AND private.comm_level(a.organization_id, auth.uid(), a.channel) <> 'none'
    AND (a.owner_id = auth.uid() OR (a.channel = 'email' AND a.owner_id IS NULL AND NOT a.employee_managed)))
$$;
CREATE FUNCTION private.comm_admin_here()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.comm_developer(private.current_org(), auth.uid())
$$;
REVOKE ALL ON FUNCTION private.comm_level(uuid,uuid,public.comm_channel), private.comm_developer(uuid,uuid),
  private.comm_target_allowed(uuid,uuid,text,uuid), private.comm_contact_allowed(uuid,uuid,public.comm_channel,text),
  private.comm_lead_visible_as(uuid,uuid,uuid), private.comm_view_as(uuid,uuid), private.comm_account_visible(uuid), private.comm_admin_here() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.comm_account_visible(uuid), private.comm_admin_here() TO authenticated;
DROP POLICY comm_accounts_read ON public.comm_accounts;
CREATE POLICY comm_accounts_read ON public.comm_accounts FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND private.comm_account_visible(id));
DROP POLICY whatsapp_events_admin_read ON public.whatsapp_webhook_events;
-- Raw provider payloads may include unrelated office conversations. Only workers read them.
REVOKE SELECT ON public.whatsapp_webhook_events FROM anon, authenticated;
ALTER POLICY comm_reads_own ON public.comm_reads USING (user_id = auth.uid() AND private.can_view_conversation(conversation_id));
ALTER POLICY "Users read own notifications" ON public.notifications USING (
  user_id = auth.uid() AND organization_id = private.current_org()
  AND (entity_type IS DISTINCT FROM 'comm_conversation' OR private.can_view_conversation(entity_id)));
-- Old pending inbox data is still account-isolated; disconnect personal transports without sharing their histories.
UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL
  WHERE (channel = 'email' AND owner_id IS NOT NULL) OR (channel = 'whatsapp' AND owner_id IS NULL);
CREATE UNIQUE INDEX comm_accounts_company_email_uq ON public.comm_accounts (organization_id)
  WHERE channel = 'email' AND owner_id IS NULL AND status <> 'disconnected';
CREATE UNIQUE INDEX comm_accounts_employee_wa_uq ON public.comm_accounts (organization_id, owner_id)
  WHERE channel = 'whatsapp' AND owner_id IS NOT NULL AND status <> 'disconnected';
DROP INDEX public.comm_accounts_address_uq;
CREATE UNIQUE INDEX comm_accounts_address_scope_uq ON public.comm_accounts (organization_id, channel, lower(address), employee_managed);
CREATE INDEX comm_accounts_phone_lookup_idx ON public.comm_accounts ((settings->>'phone_number_id'))
  WHERE channel = 'whatsapp';

CREATE FUNCTION public.comm_workspace_access() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('email', private.comm_level(private.current_org(), auth.uid(), 'email'),
    'whatsapp', private.comm_level(private.current_org(), auth.uid(), 'whatsapp'))
$$;
CREATE FUNCTION public.comm_employee_access() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('employeeId', p.id, 'name', p.full_name,
    'email', private.comm_level(p.organization_id, p.id, 'email'),
    'whatsapp', private.comm_level(p.organization_id, p.id, 'whatsapp')) ORDER BY p.full_name, p.id)
    FROM public.profiles p WHERE p.organization_id = private.current_org() AND p.status = 'active'
    AND NOT private.comm_developer(p.organization_id, p.id)), '[]');
END $$;
CREATE FUNCTION public.comm_set_employee_access(_employee uuid, _channel public.comm_channel, _level text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org();
BEGIN
  IF _channel <> 'email' OR NOT private.comm_admin_here() OR private.comm_developer(o, _employee) OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = _employee AND organization_id = o AND status = 'active')
  THEN RAISE EXCEPTION 'Developer access required for a member of this organization' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_channel_access (organization_id, employee_id, channel, access_level)
    VALUES (o, _employee, _channel, _level)
    ON CONFLICT (organization_id, employee_id, channel) DO UPDATE SET access_level = EXCLUDED.access_level;
  PERFORM private.write_audit(o, 'communication.access_changed', 'profile', _employee, NULL,
    jsonb_build_object('channel', _channel, 'level', _level));
END $$;

CREATE FUNCTION public.comm_edit_target(_kind text, _target uuid, _assignees uuid[], _restricted boolean, _allowed uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o uuid := private.current_org();
  previous uuid[]; member_id uuid;
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  IF _kind = 'conversation' THEN
    PERFORM 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
      WHERE c.id = _target AND c.organization_id = o AND a.organization_id = o AND a.owner_id IS NULL FOR UPDATE OF c;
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
CREATE FUNCTION public.comm_target_preferences(_kind text, _target uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org(); old_assignee uuid;
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  IF _kind = 'conversation' THEN
    SELECT c.assigned_to INTO old_assignee FROM public.comm_conversations c
      JOIN public.comm_accounts a ON a.id = c.account_id AND a.owner_id IS NULL
      WHERE c.id = _target AND c.organization_id = o AND a.organization_id = o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Company conversation unavailable' USING ERRCODE = '42501'; END IF;
  ELSIF _kind IS DISTINCT FROM 'lead' OR NOT EXISTS (SELECT 1 FROM public.leads WHERE id = _target AND organization_id = o AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Lead unavailable' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_build_object('assignees', x.assignees, 'restricted', x.restricted, 'allowed', x.allowed)
    FROM public.comm_target_rules x WHERE x.organization_id = o AND x.target_type = _kind AND x.target_id = _target),
    jsonb_build_object('assignees', array_remove(ARRAY[old_assignee], NULL), 'restricted', false, 'allowed', '[]'::jsonb));
END $$;
CREATE FUNCTION public.comm_inbox_metadata(_ids uuid[]) RETURNS jsonb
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
    'account', (SELECT jsonb_build_object('name', a.display_name, 'address', a.address,
      'employee', COALESCE(p.full_name, a.former_employee_name), 'status', a.status)
      FROM public.comm_accounts a LEFT JOIN public.profiles p ON p.id = a.owner_id WHERE a.id = c.account_id),
    'canReply', private.can_reply_conversation(c.id))), '{}')
  FROM public.comm_conversations c
  LEFT JOIN public.leads l ON l.id = c.lead_id AND l.organization_id = c.organization_id AND l.deleted_at IS NULL
  LEFT JOIN public.comm_target_rules own ON own.organization_id = c.organization_id AND own.target_type = 'conversation' AND own.target_id = c.id
  LEFT JOIN public.comm_target_rules lead ON lead.organization_id = c.organization_id AND lead.target_type = 'lead' AND lead.target_id = c.lead_id
  CROSS JOIN LATERAL (SELECT array_remove(COALESCE(own.assignees, ARRAY[c.assigned_to]) || COALESCE(lead.assignees, '{}'), NULL) AS ids) people
  WHERE c.id = ANY(_ids[1:500]) AND c.organization_id = private.current_org() AND private.can_view_conversation(c.id)
$$;

CREATE FUNCTION public.comm_switch_account(_actor uuid, _channel public.comm_channel, _display_name text,
  _address text, _settings jsonb, _ciphertext text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid; account_id uuid; existing_owner uuid;
  address_key text := lower(btrim(_address)); employee text; phone text := _settings->>'phone_number_id';
BEGIN
  SELECT organization_id, full_name INTO o, employee FROM public.profiles WHERE id = _actor AND status = 'active';
  IF o IS NULL OR (_channel = 'email' AND NOT private.comm_developer(o, _actor)) THEN
    RAISE EXCEPTION 'Account connection is not permitted' USING ERRCODE = '42501'; END IF;
  IF address_key IS NULL OR address_key = '' OR COALESCE(_ciphertext, '') !~ '^v3:' OR
      (_channel = 'whatsapp' AND (COALESCE(phone, '') !~ '^[0-9]+$' OR COALESCE(_settings->>'waba_id', '') !~ '^[0-9]+$'))
  THEN RAISE EXCEPTION 'Verified provider configuration required' USING ERRCODE = '22023'; END IF;
  IF _channel = 'whatsapp' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('wa-phone:' || phone, 0));
    IF EXISTS (SELECT 1 FROM public.comm_accounts a WHERE a.channel = 'whatsapp' AND a.settings->>'phone_number_id' = phone
      AND (a.organization_id <> o OR (a.owner_id IS DISTINCT FROM _actor AND a.employee_managed)))
    THEN RAISE EXCEPTION 'This office number has another account owner' USING ERRCODE = '42501'; END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(o::text || ':' || _channel::text || ':' || CASE WHEN _channel = 'whatsapp' THEN _actor::text ELSE '' END, 0));
  SELECT id, owner_id INTO account_id, existing_owner FROM public.comm_accounts
    WHERE organization_id = o AND channel = _channel AND lower(address) = address_key
      AND employee_managed = (_channel = 'whatsapp') FOR UPDATE;
  IF _channel = 'email' AND EXISTS (SELECT 1 FROM public.comm_accounts a WHERE a.organization_id = o
    AND a.channel = 'email' AND lower(a.address) = address_key AND a.employee_managed) THEN
    RAISE EXCEPTION 'This address belongs to a private mailbox. Connect a separate company address.' USING ERRCODE = '42501';
  ELSIF _channel = 'whatsapp' AND account_id IS NOT NULL AND existing_owner IS DISTINCT FROM _actor THEN
    RAISE EXCEPTION 'This number belongs to another sender or archived shared history' USING ERRCODE = '42501';
  END IF;
  WITH retired AS (
    UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL
    WHERE organization_id = o AND channel = _channel AND id IS DISTINCT FROM account_id
      AND owner_id IS NOT DISTINCT FROM CASE WHEN _channel = 'whatsapp' THEN _actor ELSE NULL END
      AND status <> 'disconnected' RETURNING id
  ) DELETE FROM public.comm_account_secrets s USING retired r WHERE s.account_id = r.id;
  INSERT INTO public.comm_accounts (organization_id, channel, display_name, address, status, settings, created_by, owner_id, employee_managed, former_employee_name)
  VALUES (o, _channel, left(btrim(_display_name), 120), address_key, 'connected', COALESCE(_settings, '{}'), _actor,
    CASE WHEN _channel = 'whatsapp' THEN _actor END, _channel = 'whatsapp', CASE WHEN _channel = 'whatsapp' THEN employee END)
  ON CONFLICT (organization_id, channel, lower(address), employee_managed) DO UPDATE
    SET display_name = EXCLUDED.display_name, settings = EXCLUDED.settings, status = 'connected', last_error = NULL, sync_status = NULL
    WHERE comm_accounts.owner_id IS NOT DISTINCT FROM EXCLUDED.owner_id
      AND comm_accounts.employee_managed = EXCLUDED.employee_managed
  RETURNING id INTO account_id;
  IF account_id IS NULL THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_account_secrets AS secret VALUES (account_id, _ciphertext, now())
  ON CONFLICT ON CONSTRAINT comm_account_secrets_pkey DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = EXCLUDED.updated_at;
  INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, new_values)
    VALUES (o, _actor, 'communication.account_connected', 'comm_account', account_id, jsonb_build_object('channel', _channel, 'address', address_key));
  RETURN account_id;
END $$;
CREATE OR REPLACE FUNCTION public.comm_disconnect_account(_account uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org(); a public.comm_accounts;
BEGIN
  SELECT * INTO a FROM public.comm_accounts WHERE id = _account AND organization_id = o
    AND CASE WHEN channel = 'whatsapp' THEN owner_id = auth.uid()
      ELSE owner_id IS NULL AND NOT employee_managed AND private.comm_admin_here() END;
  IF NOT FOUND THEN RAISE EXCEPTION 'Company account unavailable' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(o::text || ':' || a.channel::text || ':' || COALESCE(a.owner_id::text, ''), 0));
  UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL WHERE id = _account;
  DELETE FROM public.comm_account_secrets WHERE account_id = _account;
  PERFORM private.write_audit(o, 'communication.account_disconnected', 'comm_account', _account, NULL, jsonb_build_object('channel', a.channel));
END $$;
REVOKE ALL ON FUNCTION public.comm_register_account(public.comm_channel,text,text,jsonb), public.comm_assign(uuid,uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.comm_start_conversation(_account uuid, _contact text, _name text, _lead uuid, _subject text, _thread_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a public.comm_accounts; _key text; _id uuid; _addr text; _matches uuid[];
BEGIN
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _account;
  IF _a.id IS NULL OR _a.organization_id IS DISTINCT FROM private.current_org() OR _a.status <> 'connected'
     OR (CASE WHEN _a.channel = 'whatsapp' THEN _a.owner_id IS DISTINCT FROM auth.uid() ELSE _a.owner_id IS NOT NULL OR _a.employee_managed END) OR private.comm_level(_a.organization_id, auth.uid(), _a.channel) <> 'full'
  THEN RAISE EXCEPTION 'Company account not available' USING ERRCODE = '42501'; END IF;
  IF _a.channel = 'whatsapp' THEN
    _addr := private.comm_normalize_contact(_a.channel, COALESCE(_contact, ''));
    IF length(_addr) < 8 OR length(_addr) > 15 THEN RAISE EXCEPTION 'Enter the number with its country code' USING ERRCODE = '22023'; END IF;
    _key := _addr;
  ELSE
    _addr := lower(trim(COALESCE(_contact, '')));
    IF _addr !~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$' THEN RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023'; END IF;
    _key := COALESCE(NULLIF(trim(_thread_key), ''), gen_random_uuid()::text);
  END IF;
  IF NOT private.comm_contact_allowed(_a.organization_id, auth.uid(), _a.channel, _addr) THEN
    RAISE EXCEPTION 'Client not available' USING ERRCODE = '42501'; END IF;
  IF _lead IS NOT NULL AND NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  _matches := private.comm_match_leads(_a.organization_id, _a.channel, _addr);
  IF _lead IS NULL AND cardinality(_matches) = 1 THEN _lead := _matches[1]; END IF;
  IF _lead IS NOT NULL AND NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Lead is not available for sending' USING ERRCODE = '42501'; END IF;
  IF NOT private.comm_target_allowed(_a.organization_id, auth.uid(), 'lead', _lead) THEN
    RAISE EXCEPTION 'Lead not available' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_conversations (organization_id, account_id, channel, contact_address, contact_name, subject, thread_key, lead_id, lead_match, created_by)
  VALUES (_a.organization_id, _a.id, _a.channel, _addr, NULLIF(trim(COALESCE(_name, '')), ''), NULLIF(trim(COALESCE(_subject, '')), ''), _key,
          _lead, CASE WHEN _lead = ANY(_matches) THEN 'auto' WHEN _lead IS NOT NULL THEN 'manual'
            WHEN cardinality(_matches) > 1 THEN 'multiple' ELSE 'none' END, auth.uid())
  ON CONFLICT (account_id, thread_key) DO UPDATE SET
    lead_id = COALESCE(public.comm_conversations.lead_id, EXCLUDED.lead_id),
    lead_match = CASE WHEN public.comm_conversations.lead_id IS NULL AND EXCLUDED.lead_id IS NOT NULL THEN 'manual' ELSE public.comm_conversations.lead_match END,
    contact_name = COALESCE(public.comm_conversations.contact_name, EXCLUDED.contact_name)
  RETURNING id INTO _id;
  IF NOT private.can_view_conversation(_id) THEN RAISE EXCEPTION 'You cannot message this contact' USING ERRCODE = '42501'; END IF;
  RETURN _id;
END $$;

-- Prepares an outbound message row; the server then sends it and records the provider result
CREATE OR REPLACE FUNCTION public.comm_prepare_outbound(_conversation uuid, _body text, _subject text, _to text[], _cc text[], _bcc text[],
  _kind text, _template_name text, _asset_ids uuid[], _uploads jsonb, _in_reply_to text, _references text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations; _a public.comm_accounts; _id uuid; _asset public.lead_assets; _u jsonb; _n int := 0; fingerprint text;
BEGIN
  SELECT * INTO _c FROM public.comm_conversations WHERE id = _conversation FOR UPDATE;
  IF _c.id IS NULL OR NOT private.can_reply_conversation(_conversation) THEN
    RAISE EXCEPTION 'You cannot reply in this conversation' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _c.account_id;
  IF length(COALESCE(_body, '')) > 60000 THEN RAISE EXCEPTION 'Message is too long' USING ERRCODE = '22023'; END IF;
  IF COALESCE(_kind, 'text') NOT IN ('text','template','email','image','document','audio','video') THEN
    RAISE EXCEPTION 'Unsupported message type' USING ERRCODE = '22023'; END IF;
  IF _a.channel = 'email' AND EXISTS (
    SELECT 1 FROM unnest(COALESCE(_to, '{}') || COALESCE(_cc, '{}') || COALESCE(_bcc, '{}')) address
    WHERE NOT private.comm_contact_allowed(_c.organization_id, auth.uid(), 'email', lower(trim(address)))
  ) THEN RAISE EXCEPTION 'One or more recipients are unavailable' USING ERRCODE = '42501'; END IF;
  fingerprint := md5(jsonb_build_array(COALESCE(_body, ''), _kind, _template_name, NULLIF(trim(COALESCE(_subject, '')), ''),
    COALESCE(_to, ARRAY[_c.contact_address]), COALESCE(_cc, '{}'), COALESCE(_bcc, '{}'),
    COALESCE(_asset_ids, '{}'), COALESCE(_uploads, '[]'))::text);
  IF EXISTS (SELECT 1 FROM public.comm_messages m WHERE m.conversation_id = _c.id AND m.direction = 'outbound'
       AND m.status IN ('pending','accepted','sent','delivered','read') AND m.created_at >= now() - interval '90 seconds'
       AND m.created_at >= COALESCE(_c.last_inbound_at, '-infinity') AND m.reply_fingerprint = fingerprint)
  THEN RAISE EXCEPTION 'An identical reply was already sent or is being sent' USING ERRCODE = '23505'; END IF;
  INSERT INTO public.comm_messages (organization_id, conversation_id, account_id, direction, sender_id, from_address,
    to_addresses, cc_addresses, bcc_addresses, subject, body, kind, template_name, status, in_reply_to, email_references, reply_fingerprint)
  VALUES (_c.organization_id, _c.id, _a.id, 'outbound', auth.uid(), _a.address,
    COALESCE(_to, ARRAY[_c.contact_address]), COALESCE(_cc, '{}'), COALESCE(_bcc, '{}'), NULLIF(trim(COALESCE(_subject, '')), ''),
    COALESCE(_body, ''), COALESCE(_kind, 'text'), _template_name, 'pending', _in_reply_to, COALESCE(_references, '{}'), fingerprint)
  RETURNING id INTO _id;
  FOREACH _asset IN ARRAY ARRAY(SELECT la FROM public.lead_assets la WHERE la.id = ANY(COALESCE(_asset_ids, '{}'))) LOOP
    IF NOT _asset.ready OR _asset.organization_id <> _c.organization_id OR _asset.lead_id IS DISTINCT FROM _c.lead_id
       OR NOT private.can_contribute_lead(_asset.lead_id) THEN
      RAISE EXCEPTION 'You cannot send that file' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.comm_attachments (organization_id, message_id, file_name, mime_type, size_bytes, bucket, storage_path, source_asset_id, status)
    VALUES (_c.organization_id, _id, _asset.name, _asset.mime_type, _asset.size_bytes, 'lead-assets', _asset.storage_path, _asset.id, 'stored');
    _n := _n + 1;
  END LOOP;
  IF COALESCE(array_length(_asset_ids, 1), 0) <> _n THEN RAISE EXCEPTION 'You cannot send that file' USING ERRCODE = '42501'; END IF;
  FOR _u IN SELECT * FROM jsonb_array_elements(COALESCE(_uploads, '[]'::jsonb)) LOOP
    IF (_u->>'path') IS NULL OR split_part(_u->>'path', '/', 1) <> 'outgoing' OR split_part(_u->>'path', '/', 2) <> auth.uid()::text THEN
      RAISE EXCEPTION 'You cannot send that file' USING ERRCODE = '42501'; END IF;
    INSERT INTO public.comm_attachments (organization_id, message_id, file_name, mime_type, size_bytes, bucket, storage_path, status)
    VALUES (_c.organization_id, _id, left(COALESCE(_u->>'name', 'attachment'), 200), COALESCE(_u->>'mime', 'application/octet-stream'),
      NULLIF(_u->>'size', '')::bigint, 'comm-attachments', _u->>'path', 'stored');
  END LOOP;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.comm_link_lead(_conversation uuid, _lead uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations;
BEGIN
  SELECT * INTO _c FROM public.comm_conversations WHERE id = _conversation FOR UPDATE;
  IF _c.id IS NULL OR NOT private.can_view_conversation(_conversation) OR NOT (private.comm_admin_here() OR
      (_c.channel = 'whatsapp' AND _c.lead_id IS NULL AND _lead IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.comm_accounts a WHERE a.id = _c.account_id AND a.owner_id = auth.uid()))) THEN
    RAISE EXCEPTION 'You cannot change this conversation' USING ERRCODE = '42501'; END IF;
  IF _c.channel = 'whatsapp' AND _c.lead_id IS NOT NULL AND _lead IS NULL THEN
    RAISE EXCEPTION 'Choose the correct lead to move this business conversation' USING ERRCODE = '42501'; END IF;
  IF _lead IS NOT NULL AND NOT private.can_contribute_lead(_lead) THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_conversations SET lead_id = _lead, lead_match = CASE WHEN _lead IS NULL THEN 'none' ELSE 'manual' END
  WHERE id = _conversation;
  PERFORM private.write_audit(_c.organization_id, CASE WHEN _lead IS NULL THEN 'communication.unlink' ELSE 'communication.link' END,
    'comm_conversation', _conversation, jsonb_build_object('lead_id', _c.lead_id), jsonb_build_object('lead_id', _lead));
END $$;

CREATE OR REPLACE FUNCTION public.comm_ingest(_account uuid, _m jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
    SELECT c.* INTO _conv FROM public.comm_messages x JOIN public.comm_conversations c ON c.id = x.conversation_id
      WHERE x.account_id = _account AND x.provider_message_id = ANY(_refs || ARRAY[_m->>'in_reply_to'])
      ORDER BY x.created_at LIMIT 1;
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
    IF _conv.lead_id IS NULL AND _conv.lead_match IN ('none','multiple') THEN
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

CREATE FUNCTION public.comm_replies() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'body', r.body) ORDER BY r.title, r.id), '[]')
  FROM public.comm_reusable_replies r WHERE r.organization_id = private.current_org()
    AND (private.comm_level(r.organization_id, auth.uid(), 'email') = 'full'
      OR private.comm_level(r.organization_id, auth.uid(), 'whatsapp') = 'full')
$$;
CREATE FUNCTION public.comm_edit_reply(_id uuid, _title text, _body text, _delete boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org();
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  IF _delete THEN
    DELETE FROM public.comm_reusable_replies WHERE id = _id AND organization_id = o;
  ELSIF _id IS NULL THEN
    INSERT INTO public.comm_reusable_replies (organization_id, title, body) VALUES (o, btrim(_title), btrim(_body));
  ELSE
    UPDATE public.comm_reusable_replies SET title = btrim(_title), body = btrim(_body)
    WHERE id = _id AND organization_id = o;
  END IF;
END $$;
CREATE FUNCTION public.comm_response_performance() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org();
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((WITH responses AS (
    SELECT m.sender_id, m.status,
      CASE WHEN inbound.at IS NOT NULL AND (previous.at IS NULL OR previous.at < inbound.at)
        THEN EXTRACT(EPOCH FROM m.created_at - inbound.at) END AS response_seconds
    FROM public.comm_messages m
    JOIN public.comm_accounts a ON a.id = m.account_id AND a.organization_id = o AND a.owner_id IS NULL
    LEFT JOIN LATERAL (SELECT i.created_at at FROM public.comm_messages i
      WHERE i.conversation_id = m.conversation_id AND i.direction = 'inbound' AND i.created_at <= m.created_at
      ORDER BY i.created_at DESC LIMIT 1) inbound ON true
    LEFT JOIN LATERAL (SELECT x.created_at at FROM public.comm_messages x
      WHERE x.conversation_id = m.conversation_id AND x.direction = 'outbound' AND x.created_at < m.created_at
        AND x.status IN ('accepted','sent','delivered','read') ORDER BY x.created_at DESC LIMIT 1) previous ON true
    WHERE m.organization_id = o AND m.direction = 'outbound' AND m.sender_id IS NOT NULL
      AND m.created_at >= now() - interval '14 days'
  ), summary AS (
    SELECT p.id, p.full_name, count(*) FILTER (WHERE r.status IN ('accepted','sent','delivered','read')) sent,
      count(*) FILTER (WHERE r.status = 'failed') failed,
      round(avg(r.response_seconds) FILTER (WHERE r.status IN ('accepted','sent','delivered','read'))) avg_seconds
    FROM responses r JOIN public.profiles p ON p.id = r.sender_id AND p.organization_id = o
    GROUP BY p.id, p.full_name
  )
  SELECT jsonb_agg(jsonb_build_object('employeeId', id, 'name', full_name, 'sent', sent,
    'failed', failed, 'avgSeconds', avg_seconds) ORDER BY sent DESC, full_name) FROM summary), '[]');
END $$;

REVOKE ALL ON FUNCTION public.comm_workspace_access(), public.comm_employee_access(),
  public.comm_set_employee_access(uuid,public.comm_channel,text), public.comm_target_preferences(text,uuid),
  public.comm_edit_target(text,uuid,uuid[],boolean,uuid[]), public.comm_inbox_metadata(uuid[]),
  public.comm_replies(), public.comm_edit_reply(uuid,text,text,boolean), public.comm_response_performance(),
  public.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_workspace_access(), public.comm_employee_access(),
  public.comm_set_employee_access(uuid,public.comm_channel,text), public.comm_target_preferences(text,uuid),
  public.comm_edit_target(text,uuid,uuid[],boolean,uuid[]), public.comm_inbox_metadata(uuid[]),
  public.comm_replies(), public.comm_edit_reply(uuid,text,text,boolean), public.comm_response_performance() TO authenticated;
GRANT EXECUTE ON FUNCTION public.comm_switch_account(uuid,public.comm_channel,text,text,jsonb,text) TO service_role;

-- Data-free realtime changes invalidate cached access across open browsers.
CREATE TRIGGER comm_access_ring_ins AFTER INSERT ON public.comm_channel_access REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_access_ring_upd AFTER UPDATE ON public.comm_channel_access REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_target_ring_ins AFTER INSERT ON public.comm_target_rules REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_target_ring_upd AFTER UPDATE ON public.comm_target_rules REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();

CREATE FUNCTION private.comm_can_receive_lead_notice(_lead uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.comm_target_allowed(private.current_org(), auth.uid(), 'lead', _lead)
    AND (private.comm_level(private.current_org(), auth.uid(), 'email') <> 'none'
      OR private.comm_level(private.current_org(), auth.uid(), 'whatsapp') <> 'none')
$$;
REVOKE ALL ON FUNCTION private.comm_can_receive_lead_notice(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.comm_can_receive_lead_notice(uuid) TO authenticated;
ALTER POLICY "Users read own notifications" ON public.notifications USING (
  user_id = auth.uid() AND organization_id = private.current_org()
  AND (entity_type IS DISTINCT FROM 'comm_conversation' OR private.can_view_conversation(entity_id))
  AND (entity_type IS DISTINCT FROM 'comm_lead_assignment' OR private.comm_can_receive_lead_notice(entity_id)));
ALTER POLICY comm_drafts_own_read ON public.comm_drafts USING (
  user_id = auth.uid() AND organization_id = private.current_org() AND private.can_view_conversation(conversation_id));

CREATE TABLE public.comm_follow_up_notices (
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  due_at timestamptz NOT NULL,
  PRIMARY KEY (lead_id, employee_id, due_at)
);
ALTER TABLE public.comm_follow_up_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.comm_follow_up_notices FROM PUBLIC, anon, authenticated;
CREATE FUNCTION private.comm_follow_up_reminders() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE notice record;
BEGIN
  FOR notice IN
    WITH eligible AS (
      SELECT DISTINCT l.id, l.organization_id, l.next_follow_up_at, p.id AS employee_id
      FROM public.leads l
      JOIN public.profiles p ON p.organization_id = l.organization_id AND p.status = 'active'
      WHERE l.deleted_at IS NULL AND l.status NOT IN ('won','lost')
        AND l.next_follow_up_at BETWEEN now() AND now() + interval '24 hours'
        AND private.comm_target_allowed(l.organization_id, p.id, 'lead', l.id)
        AND (
          ((private.comm_level(l.organization_id,p.id,'email') <> 'none' OR private.comm_level(l.organization_id,p.id,'whatsapp') <> 'none')
            AND EXISTS (SELECT 1 FROM public.comm_target_rules x WHERE x.organization_id = l.organization_id
              AND x.target_type = 'lead' AND x.target_id = l.id AND p.id = ANY(x.assignees)))
          OR EXISTS (SELECT 1 FROM public.comm_conversations c JOIN public.comm_target_rules x
            ON x.organization_id = c.organization_id AND x.target_type = 'conversation' AND x.target_id = c.id
            WHERE c.lead_id = l.id AND c.organization_id = l.organization_id AND p.id = ANY(x.assignees)
              AND private.comm_view_as(c.id, p.id))
        )
    ), inserted AS (
      INSERT INTO public.comm_follow_up_notices (lead_id, employee_id, due_at)
      SELECT e.id, e.employee_id, e.next_follow_up_at FROM eligible e
        ON CONFLICT DO NOTHING RETURNING lead_id, employee_id, due_at
    )
    SELECT i.lead_id, i.employee_id, e.organization_id FROM inserted i
      JOIN eligible e ON e.id = i.lead_id AND e.employee_id = i.employee_id AND e.next_follow_up_at = i.due_at
  LOOP
    PERFORM private.notify(notice.employee_id, notice.organization_id, 'communication_follow_up',
      'Client follow-up due', NULL, '/communications?queue=follow-ups', 'comm_lead_assignment', notice.lead_id);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.comm_follow_up_reminders() FROM PUBLIC, anon, authenticated;
ALTER FUNCTION private.run_reminders() RENAME TO run_existing_crm_reminders;
CREATE FUNCTION private.run_reminders() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.run_existing_crm_reminders();
  PERFORM private.comm_follow_up_reminders();
END $$;
REVOKE ALL ON FUNCTION private.run_reminders() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.comm_status_updates ADD COLUMN account_id uuid REFERENCES public.comm_accounts(id) ON DELETE CASCADE;
CREATE INDEX comm_status_updates_account_provider_idx ON public.comm_status_updates(account_id, provider_message_id);
WITH known_accounts AS (
  SELECT provider_message_id, min(account_id::text)::uuid account_id FROM public.comm_messages
  WHERE provider_message_id IS NOT NULL GROUP BY provider_message_id HAVING count(DISTINCT account_id) = 1
) UPDATE public.comm_status_updates s SET account_id = k.account_id FROM known_accounts k
  WHERE s.provider_message_id = k.provider_message_id;
CREATE FUNCTION private.comm_apply_account_status(_account uuid, _pid text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _best text; _times jsonb; _err jsonb;
BEGIN
  IF _pid IS NULL THEN RETURN; END IF;
  SELECT COALESCE(jsonb_object_agg(s.status, s.ts), '{}'::jsonb) INTO _times FROM (
    SELECT u.status, to_jsonb(min(COALESCE(u.provider_timestamp, u.created_at))) AS ts
    FROM public.comm_status_updates u WHERE u.account_id = _account AND u.provider_message_id = _pid GROUP BY u.status) s;
  IF _times = '{}'::jsonb THEN RETURN; END IF;
  _best := CASE WHEN _times ? 'read' THEN 'read' WHEN _times ? 'delivered' THEN 'delivered'
                WHEN _times ? 'failed' THEN 'failed' WHEN _times ? 'sent' THEN 'sent' ELSE NULL END;
  SELECT u.errors INTO _err FROM public.comm_status_updates u
    WHERE u.account_id = _account AND u.provider_message_id = _pid AND u.errors IS NOT NULL ORDER BY u.provider_timestamp DESC NULLS LAST LIMIT 1;
  UPDATE public.comm_messages m SET
    status_times = m.status_times || _times,
    status = CASE WHEN _best IS NULL THEN m.status
      WHEN m.direction = 'inbound' THEN m.status ELSE _best END,
    error = COALESCE(_err, m.error)
  WHERE m.account_id = _account AND m.provider_message_id = _pid AND m.direction = 'outbound';
END $$;

CREATE OR REPLACE FUNCTION private.comm_message_reconcile() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.provider_message_id IS NOT NULL AND NEW.direction = 'outbound'
     AND (TG_OP = 'INSERT' OR OLD.provider_message_id IS DISTINCT FROM NEW.provider_message_id) THEN
    PERFORM private.comm_apply_account_status(NEW.account_id, NEW.provider_message_id);
  END IF;
  RETURN NULL;
END $$;
CREATE FUNCTION public.comm_record_account_status(_account uuid, _delivery text, _idx int, _pid text,
  _status text, _ts timestamptz, _errors jsonb, _recipient text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _status NOT IN ('sent','delivered','read','failed') OR NOT EXISTS (
    SELECT 1 FROM public.comm_accounts WHERE id = _account AND channel = 'whatsapp')
  THEN RETURN; END IF;
  INSERT INTO public.comm_status_updates (account_id, delivery_id, item_index, provider_message_id, status, provider_timestamp, errors, recipient)
  VALUES (_account, _delivery, _idx, _pid, _status, _ts, _errors, _recipient) ON CONFLICT (delivery_id, item_index) DO NOTHING;
  PERFORM private.comm_apply_account_status(_account, _pid);
END $$;
REVOKE ALL ON FUNCTION public.comm_record_account_status(uuid,text,int,text,text,timestamptz,jsonb,text),
  private.comm_apply_account_status(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_record_account_status(uuid,text,int,text,text,timestamptz,jsonb,text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.comm_record_status(text,int,text,text,timestamptz,jsonb,text) FROM service_role;


CREATE OR REPLACE FUNCTION public.comm_add_note(_conversation uuid, _body text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid; _id uuid;
BEGIN
  SELECT organization_id INTO _org FROM public.comm_conversations WHERE id = _conversation;
  IF _org IS NULL OR NOT private.can_reply_conversation(_conversation) THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  IF length(btrim(COALESCE(_body, ''))) = 0 OR length(_body) > 4000 THEN
    RAISE EXCEPTION 'Write a note up to 4000 characters' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.comm_notes (organization_id, conversation_id, author_id, body) VALUES (_org, _conversation, auth.uid(), btrim(_body))
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.comm_delete_note(_note uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _n public.comm_notes;
BEGIN
  SELECT * INTO _n FROM public.comm_notes WHERE id = _note FOR UPDATE;
  IF _n.id IS NULL OR _n.organization_id IS DISTINCT FROM private.current_org() OR NOT private.can_reply_conversation(_n.conversation_id)
     OR NOT (_n.author_id = auth.uid() OR private.comm_admin_here()) THEN
    RAISE EXCEPTION 'You cannot delete this note' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.comm_notes WHERE id = _note;
  PERFORM private.write_audit(_n.organization_id, 'communication.note_deleted', 'comm_conversation', _n.conversation_id,
    jsonb_build_object('note_id', _n.id, 'author_id', _n.author_id), NULL);
END $$;


CREATE FUNCTION public.comm_lead_contacts(_lead uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('channel', channel, 'address', address) ORDER BY channel, address), '[]')
  FROM public.comm_lead_contacts WHERE lead_id = _lead AND organization_id = private.current_org() AND private.can_view_lead(_lead)
$$;
CREATE FUNCTION public.comm_save_lead_contacts(_lead uuid, _entries jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org(); item jsonb; kind public.comm_channel; value text;
BEGIN
  IF NOT private.can_edit_lead(_lead) OR NOT EXISTS (SELECT 1 FROM public.leads WHERE id = _lead AND organization_id = o) THEN
    RAISE EXCEPTION 'Lead access required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(_entries) > 20 THEN
    RAISE EXCEPTION 'Enter up to 20 additional contact addresses' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.leads WHERE id = _lead AND organization_id = o FOR UPDATE;
  DELETE FROM public.comm_lead_contacts WHERE lead_id = _lead AND organization_id = o;
  FOR item IN SELECT * FROM jsonb_array_elements(_entries) LOOP
    kind := (item->>'channel')::public.comm_channel;
    value := private.comm_normalize_contact(kind, item->>'address');
    IF kind IS NULL OR value IS NULL OR length(value) > 254 OR
        (kind = 'whatsapp' AND value !~ '^[1-9][0-9]{7,14}$') OR
        (kind = 'email' AND value !~ '^[^@[:space:]<>]+@[^@[:space:]<>]+[.][^@[:space:]<>]+$')
    THEN RAISE EXCEPTION 'Invalid lead contact' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.comm_lead_contacts VALUES (_lead, o, kind, value) ON CONFLICT DO NOTHING;
  END LOOP;
  PERFORM private.write_audit(o, 'communication.lead_contacts_updated', 'lead', _lead, NULL,
    jsonb_build_object('additional_contacts', jsonb_array_length(_entries)));
END $$;
CREATE FUNCTION public.comm_employee_whatsapp_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE o uuid := private.current_org();
BEGIN
  IF NOT private.comm_admin_here() THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE = '42501'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('employeeId', p.id, 'name', p.full_name,
    'status', CASE WHEN p.status <> 'active' THEN 'inactive' ELSE COALESCE(a.status, 'not connected') END) ORDER BY p.full_name)
    FROM public.profiles p LEFT JOIN LATERAL (
      SELECT status FROM public.comm_accounts a WHERE a.organization_id = o AND a.owner_id = p.id AND a.channel = 'whatsapp'
      ORDER BY (a.status <> 'disconnected') DESC, a.updated_at DESC LIMIT 1
    ) a ON true WHERE p.organization_id = o), '[]');
END $$;
REVOKE ALL ON FUNCTION private.comm_normalize_contact(public.comm_channel,text), private.comm_match_leads(uuid,public.comm_channel,text),
  public.comm_lead_contacts(uuid), public.comm_save_lead_contacts(uuid,jsonb), public.comm_employee_whatsapp_status()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_lead_contacts(uuid), public.comm_save_lead_contacts(uuid,jsonb), public.comm_employee_whatsapp_status() TO authenticated;

CREATE TRIGGER comm_account_ring_ins AFTER INSERT ON public.comm_accounts REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_account_ring_upd AFTER UPDATE ON public.comm_accounts REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE FUNCTION private.comm_follow_lead_access() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM realtime.send('{}'::jsonb, 'changed', 'comm:' || NEW.organization_id::text, true);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.comm_follow_lead_access() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER comm_lead_access_ring AFTER UPDATE OF owner_id, team_id, deleted_at ON public.leads
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id OR OLD.team_id IS DISTINCT FROM NEW.team_id
    OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at) EXECUTE FUNCTION private.comm_follow_lead_access();

CREATE OR REPLACE FUNCTION public.comm_log_template_change(_action text, _name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a uuid;
BEGIN
  SELECT id INTO a FROM public.comm_accounts WHERE organization_id = private.current_org() AND owner_id = auth.uid()
    AND channel = 'whatsapp' AND status = 'connected';
  IF a IS NULL OR _action NOT IN ('created','deleted') OR COALESCE(_name, '') !~ '^[a-z0-9_]{1,512}$' THEN
    RAISE EXCEPTION 'Active office account required' USING ERRCODE = '42501'; END IF;
  PERFORM private.write_audit(private.current_org(), 'communication.template_' || _action, 'whatsapp_template', a, NULL,
    jsonb_build_object('name', _name));
END $$;

COMMIT;
