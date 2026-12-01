
CREATE TYPE public.comm_channel AS ENUM ('whatsapp','email');
CREATE TYPE public.comm_direction AS ENUM ('inbound','outbound');

CREATE TABLE public.comm_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  channel public.comm_channel NOT NULL,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  address text NOT NULL,
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','error','disconnected')),
  sync_status text,
  last_synced_at timestamptz,
  last_error text,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_cursor jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((channel = 'email') = (owner_id IS NOT NULL))
);
CREATE UNIQUE INDEX comm_accounts_address_uq ON public.comm_accounts(organization_id, channel, lower(address));
CREATE INDEX comm_accounts_owner_idx ON public.comm_accounts(owner_id);
CREATE TRIGGER comm_accounts_updated_at BEFORE UPDATE ON public.comm_accounts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TABLE public.comm_account_secrets (
  account_id uuid PRIMARY KEY REFERENCES public.comm_accounts(id) ON DELETE CASCADE,
  ciphertext text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.comm_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  account_id uuid NOT NULL REFERENCES public.comm_accounts(id) ON DELETE CASCADE,
  channel public.comm_channel NOT NULL,
  contact_address text NOT NULL,
  contact_name text,
  subject text,
  thread_key text NOT NULL,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  lead_match text NOT NULL DEFAULT 'none' CHECK (lead_match IN ('auto','manual','none','multiple')),
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_message_at timestamptz,
  last_message_preview text,
  last_direction public.comm_direction,
  last_inbound_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, thread_key)
);
CREATE INDEX comm_conversations_org_idx ON public.comm_conversations(organization_id, last_message_at DESC NULLS LAST);
CREATE INDEX comm_conversations_lead_idx ON public.comm_conversations(lead_id);
CREATE INDEX comm_conversations_assigned_idx ON public.comm_conversations(assigned_to);
CREATE INDEX comm_conversations_contact_idx ON public.comm_conversations(account_id, contact_address);
CREATE TRIGGER comm_conversations_updated_at BEFORE UPDATE ON public.comm_conversations FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE TABLE public.comm_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  conversation_id uuid NOT NULL REFERENCES public.comm_conversations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.comm_accounts(id) ON DELETE CASCADE,
  direction public.comm_direction NOT NULL,
  provider_message_id text,
  sender_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  from_address text,
  to_addresses text[] NOT NULL DEFAULT '{}',
  cc_addresses text[] NOT NULL DEFAULT '{}',
  bcc_addresses text[] NOT NULL DEFAULT '{}',
  subject text,
  body text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'text',
  template_name text,
  status text NOT NULL CHECK (status IN ('pending','accepted','sent','delivered','read','failed','received')),
  status_times jsonb NOT NULL DEFAULT '{}'::jsonb,
  error jsonb,
  in_reply_to text,
  email_references text[] NOT NULL DEFAULT '{}',
  provider_timestamp timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, provider_message_id)
);
CREATE INDEX comm_messages_conversation_idx ON public.comm_messages(conversation_id, created_at);
CREATE INDEX comm_messages_provider_idx ON public.comm_messages(provider_message_id);
CREATE INDEX comm_messages_org_idx ON public.comm_messages(organization_id, created_at DESC);
CREATE INDEX comm_messages_sender_idx ON public.comm_messages(sender_id);

CREATE TABLE public.comm_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  message_id uuid NOT NULL REFERENCES public.comm_messages(id) ON DELETE CASCADE,
  file_name text NOT NULL DEFAULT 'attachment',
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes bigint,
  provider_media_id text,
  bucket text NOT NULL DEFAULT 'comm-attachments' CHECK (bucket IN ('comm-attachments','lead-assets')),
  storage_path text,
  source_asset_id uuid REFERENCES public.lead_assets(id) ON DELETE SET NULL,
  saved_asset_id uuid REFERENCES public.lead_assets(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','stored','failed','skipped')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comm_attachments_message_idx ON public.comm_attachments(message_id);
CREATE INDEX comm_attachments_pending_idx ON public.comm_attachments(next_attempt_at) WHERE status = 'pending';
CREATE INDEX comm_attachments_path_idx ON public.comm_attachments(storage_path);
CREATE INDEX comm_attachments_source_idx ON public.comm_attachments(source_asset_id);
CREATE INDEX comm_attachments_saved_idx ON public.comm_attachments(saved_asset_id);

CREATE TABLE public.comm_status_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id text NOT NULL,
  item_index integer NOT NULL,
  provider_message_id text NOT NULL,
  status text NOT NULL,
  provider_timestamp timestamptz,
  errors jsonb,
  recipient text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (delivery_id, item_index)
);
CREATE INDEX comm_status_updates_provider_idx ON public.comm_status_updates(provider_message_id);

