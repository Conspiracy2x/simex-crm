ALTER TABLE public.comm_reads ADD COLUMN archived_at timestamptz;
ALTER TABLE public.comm_conversations ADD COLUMN last_outbound_at timestamptz;
UPDATE public.comm_conversations c SET last_outbound_at = s.at
FROM (SELECT conversation_id, max(COALESCE(provider_timestamp, created_at)) AS at FROM public.comm_messages WHERE direction = 'outbound' GROUP BY conversation_id) s
WHERE s.conversation_id = c.id;

CREATE OR REPLACE FUNCTION private.comm_message_after_insert() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _at timestamptz := COALESCE(NEW.provider_timestamp, NEW.created_at);
BEGIN
  UPDATE public.comm_conversations c SET
    last_message_at = GREATEST(COALESCE(c.last_message_at, _at), _at),
    last_message_preview = CASE WHEN c.last_message_at IS NULL OR _at >= c.last_message_at
      THEN left(COALESCE(NULLIF(NEW.body, ''), '[' || NEW.kind || ']'), 160) ELSE c.last_message_preview END,
    last_direction = CASE WHEN c.last_message_at IS NULL OR _at >= c.last_message_at THEN NEW.direction ELSE c.last_direction END,
    last_inbound_at = CASE WHEN NEW.direction = 'inbound' THEN GREATEST(COALESCE(c.last_inbound_at, _at), _at) ELSE c.last_inbound_at END,
    last_outbound_at = CASE WHEN NEW.direction = 'outbound' THEN GREATEST(COALESCE(c.last_outbound_at, _at), _at) ELSE c.last_outbound_at END,
    subject = COALESCE(c.subject, NEW.subject)
  WHERE c.id = NEW.conversation_id;
  RETURN NEW;
END $$;

-- Shared internal notes
CREATE TABLE public.comm_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  conversation_id uuid NOT NULL REFERENCES public.comm_conversations(id) ON DELETE CASCADE,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comm_notes_conversation_idx ON public.comm_notes(conversation_id, created_at);
CREATE INDEX comm_notes_author_idx ON public.comm_notes(author_id);
CREATE INDEX comm_notes_org_idx ON public.comm_notes(organization_id);

-- Personal drafts
CREATE TABLE public.comm_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  conversation_id uuid NOT NULL REFERENCES public.comm_conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (length(body) <= 60000),
  subject text CHECK (length(subject) <= 400),
  to_addresses text[] NOT NULL DEFAULT '{}',
  cc_addresses text[] NOT NULL DEFAULT '{}',
  bcc_addresses text[] NOT NULL DEFAULT '{}',
  is_forward boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, user_id)
);
CREATE INDEX comm_drafts_user_idx ON public.comm_drafts(user_id, updated_at DESC);
CREATE INDEX comm_drafts_org_idx ON public.comm_drafts(organization_id);
CREATE TRIGGER comm_drafts_updated_at BEFORE UPDATE ON public.comm_drafts FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- Personal notification preferences
CREATE TABLE public.comm_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  notify_whatsapp boolean NOT NULL DEFAULT true,
  notify_email boolean NOT NULL DEFAULT true,
  notify_assigned boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX comm_preferences_org_idx ON public.comm_preferences(organization_id);
CREATE TRIGGER comm_preferences_updated_at BEFORE UPDATE ON public.comm_preferences FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

GRANT SELECT ON public.comm_notes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.comm_drafts TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.comm_preferences TO authenticated;
GRANT ALL ON public.comm_notes, public.comm_drafts, public.comm_preferences TO service_role;

ALTER TABLE public.comm_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comm_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY comm_notes_read ON public.comm_notes FOR SELECT TO authenticated
  USING (organization_id = private.current_org() AND private.can_view_conversation(conversation_id));

CREATE POLICY comm_drafts_own_read ON public.comm_drafts FOR SELECT TO authenticated
  USING (user_id = auth.uid() AND organization_id = private.current_org());
CREATE POLICY comm_drafts_own_insert ON public.comm_drafts FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND organization_id = private.current_org() AND private.can_reply_conversation(conversation_id));
CREATE POLICY comm_drafts_own_update ON public.comm_drafts FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND organization_id = private.current_org())
  WITH CHECK (user_id = auth.uid() AND organization_id = private.current_org() AND private.can_reply_conversation(conversation_id));
CREATE POLICY comm_drafts_own_delete ON public.comm_drafts FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY comm_preferences_own_read ON public.comm_preferences FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY comm_preferences_own_insert ON public.comm_preferences FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND organization_id = private.current_org());
CREATE POLICY comm_preferences_own_update ON public.comm_preferences FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid() AND organization_id = private.current_org());

-- Live updates for shared notes
CREATE TRIGGER comm_notes_ring_ins AFTER INSERT ON public.comm_notes REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();
CREATE TRIGGER comm_notes_ring_del AFTER DELETE ON public.comm_notes REFERENCING OLD TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION public.comm_ring_doorbell();

