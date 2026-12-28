-- Keep profile and role metadata aligned with the current reporting hierarchy.
ALTER POLICY "Active members read organization profiles" ON public.profiles USING (
  organization_id=(SELECT private.current_org())
  AND ((SELECT private.is_org_admin()) OR private.manages_user(id))
);
ALTER POLICY "Active members read organization roles" ON public.user_roles USING (
  organization_id=(SELECT private.current_org())
  AND ((SELECT private.is_org_admin()) OR private.manages_user(user_id))
);
ALTER POLICY "Members read team memberships" ON public.team_memberships USING (
  organization_id=(SELECT private.current_org())
  AND (user_id=(SELECT auth.uid()) OR (SELECT private.is_org_admin()) OR private.manages_user(user_id))
);

-- Explicit reporting wins for assigned leads. Unassigned leads keep their authorized team.
CREATE FUNCTION private.crm_manages_lead_record(_owner uuid,_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN _owner IS NOT NULL THEN private.manages_user(_owner)
    ELSE private.manages_team(_team) END
$$;
REVOKE ALL ON FUNCTION private.crm_manages_lead_record(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.lead_access(_lead uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE
    WHEN private.is_org_admin() THEN 'admin'
    WHEN private.crm_manages_lead_record(l.owner_id,l.team_id) THEN 'manager'
    WHEN l.owner_id=auth.uid() THEN 'owner'
    WHEN l.owner_id IS NULL AND l.created_by=auth.uid() THEN 'creator'
    ELSE (SELECT c.role::text FROM public.lead_collaborators c
      WHERE c.lead_id=l.id AND c.user_id=auth.uid() AND c.organization_id=l.organization_id)
  END
  FROM public.leads l WHERE l.id=_lead AND l.deleted_at IS NULL AND l.organization_id=private.current_org()
$$;
ALTER POLICY "Scoped lead access" ON public.leads USING (
  organization_id=(SELECT private.current_org()) AND deleted_at IS NULL AND private.can_view_lead(id)
);
ALTER POLICY "Involved users read transfer requests" ON public.lead_transfer_requests USING (
  organization_id=(SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR requested_by=(SELECT auth.uid())
    OR to_owner_id=(SELECT auth.uid()) OR from_owner_id=(SELECT auth.uid())
    OR private.lead_access(lead_id)='manager'
  )
);

-- The picker returns only the labels needed to make an explicit grant. It never returns an unrelated profile.
CREATE FUNCTION public.crm_collaboration_candidates(_lead uuid)
RETURNS TABLE (id uuid,full_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p.id,coalesce(nullif(btrim(p.full_name),''),'Team member')
  FROM public.leads l JOIN public.profiles p ON p.organization_id=l.organization_id
  WHERE l.id=_lead AND l.organization_id=private.current_org() AND l.deleted_at IS NULL
    AND private.lead_access(l.id) IN ('admin','manager','owner')
    AND p.status='active' AND p.id IS DISTINCT FROM l.owner_id
    AND p.primary_team_id IS NOT DISTINCT FROM l.team_id
    AND (private.lead_access(l.id)<>'manager' OR private.manages_user(p.id))
  ORDER BY p.full_name,p.id
$$;
REVOKE ALL ON FUNCTION public.crm_collaboration_candidates(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_collaboration_candidates(uuid) TO authenticated;

-- Do not let recorded team IDs restore approval rights after a reporting reassignment.
CREATE OR REPLACE FUNCTION private.crm_sales_approver(_employee uuid,_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(private.my_role()::text='developer' OR private.manages_user(_employee),false)
$$;
CREATE OR REPLACE FUNCTION private.crm_sales_read(_order uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.crm_sales_orders s
    WHERE s.id=_order AND s.organization_id=private.current_org()
      AND (private.is_org_admin() OR
        (private.can_view_lead(s.lead_id) AND (private.my_role()::text<>'manager'
          OR s.created_by=auth.uid() OR private.crm_sales_approver(s.employee_id,s.team_id)
          OR (s.status='confirmed' AND private.lead_access(s.lead_id) IN ('viewer','contributor','editor'))))))
$$;
ALTER POLICY crm_historical_supply_read ON public.crm_historical_supplies USING (
  organization_id=(SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR (private.can_view_lead(lead_id) AND (
      (SELECT private.my_role()::text)<>'manager' OR recorded_by=(SELECT auth.uid())
      OR private.crm_sales_approver(recorded_by,team_id)
      OR (status='confirmed' AND private.lead_access(lead_id) IN ('viewer','contributor','editor'))
    ))
  )
);

-- All rows passing through the invoker view retain the same sales, customer and item policies.
CREATE INDEX crm_sales_items_suggestion_prefix ON public.crm_sales_items(lower(btrim(product_name)) text_pattern_ops);
CREATE FUNCTION public.crm_sale_product_suggestions(_term text, _category uuid DEFAULT NULL)
RETURNS TABLE (name text, category_id uuid, category text, unit text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  WITH term AS (SELECT lower(btrim(left(coalesce(_term,''),160))) AS value),
  choices AS (
    SELECT DISTINCT ON (lower(btrim(i.product_name)))
      i.product_name AS name,c.id AS category_id,c.name AS category,
      CASE WHEN cardinality(c.units)=0 OR i.unit=ANY(c.units) THEN i.unit ELSE NULL END AS unit,
      r.created_at
    FROM public.crm_sales_items i
    JOIN public.crm_sale_records r ON r.id=i.order_id AND r.source='sale'
    JOIN public.leads l ON l.id=r.lead_id AND l.deleted_at IS NULL
    JOIN public.crm_product_categories c ON c.id=i.category_id AND c.active AND c.organization_id=r.organization_id
    CROSS JOIN term
    WHERE r.organization_id=(SELECT private.current_org()) AND r.status='confirmed'
      AND r.total IS NOT NULL AND length(term.value)>=2
      AND lower(btrim(i.product_name)) LIKE replace(replace(replace(term.value,e'\\',e'\\\\'),'%','\%'),'_','\_')||'%'
      AND (_category IS NULL OR c.id=_category)
    ORDER BY lower(btrim(i.product_name)),r.created_at DESC,i.id
  )
  SELECT choices.name,choices.category_id,choices.category,choices.unit FROM choices
  ORDER BY choices.created_at DESC,lower(choices.name),choices.category_id LIMIT 8
$$;
REVOKE ALL ON FUNCTION public.crm_sale_product_suggestions(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_sale_product_suggestions(text,uuid) TO authenticated;

CREATE TABLE public.crm_dropdown_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  kind text NOT NULL CHECK (kind IN ('visit_purpose','visit_outcome','follow_up_action','task_type','lead_source','meeting_purpose','meeting_outcome')),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  position integer NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 100000),
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX crm_dropdown_option_identity ON public.crm_dropdown_options(organization_id,kind,lower(btrim(label)));
CREATE INDEX crm_dropdown_options_order ON public.crm_dropdown_options(organization_id,kind,position,id);
ALTER TABLE public.crm_dropdown_options ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_dropdown_options TO authenticated;
CREATE POLICY crm_dropdown_options_read ON public.crm_dropdown_options FOR SELECT TO authenticated USING (
  organization_id=(SELECT private.current_org()) AND (active OR (SELECT private.is_org_admin()))
);

CREATE FUNCTION public.crm_save_dropdown_option(_id uuid,_kind text,_label text,_position integer,_active boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); previous public.crm_dropdown_options; saved uuid;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Workflow options require an administrator' USING ERRCODE='42501'; END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_dropdown_options (organization_id,kind,label,position,active)
    VALUES (org,_kind,btrim(_label),_position,_active) RETURNING id INTO saved;
  ELSE
    SELECT * INTO previous FROM public.crm_dropdown_options WHERE id=_id AND organization_id=org AND kind=_kind FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Workflow option unavailable' USING ERRCODE='42501'; END IF;
    IF (previous.label,previous.position,previous.active) IS NOT DISTINCT FROM (btrim(_label),_position,_active) THEN RETURN _id; END IF;
    UPDATE public.crm_dropdown_options SET label=btrim(_label),position=_position,active=_active WHERE id=_id RETURNING id INTO saved;
  END IF;
  PERFORM private.write_audit(org,'workflow.option_saved','workflow_option',saved,to_jsonb(previous),
    jsonb_build_object('kind',_kind,'label',btrim(_label),'position',_position,'active',_active));
  PERFORM realtime.send('{}','workflow_options_changed','secured-projects:'||org::text,true);
  RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.crm_save_dropdown_option(uuid,text,text,integer,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_dropdown_option(uuid,text,text,integer,boolean) TO authenticated;

CREATE FUNCTION private.crm_seed_dropdown_options(_org uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO public.crm_dropdown_options (organization_id,kind,label,position)
  SELECT _org,kind,label,position FROM (VALUES
    ('visit_purpose','Client introduction',10),
    ('visit_purpose','Sales discussion',20),
    ('visit_purpose','Product presentation',30),
    ('visit_purpose','Customer follow-up',40),
    ('visit_purpose','Site inspection',50),
    ('visit_purpose','Quotation discussion',60),
    ('visit_purpose','Tender discussion',70),
    ('visit_purpose','Technical discussion',80),
    ('visit_purpose','Relationship building',90),
    ('visit_purpose','Order discussion',100),
    ('visit_purpose','Complaint resolution',110),
    ('visit_purpose','Document submission',120),
    ('visit_purpose','Other',130),
    ('visit_outcome','Meeting successful',10),
    ('visit_outcome','Customer interested',20),
    ('visit_outcome','Quotation requested',30),
    ('visit_outcome','Follow-up required',40),
    ('visit_outcome','Decision pending',50),
    ('visit_outcome','Documents submitted',60),
    ('visit_outcome','Order confirmed',70),
    ('visit_outcome','Customer unavailable',80),
    ('visit_outcome','Not interested',90),
    ('visit_outcome','Other',100),
    ('follow_up_action','No action required',10),
    ('follow_up_action','Call customer',20),
    ('follow_up_action','Send quotation',30),
    ('follow_up_action','Send documents',40),
    ('follow_up_action','Schedule another visit',50),
    ('follow_up_action','Arrange meeting',60),
    ('follow_up_action','Follow up',70),
    ('follow_up_action','Await customer response',80),
    ('task_type','Customer visit',10),
    ('task_type','Customer follow-up',20),
    ('task_type','Send quotation',30),
    ('task_type','Prepare quotation',40),
    ('task_type','Submit documents',50),
    ('task_type','Client meeting',60),
    ('task_type','Site inspection',70),
    ('task_type','Tender follow-up',80),
    ('task_type','Phone call',90),
    ('lead_source','Referral',10),
    ('lead_source','Website',20),
    ('lead_source','Walk-in',30),
    ('lead_source','Inbound email',40),
    ('lead_source','Phone inquiry',50),
    ('lead_source','Trade event',60),
    ('lead_source','Site visit',70),
    ('meeting_purpose','Client introduction',10),
    ('meeting_purpose','Sales discussion',20),
    ('meeting_purpose','Product presentation',30),
    ('meeting_purpose','Customer follow-up',40),
    ('meeting_purpose','Site inspection',50),
    ('meeting_purpose','Quotation discussion',60),
    ('meeting_purpose','Tender discussion',70),
    ('meeting_purpose','Technical discussion',80),
    ('meeting_purpose','Relationship building',90),
    ('meeting_purpose','Order discussion',100),
    ('meeting_purpose','Complaint resolution',110),
    ('meeting_purpose','Document submission',120),
    ('meeting_purpose','Other',130),
    ('meeting_outcome','Meeting successful',10),
    ('meeting_outcome','Customer interested',20),
    ('meeting_outcome','Quotation requested',30),
    ('meeting_outcome','Follow-up required',40),
    ('meeting_outcome','Decision pending',50),
    ('meeting_outcome','Documents submitted',60),
    ('meeting_outcome','Order confirmed',70),
    ('meeting_outcome','Customer unavailable',80),
    ('meeting_outcome','Not interested',90),
    ('meeting_outcome','Other',100)
  ) AS defaults(kind,label,position)
  ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION private.crm_seed_dropdown_options(uuid) FROM PUBLIC,anon,authenticated;
SELECT private.crm_seed_dropdown_options(id) FROM public.organizations;
CREATE FUNCTION private.crm_seed_dropdown_options_after_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.crm_seed_dropdown_options(NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.crm_seed_dropdown_options_after_insert() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_seed_dropdown_options AFTER INSERT ON public.organizations
FOR EACH ROW EXECUTE FUNCTION private.crm_seed_dropdown_options_after_insert();


CREATE OR REPLACE FUNCTION public.transfer_lead(_lead_id uuid, _new_owner_id uuid, _reason public.transfer_reason DEFAULT NULL, _notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _new_team uuid; _cross boolean;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF l.owner_id = _new_owner_id THEN RAISE EXCEPTION 'This person already owns the lead' USING ERRCODE = '22023'; END IF;
  PERFORM private.assert_eligible_owner(_new_owner_id, _org);
  SELECT primary_team_id INTO _new_team FROM public.profiles WHERE id = _new_owner_id;
  _cross := l.team_id IS DISTINCT FROM _new_team;
  IF NOT private.is_org_admin() THEN
    IF NOT private.crm_manages_lead_record(l.owner_id,l.team_id) THEN
      RAISE EXCEPTION 'You are not allowed to assign this lead. Submit a transfer request instead.' USING ERRCODE = '42501';
    END IF;
    IF _cross OR NOT private.manages_user(_new_owner_id) THEN
      RAISE EXCEPTION 'Cross-team transfers need Owner or Admin approval. Submit a transfer request instead.' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF l.owner_id IS NOT NULL AND _reason IS NULL THEN
    RAISE EXCEPTION 'A transfer reason is required' USING ERRCODE = '22023';
  END IF;
  PERFORM private.apply_owner_change(_lead_id, _new_owner_id,
    CASE WHEN _cross THEN 'cross_team_transfer'::public.assignment_kind
         WHEN l.owner_id IS NULL THEN 'assignment'::public.assignment_kind
         ELSE 'transfer'::public.assignment_kind END,
    _reason, NULLIF(trim(COALESCE(_notes, '')), ''), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.review_lead_transfer(_request_id uuid, _approve boolean, _notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); r public.lead_transfer_requests; l public.leads; _new_team uuid; _cross boolean;
BEGIN
  SELECT * INTO r FROM public.lead_transfer_requests WHERE id = _request_id AND organization_id = _org FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'pending' THEN RAISE EXCEPTION 'Transfer request not found or already reviewed' USING ERRCODE = '22023'; END IF;
  SELECT * INTO l FROM public.leads WHERE id = r.lead_id;
  SELECT primary_team_id INTO _new_team FROM public.profiles WHERE id = r.to_owner_id;
  _cross := l.team_id IS DISTINCT FROM _new_team;
  IF _cross OR r.is_cross_team OR (NOT private.is_org_admin() AND NOT private.manages_user(r.to_owner_id)) THEN
    IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can review cross-team transfers' USING ERRCODE = '42501'; END IF;
  ELSIF NOT (private.is_org_admin() OR private.crm_manages_lead_record(l.owner_id,l.team_id)) THEN
    RAISE EXCEPTION 'Only the team manager or an administrator can review this transfer' USING ERRCODE = '42501';
  END IF;
  IF _approve THEN
    IF l.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'The lead has been deleted' USING ERRCODE = '22023'; END IF;
    PERFORM private.assert_eligible_owner(r.to_owner_id, _org);
    IF l.owner_id IS DISTINCT FROM r.to_owner_id THEN
      PERFORM private.apply_owner_change(r.lead_id, r.to_owner_id,
        CASE WHEN _cross THEN 'cross_team_transfer'::public.assignment_kind
             WHEN l.owner_id IS NULL THEN 'assignment'::public.assignment_kind ELSE 'transfer'::public.assignment_kind END,
        r.reason, r.notes, r.id);
    END IF;
  END IF;
  UPDATE public.lead_transfer_requests SET status = CASE WHEN _approve THEN 'approved'::public.transfer_request_status ELSE 'rejected'::public.transfer_request_status END,
    reviewed_by = auth.uid(), reviewed_at = now(), review_notes = NULLIF(trim(COALESCE(_notes, '')), '')
  WHERE id = r.id;
  PERFORM private.notify(r.requested_by, _org, CASE WHEN _approve THEN 'transfer_approved' ELSE 'transfer_rejected' END,
    'Transfer ' || CASE WHEN _approve THEN 'approved' ELSE 'rejected' END || ': ' || l.name, _notes, '/leads/' || l.id, 'lead', l.id);
  PERFORM private.write_audit(_org, CASE WHEN _approve THEN 'lead.transfer_approved' ELSE 'lead.transfer_rejected' END,
    'lead', l.id, NULL, jsonb_build_object('request_id', r.id, 'notes', _notes));
END $$;

CREATE OR REPLACE FUNCTION public.add_lead_collaborator(_lead_id uuid, _user_id uuid, _role public.collaborator_role)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _name text; _team uuid;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.crm_manages_lead_record(l.owner_id,l.team_id) OR l.owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the lead owner, team manager or an administrator can manage collaborators' USING ERRCODE = '42501';
  END IF;
  IF _user_id = l.owner_id THEN RAISE EXCEPTION 'The primary owner already has full access' USING ERRCODE = '22023'; END IF;
  SELECT full_name, primary_team_id INTO _name, _team FROM public.profiles
  WHERE id = _user_id AND organization_id = _org AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected person is not an active member' USING ERRCODE = '22023'; END IF;
  IF _team IS DISTINCT FROM l.team_id OR (private.lead_access(l.id)='manager' AND NOT private.manages_user(_user_id)) THEN
    RAISE EXCEPTION 'Cross-team collaboration is disabled: collaborators must belong to the lead''s team' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.lead_collaborators (organization_id, lead_id, user_id, role, added_by)
  VALUES (_org, _lead_id, _user_id, _role, auth.uid())
  ON CONFLICT (lead_id, user_id) DO UPDATE SET role = EXCLUDED.role;
  INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
  VALUES (_org, _lead_id, auth.uid(), 'collaborator_change', 'Collaborator added: ' || COALESCE(NULLIF(_name, ''), 'member') || ' (' || _role || ')',
    jsonb_build_object('action', 'added', 'user_id', _user_id, 'role', _role));
  PERFORM private.notify(_user_id, _org, 'collaborator_added', 'You were added to lead: ' || l.name, 'Access: ' || _role, '/leads/' || _lead_id, 'lead', _lead_id);
  PERFORM private.write_audit(_org, 'lead.collaborator_added', 'lead', _lead_id, NULL, jsonb_build_object('user_id', _user_id, 'role', _role));
END $$;

CREATE OR REPLACE FUNCTION public.remove_lead_collaborator(_lead_id uuid, _user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _name text;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.crm_manages_lead_record(l.owner_id,l.team_id) OR l.owner_id = auth.uid() OR _user_id = auth.uid()) THEN
    RAISE EXCEPTION 'You are not allowed to remove this collaborator' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.lead_collaborators WHERE lead_id = _lead_id AND user_id = _user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Collaborator not found' USING ERRCODE = '22023'; END IF;
  SELECT full_name INTO _name FROM public.profiles WHERE id = _user_id;
  INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
  VALUES (_org, _lead_id, auth.uid(), 'collaborator_change', 'Collaborator removed: ' || COALESCE(NULLIF(_name, ''), 'member'),
    jsonb_build_object('action', 'removed', 'user_id', _user_id));
  PERFORM private.notify(_user_id, _org, 'collaborator_removed', 'Removed from lead: ' || l.name, NULL, NULL, 'lead', _lead_id);
  PERFORM private.write_audit(_org, 'lead.collaborator_removed', 'lead', _lead_id, jsonb_build_object('user_id', _user_id), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.soft_delete_lead(_lead_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.crm_manages_lead_record(l.owner_id,l.team_id)) THEN
    RAISE EXCEPTION 'Only a manager or administrator can delete leads' USING ERRCODE = '42501';
  END IF;
  UPDATE public.leads SET deleted_at = now(), deleted_by = auth.uid() WHERE id = _lead_id;
  UPDATE public.tasks SET status = 'cancelled' WHERE lead_id = _lead_id AND status IN ('pending','in_progress');
  UPDATE public.lead_transfer_requests SET status = 'cancelled', reviewed_at = now() WHERE lead_id = _lead_id AND status = 'pending';
  PERFORM private.write_audit(_org, 'lead.deleted', 'lead', _lead_id, jsonb_build_object('name', l.name), NULL);
END $$;

CREATE OR REPLACE FUNCTION public.change_lead_status(_lead_id uuid, _status public.lead_status, _lost_reason public.lost_reason DEFAULT NULL,
  _notes text DEFAULT NULL, _follow_up_at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _assignee uuid; _due timestamptz; _note text := NULLIF(trim(COALESCE(_notes, '')), '');
BEGIN
  IF NOT private.can_edit_lead(_lead_id) THEN RAISE EXCEPTION 'You are not allowed to change this lead''s status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.leads WHERE id = _lead_id FOR UPDATE;
  IF l.status = _status THEN RAISE EXCEPTION 'The lead already has this status' USING ERRCODE = '22023'; END IF;
  IF l.status IN ('won','lost') AND NOT (private.is_org_admin() OR private.crm_manages_lead_record(l.owner_id,l.team_id)) THEN
    RAISE EXCEPTION 'Only a manager or administrator can reopen a Won or Lost lead' USING ERRCODE = '42501';
  END IF;
  IF _status = 'lost' AND _lost_reason IS NULL THEN RAISE EXCEPTION 'Choose a reason for marking the lead Lost' USING ERRCODE = '22023'; END IF;
  _due := COALESCE(_follow_up_at, l.next_follow_up_at);
  IF _status = 'on_hold' AND _due IS NULL THEN RAISE EXCEPTION 'A follow-up date is required for On Hold' USING ERRCODE = '22023'; END IF;

  UPDATE public.leads SET status = _status,
    lost_reason = CASE WHEN _status = 'lost' THEN _lost_reason END,
    lost_notes = CASE WHEN _status = 'lost' THEN _note END,
    next_follow_up_at = COALESCE(_follow_up_at, next_follow_up_at)
  WHERE id = _lead_id;

  INSERT INTO public.lead_status_history (organization_id, lead_id, from_status, to_status, changed_by, lost_reason, notes)
  VALUES (_org, _lead_id, l.status, _status, auth.uid(), CASE WHEN _status = 'lost' THEN _lost_reason END, _note);
  INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
  VALUES (_org, _lead_id, auth.uid(), 'status_change', 'Status changed from ' || replace(l.status::text, '_', ' ') || ' to ' || replace(_status::text, '_', ' ')
    || COALESCE(': ' || _note, ''), jsonb_build_object('from', l.status, 'to', _status, 'lost_reason', _lost_reason));

  _assignee := COALESCE(l.owner_id, auth.uid());

  IF _status = 'site_visit_scheduled' THEN
    UPDATE public.tasks SET due_at = COALESCE(_follow_up_at, due_at), assigned_to = _assignee
    WHERE lead_id = _lead_id AND kind = 'site_visit' AND status IN ('pending','in_progress');
    IF NOT FOUND THEN
      INSERT INTO public.tasks (organization_id, lead_id, title, description, assigned_to, priority, due_at, kind, created_by)
      VALUES (_org, _lead_id, 'Site visit: ' || l.name, l.address, _assignee, l.priority, COALESCE(_follow_up_at, now() + interval '1 day'), 'site_visit', auth.uid());
    END IF;
  END IF;
  IF _status = 'site_visit_completed' THEN
    UPDATE public.tasks SET status = 'completed' WHERE lead_id = _lead_id AND kind = 'site_visit' AND status IN ('pending','in_progress');
  END IF;
  IF _status = 'on_hold' THEN
    UPDATE public.tasks SET due_at = _due, assigned_to = _assignee
    WHERE lead_id = _lead_id AND kind = 'on_hold_reminder' AND status IN ('pending','in_progress');
    IF NOT FOUND THEN
      INSERT INTO public.tasks (organization_id, lead_id, title, description, assigned_to, priority, due_at, kind, created_by)
      VALUES (_org, _lead_id, 'Follow up on hold lead: ' || l.name, _note, _assignee, l.priority, _due, 'on_hold_reminder', auth.uid());
    END IF;
  END IF;
  IF l.status = 'on_hold' AND _status <> 'on_hold' THEN
    UPDATE public.tasks SET status = 'cancelled' WHERE lead_id = _lead_id AND kind = 'on_hold_reminder' AND status IN ('pending','in_progress');
  END IF;

  IF _status IN ('won','lost','on_hold','site_visit_scheduled','negotiation') THEN
    PERFORM private.notify(l.owner_id, _org, 'lead_status', l.name || ' is now ' || replace(_status::text, '_', ' '), _note, '/leads/' || _lead_id, 'lead', _lead_id);
  END IF;
  IF _status IN ('won','lost') AND l.team_id IS NOT NULL THEN
    PERFORM private.notify_team_managers(l.team_id, _org, 'lead_status', l.name || ' was marked ' || _status, _note, '/leads/' || _lead_id, 'lead', _lead_id);
  END IF;
  PERFORM private.write_audit(_org, 'lead.status_changed', 'lead', _lead_id, jsonb_build_object('status', l.status),
    jsonb_build_object('status', _status, 'lost_reason', _lost_reason, 'notes', _note));
END $$;

CREATE OR REPLACE FUNCTION public.reassign_member_leads(_from_user uuid, _to_user uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _lead uuid; _n integer := 0; _to_team uuid;
BEGIN
  IF NOT (private.is_org_admin() OR private.manages_user(_from_user)) THEN
    RAISE EXCEPTION 'You are not allowed to reassign this member''s leads' USING ERRCODE = '42501';
  END IF;
  IF _from_user = _to_user THEN RAISE EXCEPTION 'Choose a different member' USING ERRCODE = '22023'; END IF;
  PERFORM private.assert_eligible_owner(_to_user, _org);
  SELECT primary_team_id INTO _to_team FROM public.profiles WHERE id = _to_user;
  IF NOT private.is_org_admin() AND NOT private.manages_user(_to_user) THEN
    RAISE EXCEPTION 'Managers can only reassign leads within teams they manage' USING ERRCODE = '42501';
  END IF;
  FOR _lead IN SELECT id FROM public.leads WHERE owner_id = _from_user AND organization_id = _org AND deleted_at IS NULL LOOP
    PERFORM private.apply_owner_change(_lead, _to_user, 'offboarding', 'employee_departure', 'Reassigned during offboarding', NULL);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION public.request_lead_transfer(_lead_id uuid, _to_owner_id uuid, _reason public.transfer_reason, _notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _to_team uuid; _cross boolean; _id uuid; _reporting_manager uuid;
BEGIN
  IF NOT private.can_view_lead(_lead_id) THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.leads WHERE id = _lead_id;
  IF l.owner_id = _to_owner_id THEN RAISE EXCEPTION 'This person already owns the lead' USING ERRCODE = '22023'; END IF;
  IF _reason IS NULL THEN RAISE EXCEPTION 'A transfer reason is required' USING ERRCODE = '22023'; END IF;
  PERFORM private.assert_eligible_owner(_to_owner_id, _org);
  IF EXISTS (SELECT 1 FROM public.lead_transfer_requests WHERE lead_id = _lead_id AND status = 'pending') THEN
    RAISE EXCEPTION 'A transfer request for this lead is already pending' USING ERRCODE = '23505';
  END IF;
  SELECT primary_team_id INTO _to_team FROM public.profiles WHERE id = _to_owner_id;
  _cross := l.team_id IS DISTINCT FROM _to_team;
  INSERT INTO public.lead_transfer_requests (organization_id, lead_id, from_owner_id, to_owner_id, from_team_id, to_team_id,
    is_cross_team, requested_by, reason, notes)
  VALUES (_org, _lead_id, l.owner_id, _to_owner_id, l.team_id, _to_team, _cross, auth.uid(), _reason, NULLIF(trim(COALESCE(_notes, '')), ''))
  RETURNING id INTO _id;
  IF NOT _cross AND l.owner_id IS NOT NULL THEN
    -- Same-team requests can still cross reporting boundaries.
    SELECT manager_id INTO _reporting_manager FROM public.crm_reporting_managers WHERE employee_id=l.owner_id;
    IF NOT EXISTS (SELECT 1 FROM public.crm_reporting_managers WHERE employee_id=_to_owner_id AND manager_id=_reporting_manager)
      OR NOT EXISTS (SELECT 1 FROM public.profiles p JOIN public.user_roles ur ON ur.user_id=p.id
        WHERE p.id=_reporting_manager AND p.organization_id=_org AND ur.organization_id=_org
          AND p.status='active' AND ur.role::text='manager') THEN
      _reporting_manager:=NULL;
    END IF;
  END IF;
  IF _reporting_manager IS NOT NULL THEN
    PERFORM private.notify(_reporting_manager, _org, 'transfer_requested', 'Transfer request: ' || l.name, NULL, '/leads/' || _lead_id, 'transfer_request', _id);
  ELSE
    PERFORM private.notify_admins(_org, 'transfer_requested', 'Transfer request: ' || l.name, NULL, '/leads/' || _lead_id, 'transfer_request', _id);
  END IF;
  PERFORM private.write_audit(_org, 'lead.transfer_requested', 'lead', _lead_id, NULL,
    jsonb_build_object('request_id', _id, 'to_owner_id', _to_owner_id, 'cross_team', _cross, 'reason', _reason));
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION public.get_leads_log(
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
      ELSE admin OR coalesce(private.crm_manages_lead_record(l.owner_id,l.team_id), false) END)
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

CREATE OR REPLACE FUNCTION public.crm_configure_category(_id uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); target uuid; keys text[]; selected_units text[];
BEGIN
 IF NOT (private.is_org_admin() OR coalesce(private.my_role()::text='manager',false)) THEN
   RAISE EXCEPTION 'Catalog management access required' USING ERRCODE='42501';
 END IF;
 keys:=ARRAY(SELECT DISTINCT btrim(v) FROM jsonb_array_elements_text(coalesce(_data->'keys','[]')) x(v) WHERE btrim(v)<>'');
 selected_units:=ARRAY(SELECT DISTINCT btrim(v) FROM jsonb_array_elements_text(coalesce(_data->'units','[]')) x(v) WHERE btrim(v)<>'');
 IF cardinality(keys)>30 OR EXISTS(SELECT 1 FROM unnest(keys||selected_units) v WHERE length(v)>80) THEN
   RAISE EXCEPTION 'Category specifications or units exceed the allowed length';
 END IF;
 IF _id IS NULL THEN
  INSERT INTO public.crm_product_categories(organization_id,name,description,specification_keys,units,icon,display_order,active)
  VALUES(org,btrim(_data->>'name'),nullif(btrim(_data->>'description'),''),keys,selected_units,
    nullif(_data->>'icon',''),coalesce((_data->>'display_order')::integer,0),coalesce((_data->>'active')::boolean,true))
  RETURNING id INTO target;
 ELSE
  UPDATE public.crm_product_categories c SET name=btrim(_data->>'name'),description=nullif(btrim(_data->>'description'),''),
    specification_keys=keys,units=selected_units,icon=nullif(_data->>'icon',''),
    display_order=coalesce((_data->>'display_order')::integer,0),active=coalesce((_data->>'active')::boolean,true)
  WHERE c.id=_id AND c.organization_id=org RETURNING c.id INTO target;
 END IF;
 IF target IS NULL THEN RAISE EXCEPTION 'Category unavailable' USING ERRCODE='42501'; END IF;
 PERFORM private.write_audit(org,'sales.category_configured','product_category',target,NULL,_data);
 RETURN target;
END $$;

CREATE OR REPLACE FUNCTION public.find_lead_duplicates(_phone text, _email text, _exclude_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, name text, company_name text, accessible boolean, match text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p text := NULLIF(regexp_replace(COALESCE(_phone, ''), '[^0-9]', '', 'g'), ''); _e text := NULLIF(lower(trim(COALESCE(_email, ''))), '');
BEGIN
  RETURN QUERY
  SELECT CASE WHEN private.can_view_lead(l.id) THEN l.id END,
    CASE WHEN private.can_view_lead(l.id) THEN l.name ELSE 'A lead you cannot access' END,
    CASE WHEN private.can_view_lead(l.id) THEN l.company_name END,
    private.can_view_lead(l.id),
    CASE WHEN _p IS NOT NULL AND l.phone_normalized = _p THEN 'phone' ELSE 'email' END
  FROM public.leads l
  WHERE l.organization_id = _org AND l.deleted_at IS NULL AND (_exclude_id IS NULL OR l.id <> _exclude_id)
    AND ((_p IS NOT NULL AND length(_p) >= 6 AND l.phone_normalized = _p) OR (_e IS NOT NULL AND lower(l.email) = _e))
  LIMIT 10;
END $$;

-- Deliver location cache invalidation only to people entitled to read the location.
-- These messages carry no subject ID, coordinates or employee details.
CREATE OR REPLACE FUNCTION private.crm_location_ring()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE subject uuid; recipient uuid; event text; org uuid := NEW.organization_id;
BEGIN
  IF TG_TABLE_NAME='profiles' THEN
    subject:=NEW.id;
    event:='consent_changed';
    IF NOT NEW.location_sharing THEN
      DELETE FROM public.crm_latest_locations WHERE user_id=subject;
      DELETE FROM public.crm_tracking_diagnostics WHERE user_id=subject;
    END IF;
    PERFORM realtime.send('{}'::jsonb,event,'crm-location-consent:'||subject::text,true);
  ELSE
    subject:=NEW.user_id;
    event:='location_changed';
  END IF;
  FOR recipient IN
    SELECT DISTINCT p.id FROM public.profiles p
    JOIN public.user_roles role ON role.user_id=p.id AND role.organization_id=org
    JOIN public.profiles employee ON employee.id=subject AND employee.organization_id=org
    LEFT JOIN public.crm_reporting_managers reporting ON reporting.employee_id=employee.id AND reporting.organization_id=org
    WHERE p.organization_id=org AND p.status='active' AND p.id<>subject AND (
      role.role::text IN ('developer','admin') OR (
        role.role::text='manager' AND CASE WHEN reporting.employee_id IS NOT NULL
          THEN reporting.manager_id=p.id
          ELSE EXISTS (SELECT 1 FROM public.team_memberships t
            WHERE t.user_id=p.id AND t.organization_id=org AND t.team_id=employee.primary_team_id AND t.role::text='manager')
        END
      )
    )
  LOOP
    PERFORM realtime.send('{}'::jsonb,event,'crm-location-consent:'||recipient::text,true);
  END LOOP;
  RETURN NEW;
END
$$;
ALTER POLICY crm_location_signals ON realtime.messages USING (
  realtime.topic()='crm-locations:'||(SELECT private.current_org())::text AND (SELECT private.is_org_admin())
);