CREATE TABLE public.whatsapp_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id text NOT NULL UNIQUE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  organization_id uuid REFERENCES public.organizations(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processing_error text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX whatsapp_webhook_events_pending_idx ON public.whatsapp_webhook_events(next_attempt_at) WHERE processed_at IS NULL;
CREATE INDEX whatsapp_webhook_events_org_idx ON public.whatsapp_webhook_events(organization_id, received_at DESC);

CREATE TABLE public.comm_reads (
  conversation_id uuid NOT NULL REFERENCES public.comm_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX comm_reads_user_idx ON public.comm_reads(user_id);

-- Grants
GRANT SELECT ON public.comm_accounts, public.comm_conversations, public.comm_messages, public.comm_attachments,
  public.whatsapp_webhook_events, public.comm_reads TO authenticated;
GRANT ALL ON public.comm_accounts, public.comm_account_secrets, public.comm_conversations, public.comm_messages,
  public.comm_attachments, public.comm_status_updates, public.whatsapp_webhook_events, public.comm_reads TO service_role;

ALTER TABLE public.comm_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_account_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_status_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_reads ENABLE ROW LEVEL SECURITY;

-- Permission helpers
CREATE FUNCTION private.can_view_conversation(_c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    WHERE c.id = _c AND c.organization_id = private.current_org() AND (
      a.owner_id = auth.uid()
      OR (a.owner_id IS NULL AND private.is_org_admin())
      OR (a.owner_id IS NULL AND c.assigned_to = auth.uid())
      OR (a.owner_id IS NULL AND c.assigned_to IS NOT NULL AND private.manages_user(c.assigned_to))
      OR (c.lead_id IS NOT NULL AND private.can_view_lead(c.lead_id))
    )
  )
$$;

CREATE FUNCTION private.can_reply_conversation(_c uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.comm_conversations c JOIN public.comm_accounts a ON a.id = c.account_id
    WHERE c.id = _c AND c.organization_id = private.current_org() AND a.status <> 'disconnected' AND (
      (a.owner_id IS NOT NULL AND a.owner_id = auth.uid())
      OR (a.owner_id IS NULL AND (
        private.is_org_admin()
        OR c.assigned_to = auth.uid()
        OR (c.assigned_to IS NOT NULL AND private.manages_user(c.assigned_to))
        OR (c.lead_id IS NOT NULL AND private.can_contribute_lead(c.lead_id))
      ))
    )
  )
$$;
GRANT EXECUTE ON FUNCTION private.can_view_conversation(uuid), private.can_reply_conversation(uuid) TO authenticated;

-- Policies
CREATE POLICY comm_accounts_read ON public.comm_accounts FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND (owner_id IS NULL OR owner_id = auth.uid() OR private.is_org_admin()));
CREATE POLICY comm_conversations_read ON public.comm_conversations FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND private.can_view_conversation(id));
CREATE POLICY comm_messages_read ON public.comm_messages FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND private.can_view_conversation(conversation_id));
CREATE POLICY comm_attachments_read ON public.comm_attachments FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND EXISTS (
    SELECT 1 FROM public.comm_messages m WHERE m.id = message_id AND private.can_view_conversation(m.conversation_id)));
CREATE POLICY whatsapp_events_admin_read ON public.whatsapp_webhook_events FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND private.is_org_admin());
CREATE POLICY comm_reads_own ON public.comm_reads FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Lead matching
CREATE FUNCTION private.comm_match_leads(_org uuid, _channel public.comm_channel, _contact text) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(array_agg(l.id ORDER BY l.created_at), '{}') FROM public.leads l
  WHERE l.organization_id = _org AND l.deleted_at IS NULL AND (
    (_channel = 'whatsapp' AND length(_contact) >= 10 AND length(COALESCE(l.phone_normalized,'')) >= 10
      AND right(l.phone_normalized, 10) = right(_contact, 10))
    OR (_channel = 'email' AND l.email IS NOT NULL AND lower(trim(l.email)) = lower(_contact))
  )