-- Respect personal notification preferences for communication alerts
CREATE FUNCTION private.comm_filter_notification() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _p public.comm_preferences; _ch text;
BEGIN
  SELECT * INTO _p FROM public.comm_preferences WHERE user_id = NEW.user_id;
  IF _p.user_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.type = 'communication_assigned' AND NOT _p.notify_assigned THEN RETURN NULL; END IF;
  IF NEW.type = 'communication_message' THEN
    SELECT c.channel::text INTO _ch FROM public.comm_conversations c WHERE c.id = NEW.entity_id;
    IF (_ch = 'whatsapp' AND NOT _p.notify_whatsapp) OR (_ch = 'email' AND NOT _p.notify_email) THEN RETURN NULL; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notifications_comm_preferences BEFORE INSERT ON public.notifications
  FOR EACH ROW WHEN (NEW.type LIKE 'communication\_%') EXECUTE FUNCTION private.comm_filter_notification();

-- Audit every message a team member sends
CREATE FUNCTION private.comm_audit_outbound() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.write_audit(NEW.organization_id, 'communication.message_sent', 'comm_message', NEW.id, NULL,
    jsonb_build_object('conversation_id', NEW.conversation_id, 'kind', NEW.kind, 'template', NEW.template_name,
      'recipients', cardinality(NEW.to_addresses) + cardinality(NEW.cc_addresses) + cardinality(NEW.bcc_addresses)));
  RETURN NULL;
END $$;
CREATE TRIGGER comm_messages_audit_outbound AFTER INSERT ON public.comm_messages
  FOR EACH ROW WHEN (NEW.direction = 'outbound' AND NEW.sender_id IS NOT NULL) EXECUTE FUNCTION private.comm_audit_outbound();

-- Workflows
CREATE FUNCTION public.comm_add_note(_conversation uuid, _body text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid; _id uuid;
BEGIN
  SELECT organization_id INTO _org FROM public.comm_conversations WHERE id = _conversation;
  IF _org IS NULL OR NOT private.can_view_conversation(_conversation) THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  IF length(btrim(COALESCE(_body, ''))) = 0 OR length(_body) > 4000 THEN
    RAISE EXCEPTION 'Write a note up to 4000 characters' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.comm_notes (organization_id, conversation_id, author_id, body) VALUES (_org, _conversation, auth.uid(), btrim(_body))
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE FUNCTION public.comm_delete_note(_note uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _n public.comm_notes;
BEGIN
  SELECT * INTO _n FROM public.comm_notes WHERE id = _note FOR UPDATE;
  IF _n.id IS NULL OR _n.organization_id IS DISTINCT FROM private.current_org() OR NOT private.can_view_conversation(_n.conversation_id)
     OR NOT (_n.author_id = auth.uid() OR private.is_org_admin()) THEN
    RAISE EXCEPTION 'You cannot delete this note' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.comm_notes WHERE id = _note;
  PERFORM private.write_audit(_n.organization_id, 'communication.note_deleted', 'comm_conversation', _n.conversation_id,
    jsonb_build_object('note_id', _n.id, 'author_id', _n.author_id), NULL);
END $$;

CREATE FUNCTION public.comm_mark_unread(_conversation uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.can_view_conversation(_conversation) THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_reads (conversation_id, user_id, last_read_at) VALUES (_conversation, auth.uid(), 'epoch')
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET last_read_at = 'epoch';
END $$;

CREATE FUNCTION public.comm_set_archived(_conversation uuid, _archived boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.can_view_conversation(_conversation) THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.comm_reads (conversation_id, user_id, last_read_at, archived_at)
  VALUES (_conversation, auth.uid(), now(), CASE WHEN _archived THEN now() END)
  ON CONFLICT (conversation_id, user_id) DO UPDATE SET archived_at = CASE WHEN _archived THEN now() END;
END $$;

CREATE FUNCTION public.comm_log_template_change(_action text, _name text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only Developers and Admins can manage templates' USING ERRCODE = '42501'; END IF;
  IF _action NOT IN ('created', 'deleted') THEN RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023'; END IF;
  PERFORM private.write_audit(private.current_org(), 'communication.template_' || _action, 'whatsapp_template', NULL, NULL,
    jsonb_build_object('name', left(COALESCE(_name, ''), 512)));
END $$;

REVOKE EXECUTE ON FUNCTION public.comm_add_note(uuid, text), public.comm_delete_note(uuid), public.comm_mark_unread(uuid),
  public.comm_set_archived(uuid, boolean), public.comm_log_template_change(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comm_add_note(uuid, text), public.comm_delete_note(uuid), public.comm_mark_unread(uuid),
  public.comm_set_archived(uuid, boolean), public.comm_log_template_change(text, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION private.comm_filter_notification(), private.comm_audit_outbound() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO service_role;