$$;

-- Keep conversation summary current
CREATE FUNCTION private.comm_message_after_insert() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _at timestamptz := COALESCE(NEW.provider_timestamp, NEW.created_at);
BEGIN
  UPDATE public.comm_conversations c SET
    last_message_at = GREATEST(COALESCE(c.last_message_at, _at), _at),
    last_message_preview = CASE WHEN c.last_message_at IS NULL OR _at >= c.last_message_at
      THEN left(COALESCE(NULLIF(NEW.body, ''), '[' || NEW.kind || ']'), 160) ELSE c.last_message_preview END,
    last_direction = CASE WHEN c.last_message_at IS NULL OR _at >= c.last_message_at THEN NEW.direction ELSE c.last_direction END,
    last_inbound_at = CASE WHEN NEW.direction = 'inbound' THEN GREATEST(COALESCE(c.last_inbound_at, _at), _at) ELSE c.last_inbound_at END,
    subject = COALESCE(c.subject, NEW.subject)
  WHERE c.id = NEW.conversation_id;
  RETURN NEW;
END $$;
CREATE TRIGGER comm_messages_summary AFTER INSERT ON public.comm_messages FOR EACH ROW EXECUTE FUNCTION private.comm_message_after_insert();

-- Status reconciliation: recompute from every stored callback, safe in any arrival order
CREATE FUNCTION private.comm_apply_status(_pid text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _best text; _times jsonb; _err jsonb;
BEGIN
  IF _pid IS NULL THEN RETURN; END IF;
  SELECT COALESCE(jsonb_object_agg(s.status, s.ts), '{}'::jsonb) INTO _times FROM (
    SELECT u.status, to_jsonb(min(COALESCE(u.provider_timestamp, u.created_at))) AS ts
    FROM public.comm_status_updates u WHERE u.provider_message_id = _pid GROUP BY u.status) s;
  IF _times = '{}'::jsonb THEN RETURN; END IF;
  _best := CASE WHEN _times ? 'read' THEN 'read' WHEN _times ? 'delivered' THEN 'delivered'
                WHEN _times ? 'failed' THEN 'failed' WHEN _times ? 'sent' THEN 'sent' ELSE NULL END;
  SELECT u.errors INTO _err FROM public.comm_status_updates u
    WHERE u.provider_message_id = _pid AND u.errors IS NOT NULL ORDER BY u.provider_timestamp DESC NULLS LAST LIMIT 1;
  UPDATE public.comm_messages m SET
    status_times = m.status_times || _times,
    status = CASE WHEN _best IS NULL THEN m.status
      WHEN m.direction = 'inbound' THEN m.status ELSE _best END,
    error = COALESCE(_err, m.error)
  WHERE m.provider_message_id = _pid AND m.direction = 'outbound';
END $$;

CREATE FUNCTION private.comm_message_reconcile() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.provider_message_id IS NOT NULL AND NEW.direction = 'outbound'
     AND (TG_OP = 'INSERT' OR OLD.provider_message_id IS DISTINCT FROM NEW.provider_message_id) THEN
    PERFORM private.comm_apply_status(NEW.provider_message_id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER comm_messages_reconcile AFTER INSERT OR UPDATE OF provider_message_id ON public.comm_messages
  FOR EACH ROW EXECUTE FUNCTION private.comm_message_reconcile();

-- Live update doorbell (data-free, per organization)
CREATE FUNCTION public.comm_ring_doorbell() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid;
BEGIN
  FOR _org IN SELECT DISTINCT organization_id FROM new_rows LOOP
    PERFORM realtime.send('{}'::jsonb, 'changed', 'comm:' || _org::text, true);
  END LOOP;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.comm_ring_doorbell() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER comm_messages_ring_ins AFTER INSERT ON public.comm_messages REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_messages_ring_upd AFTER UPDATE ON public.comm_messages REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_conversations_ring_upd AFTER UPDATE ON public.comm_conversations REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_attachments_ring_upd AFTER UPDATE ON public.comm_attachments REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();

CREATE POLICY comm_doorbell_read ON realtime.messages FOR SELECT TO authenticated
  USING (realtime.topic() = 'comm:' || private.current_org()::text);

-- ============ Workflows for signed-in users ============
CREATE FUNCTION public.comm_mark_read(_conversation uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.can_view_conversation(_conversation) THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_reads (conversation_id, user_id, last_read_at) VALUES (_conversation, auth.uid(), now())
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = now();
END $$;

CREATE FUNCTION public.comm_link_lead(_conversation uuid, _lead uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations;
BEGIN
  SELECT * INTO _c FROM public.comm_conversations WHERE id = _conversation FOR UPDATE;
  IF _c.id IS NULL OR NOT private.can_view_conversation(_conversation) OR NOT private.can_reply_conversation(_conversation) THEN
    RAISE EXCEPTION 'You cannot change this conversation' USING ERRCODE = '42501'; END IF;
  IF _lead IS NOT NULL AND NOT private.can_view_lead(_lead) THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_conversations SET lead_id = _lead, lead_match = CASE WHEN _lead IS NULL THEN 'none' ELSE 'manual' END
  WHERE id = _conversation;
  PERFORM private.write_audit(_c.organization_id, CASE WHEN _lead IS NULL THEN 'communication.unlink' ELSE 'communication.link' END,
    'comm_conversation', _conversation, jsonb_build_object('lead_id', _c.lead_id), jsonb_build_object('lead_id', _lead));
END $$;

CREATE FUNCTION public.comm_assign(_conversation uuid, _user uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations; _owner uuid;
BEGIN
  SELECT c.* INTO _c FROM public.comm_conversations c WHERE c.id = _conversation FOR UPDATE;
  SELECT a.owner_id INTO _owner FROM public.comm_accounts a WHERE a.id = _c.account_id;
  IF _c.id IS NULL OR NOT private.can_view_conversation(_conversation) THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  IF _owner IS NOT NULL THEN RAISE EXCEPTION 'Email threads stay with their mailbox owner' USING ERRCODE = '42501'; END IF;
  IF NOT (private.is_org_admin() OR (private.my_role() = 'manager' AND (_user IS NULL OR _user = auth.uid() OR private.manages_user(_user))
          AND (_c.assigned_to IS NULL OR _c.assigned_to = auth.uid() OR private.manages_user(_c.assigned_to)))) THEN
    RAISE EXCEPTION 'You cannot assign this conversation' USING ERRCODE = '42501'; END IF;
  IF _user IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND p.organization_id = _c.organization_id AND p.status = 'active') THEN
    RAISE EXCEPTION 'Choose an active member' USING ERRCODE = '22023'; END IF;
  UPDATE public.comm_conversations SET assigned_to = _user WHERE id = _conversation;
  PERFORM private.write_audit(_c.organization_id, 'communication.assign', 'comm_conversation', _conversation,
    jsonb_build_object('assigned_to', _c.assigned_to), jsonb_build_object('assigned_to', _user));
  PERFORM private.notify(_user, _c.organization_id, 'communication_assigned', 'Conversation assigned to you',
    COALESCE(_c.contact_name, _c.contact_address), '/communications?c=' || _conversation::text, 'comm_conversation', _conversation);
END $$;

CREATE FUNCTION public.comm_start_conversation(_account uuid, _contact text, _name text, _lead uuid, _subject text, _thread_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a public.comm_accounts; _key text; _id uuid; _addr text;
BEGIN
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _account;
  IF _a.id IS NULL OR _a.organization_id IS DISTINCT FROM private.current_org() OR _a.status = 'disconnected' THEN
    RAISE EXCEPTION 'Account not available' USING ERRCODE = '42501'; END IF;
  IF _lead IS NOT NULL AND NOT private.can_view_lead(_lead) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  IF _a.channel = 'whatsapp' THEN
    _addr := regexp_replace(COALESCE(_contact, ''), '[^0-9]', '', 'g');
    IF length(_addr) < 8 OR length(_addr) > 15 THEN RAISE EXCEPTION 'Enter the number with its country code' USING ERRCODE = '22023'; END IF;
    IF NOT (private.is_org_admin() OR (_lead IS NOT NULL AND private.can_contribute_lead(_lead))) THEN
      RAISE EXCEPTION 'You cannot message this contact' USING ERRCODE = '42501'; END IF;
    _key := _addr;
  ELSE
    IF _a.owner_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Use your own mailbox' USING ERRCODE = '42501'; END IF;
    _addr := lower(trim(COALESCE(_contact, '')));
    IF _addr !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'Enter a valid email address' USING ERRCODE = '22023'; END IF;
    _key := COALESCE(NULLIF(trim(_thread_key), ''), gen_random_uuid()::text);
  END IF;
  INSERT INTO public.comm_conversations (organization_id, account_id, channel, contact_address, contact_name, subject, thread_key, lead_id, lead_match, created_by)
  VALUES (_a.organization_id, _a.id, _a.channel, _addr, NULLIF(trim(COALESCE(_name, '')), ''), NULLIF(trim(COALESCE(_subject, '')), ''), _key,
          _lead, CASE WHEN _lead IS NULL THEN 'none' ELSE 'manual' END, auth.uid())
  ON CONFLICT (account_id, thread_key) DO UPDATE SET
    lead_id = COALESCE(public.comm_conversations.lead_id, EXCLUDED.lead_id),
    lead_match = CASE WHEN public.comm_conversations.lead_id IS NULL AND EXCLUDED.lead_id IS NOT NULL THEN 'manual' ELSE public.comm_conversations.lead_match END,
    contact_name = COALESCE(public.comm_conversations.contact_name, EXCLUDED.contact_name)
  RETURNING id INTO _id;
  IF NOT private.can_view_conversation(_id) THEN RAISE EXCEPTION 'You cannot message this contact' USING ERRCODE = '42501'; END IF;
  RETURN _id;
END $$;

-- Prepares an outbound message row; the server then sends it and records the provider result
CREATE FUNCTION public.comm_prepare_outbound(_conversation uuid, _body text, _subject text, _to text[], _cc text[], _bcc text[],
  _kind text, _template_name text, _asset_ids uuid[], _uploads jsonb, _in_reply_to text, _references text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _c public.comm_conversations; _a public.comm_accounts; _id uuid; _asset public.lead_assets; _u jsonb; _n int := 0;
BEGIN
  SELECT * INTO _c FROM public.comm_conversations WHERE id = _conversation;
  IF _c.id IS NULL OR NOT private.can_reply_conversation(_conversation) THEN
    RAISE EXCEPTION 'You cannot reply in this conversation' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _c.account_id;
  IF length(COALESCE(_body, '')) > 60000 THEN RAISE EXCEPTION 'Message is too long' USING ERRCODE = '22023'; END IF;
  IF COALESCE(_kind, 'text') NOT IN ('text','template','email','image','document','audio','video') THEN
    RAISE EXCEPTION 'Unsupported message type' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.comm_messages (organization_id, conversation_id, account_id, direction, sender_id, from_address,
    to_addresses, cc_addresses, bcc_addresses, subject, body, kind, template_name, status, in_reply_to, email_references)
  VALUES (_c.organization_id, _c.id, _a.id, 'outbound', auth.uid(), _a.address,
    COALESCE(_to, ARRAY[_c.contact_address]), COALESCE(_cc, '{}'), COALESCE(_bcc, '{}'), NULLIF(trim(COALESCE(_subject, '')), ''),
    COALESCE(_body, ''), COALESCE(_kind, 'text'), _template_name, 'pending', _in_reply_to, COALESCE(_references, '{}'))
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

CREATE FUNCTION public.comm_mark_attachment_saved(_attachment uuid, _asset uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _m uuid; _org uuid;
BEGIN
  SELECT a.message_id, a.organization_id INTO _m, _org FROM public.comm_attachments a WHERE a.id = _attachment;
  IF _m IS NULL OR NOT private.can_view_conversation((SELECT conversation_id FROM public.comm_messages WHERE id = _m)) THEN
    RAISE EXCEPTION 'Attachment not found' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.lead_assets la WHERE la.id = _asset AND la.ready AND la.uploaded_by = auth.uid() AND la.organization_id = _org) THEN
    RAISE EXCEPTION 'File not found' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_attachments SET saved_asset_id = _asset WHERE id = _attachment;
  PERFORM private.write_audit(_org, 'communication.attachment_saved', 'comm_attachment', _attachment, NULL, jsonb_build_object('lead_asset_id', _asset));
END $$;

CREATE FUNCTION public.comm_register_account(_channel public.comm_channel, _display_name text, _address text, _settings jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.current_org(); _id uuid; _owner uuid; _existing public.comm_accounts;
BEGIN
  IF _org IS NULL THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  IF _channel = 'whatsapp' AND NOT private.is_org_admin() THEN
    RAISE EXCEPTION 'Only Developers and Admins can connect WhatsApp' USING ERRCODE = '42501'; END IF;
  _owner := CASE WHEN _channel = 'email' THEN auth.uid() ELSE NULL END;
  SELECT * INTO _existing FROM public.comm_accounts WHERE organization_id = _org AND channel = _channel AND lower(address) = lower(trim(_address)) FOR UPDATE;
  IF _existing.id IS NOT NULL AND _existing.owner_id IS DISTINCT FROM _owner THEN
    RAISE EXCEPTION 'Another member already connected this mailbox' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_accounts (organization_id, channel, owner_id, display_name, address, status, settings, created_by, last_error)
  VALUES (_org, _channel, _owner, left(trim(_display_name), 120), trim(_address), 'connected', COALESCE(_settings, '{}'), auth.uid(), NULL)
  ON CONFLICT (organization_id, channel, lower(address)) DO UPDATE SET
    display_name = EXCLUDED.display_name, settings = EXCLUDED.settings, status = 'connected', last_error = NULL
  RETURNING id INTO _id;
  PERFORM private.write_audit(_org, 'communication.account_connected', 'comm_account', _id, NULL,
    jsonb_build_object('channel', _channel, 'address', trim(_address)));
  RETURN _id;
END $$;

CREATE FUNCTION public.comm_disconnect_account(_account uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a public.comm_accounts;
BEGIN
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _account FOR UPDATE;
  IF _a.id IS NULL OR _a.organization_id IS DISTINCT FROM private.current_org()
     OR NOT ((_a.owner_id IS NULL AND private.is_org_admin()) OR _a.owner_id = auth.uid() OR (_a.owner_id IS NOT NULL AND private.is_org_admin())) THEN
    RAISE EXCEPTION 'You cannot disconnect this account' USING ERRCODE = '42501'; END IF;
  UPDATE public.comm_accounts SET status = 'disconnected', sync_status = NULL WHERE id = _account;
  DELETE FROM public.comm_account_secrets WHERE account_id = _account;
  PERFORM private.write_audit(_a.organization_id, 'communication.account_disconnected', 'comm_account', _account,
    jsonb_build_object('channel', _a.channel, 'address', _a.address), NULL);
END $$;

-- ============ Server-only workflows (service role) ============
CREATE FUNCTION public.comm_ingest(_account uuid, _m jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _a public.comm_accounts; _conv public.comm_conversations; _contact text; _key text; _matches uuid[]; _mid uuid;
  _dir public.comm_direction := COALESCE(_m->>'direction', 'inbound')::public.comm_direction; _att jsonb; _prev timestamptz;
  _ts timestamptz := NULLIF(_m->>'provider_timestamp', '')::timestamptz; _recipients uuid[]; _u uuid; _refs text[];
BEGIN
  SELECT * INTO _a FROM public.comm_accounts WHERE id = _account;
  IF _a.id IS NULL THEN RAISE EXCEPTION 'Unknown account'; END IF;
  IF (_m->>'provider_message_id') IS NOT NULL THEN
    SELECT id, conversation_id INTO _mid, _conv.id FROM public.comm_messages WHERE account_id = _account AND provider_message_id = _m->>'provider_message_id';
    IF _mid IS NOT NULL THEN RETURN jsonb_build_object('message_id', _mid, 'conversation_id', _conv.id, 'created', false); END IF;
  END IF;
  _contact := CASE WHEN _a.channel = 'whatsapp' THEN regexp_replace(COALESCE(_m->>'contact_address', ''), '[^0-9]', '', 'g')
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
  ELSIF _conv.contact_name IS NULL AND NULLIF(_m->>'contact_name', '') IS NOT NULL THEN
    UPDATE public.comm_conversations SET contact_name = _m->>'contact_name' WHERE id = _conv.id;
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
    _recipients := CASE
      WHEN _a.owner_id IS NOT NULL THEN ARRAY[_a.owner_id]
      WHEN _conv.assigned_to IS NOT NULL THEN ARRAY[_conv.assigned_to]
      WHEN _conv.lead_id IS NOT NULL AND (SELECT owner_id FROM public.leads WHERE id = _conv.lead_id) IS NOT NULL
        THEN ARRAY[(SELECT owner_id FROM public.leads WHERE id = _conv.lead_id)]
      ELSE ARRAY(SELECT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                 WHERE r.organization_id = _a.organization_id AND r.role IN ('developer','admin') AND p.status = 'active') END;
    FOREACH _u IN ARRAY _recipients LOOP
      PERFORM private.notify(_u, _a.organization_id, 'communication_message',
        'New ' || CASE WHEN _a.channel = 'whatsapp' THEN 'WhatsApp message' ELSE 'email' END || ' from ' || COALESCE(_conv.contact_name, _m->>'contact_name', _contact),
        left(COALESCE(NULLIF(_m->>'body', ''), NULLIF(_m->>'subject', ''), 'Attachment'), 140),
        '/communications?c=' || _conv.id::text, 'comm_conversation', _conv.id);
    END LOOP;
  END IF;
  RETURN jsonb_build_object('message_id', _mid, 'conversation_id', _conv.id, 'created', true);
END $$;

CREATE FUNCTION public.comm_record_status(_delivery text, _idx int, _pid text, _status text, _ts timestamptz, _errors jsonb, _recipient text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _status NOT IN ('sent','delivered','read','failed') THEN RETURN; END IF;
  INSERT INTO public.comm_status_updates (delivery_id, item_index, provider_message_id, status, provider_timestamp, errors, recipient)
  VALUES (_delivery, _idx, _pid, _status, _ts, _errors, _recipient) ON CONFLICT (delivery_id, item_index) DO NOTHING;
  PERFORM private.comm_apply_status(_pid);
END $$;

CREATE FUNCTION public.comm_mark_outbound(_message uuid, _provider_id text, _ok boolean, _error jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.comm_messages SET
    provider_message_id = COALESCE(_provider_id, provider_message_id),
    status = CASE WHEN _ok THEN CASE WHEN status = 'pending' THEN 'accepted' ELSE status END ELSE 'failed' END,
    status_times = status_times || jsonb_build_object(CASE WHEN _ok THEN 'accepted' ELSE 'failed' END, now()),
    error = CASE WHEN _ok THEN error ELSE _error END
  WHERE id = _message AND direction = 'outbound';
END $$;

REVOKE EXECUTE ON FUNCTION public.comm_ingest(uuid, jsonb), public.comm_record_status(text, int, text, text, timestamptz, jsonb, text),
  public.comm_mark_outbound(uuid, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_ingest(uuid, jsonb), public.comm_record_status(text, int, text, text, timestamptz, jsonb, text),
  public.comm_mark_outbound(uuid, text, boolean, jsonb) TO service_role;
REVOKE EXECUTE ON FUNCTION public.comm_mark_read(uuid), public.comm_link_lead(uuid, uuid), public.comm_assign(uuid, uuid),
  public.comm_start_conversation(uuid, text, text, uuid, text, text),
  public.comm_prepare_outbound(uuid, text, text, text[], text[], text[], text, text, uuid[], jsonb, text, text[]),
  public.comm_mark_attachment_saved(uuid, uuid), public.comm_register_account(public.comm_channel, text, text, jsonb),
  public.comm_disconnect_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comm_mark_read(uuid), public.comm_link_lead(uuid, uuid), public.comm_assign(uuid, uuid),
  public.comm_start_conversation(uuid, text, text, uuid, text, text),
  public.comm_prepare_outbound(uuid, text, text, text[], text[], text[], text, text, uuid[], jsonb, text, text[]),
  public.comm_mark_attachment_saved(uuid, uuid), public.comm_register_account(public.comm_channel, text, text, jsonb),
  public.comm_disconnect_account(uuid) TO authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO service_role;

-- Private attachment storage
CREATE POLICY comm_attachments_storage_read ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'comm-attachments' AND (
    ((storage.foldername(name))[1] = 'outgoing' AND (storage.foldername(name))[2] = auth.uid()::text)
    OR EXISTS (SELECT 1 FROM public.comm_attachments a JOIN public.comm_messages m ON m.id = a.message_id
      WHERE a.bucket = 'comm-attachments' AND a.storage_path = objects.name AND a.organization_id = private.current_org()
        AND private.can_view_conversation(m.conversation_id))));
CREATE POLICY comm_attachments_storage_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (
  bucket_id = 'comm-attachments' AND (storage.foldername(name))[1] = 'outgoing'
  AND (storage.foldername(name))[2] = auth.uid()::text AND private.current_org() IS NOT NULL);
