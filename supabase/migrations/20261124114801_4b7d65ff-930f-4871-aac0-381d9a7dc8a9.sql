
-- ============ INTERNAL WORKERS (private) ============
CREATE FUNCTION private.apply_owner_change(_lead uuid, _new_owner uuid, _kind public.assignment_kind, _reason public.transfer_reason, _notes text, _request uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE l public.leads; _new_team uuid; _cross boolean; _new_name text; _c record;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead FOR UPDATE;
  SELECT p.primary_team_id, p.full_name INTO _new_team, _new_name FROM public.profiles p WHERE p.id = _new_owner;
  _cross := l.team_id IS DISTINCT FROM _new_team;

  UPDATE public.leads SET owner_id = _new_owner, assigned_by = auth.uid(), assigned_at = now(),
    team_id = CASE WHEN _cross THEN _new_team ELSE team_id END
  WHERE id = _lead;

  INSERT INTO public.lead_assignments (organization_id, lead_id, previous_owner_id, new_owner_id, previous_team_id, new_team_id,
    assigned_by, kind, reason, notes, transfer_request_id)
  VALUES (l.organization_id, _lead, l.owner_id, _new_owner, l.team_id, CASE WHEN _cross THEN _new_team ELSE l.team_id END,
    auth.uid(), _kind, _reason, _notes, _request);

  DELETE FROM public.lead_collaborators WHERE lead_id = _lead AND user_id = _new_owner;

  IF _cross THEN
    FOR _c IN SELECT c.user_id, p.full_name FROM public.lead_collaborators c JOIN public.profiles p ON p.id = c.user_id
              WHERE c.lead_id = _lead AND p.primary_team_id IS DISTINCT FROM _new_team LOOP
      DELETE FROM public.lead_collaborators WHERE lead_id = _lead AND user_id = _c.user_id;
      INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
      VALUES (l.organization_id, _lead, auth.uid(), 'collaborator_change',
        'Collaborator access removed after cross-team transfer: ' || COALESCE(NULLIF(_c.full_name, ''), 'member'),
        jsonb_build_object('action', 'removed', 'user_id', _c.user_id, 'cause', 'cross_team_transfer'));
      PERFORM private.notify(_c.user_id, l.organization_id, 'collaborator_removed', 'Removed from lead: ' || l.name,
        'Access was revoked after the lead moved to another team', NULL, 'lead', _lead);
    END LOOP;
  END IF;

  UPDATE public.tasks SET assigned_to = _new_owner
  WHERE lead_id = _lead AND status IN ('pending','in_progress')
    AND ((l.owner_id IS NOT NULL AND assigned_to = l.owner_id) OR kind <> 'manual');

  INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description, metadata)
  VALUES (l.organization_id, _lead, auth.uid(),
    CASE WHEN l.owner_id IS NULL THEN 'lead_assignment'::public.activity_type ELSE 'lead_transfer'::public.activity_type END,
    CASE WHEN l.owner_id IS NULL THEN 'Assigned to ' ELSE 'Transferred to ' END || COALESCE(NULLIF(_new_name, ''), 'member'),
    jsonb_build_object('previous_owner_id', l.owner_id, 'new_owner_id', _new_owner, 'kind', _kind, 'reason', _reason, 'cross_team', _cross));

  PERFORM private.notify(_new_owner, l.organization_id, 'lead_assigned', 'Lead assigned to you: ' || l.name,
    CASE WHEN _cross THEN 'Moved from another team' END, '/leads/' || _lead, 'lead', _lead);
  IF l.owner_id IS NOT NULL AND l.owner_id <> _new_owner THEN
    PERFORM private.notify(l.owner_id, l.organization_id, 'lead_transferred', 'Lead transferred: ' || l.name,
      'Now owned by ' || COALESCE(NULLIF(_new_name, ''), 'another member'), NULL, 'lead', _lead);
  END IF;
  IF _cross AND _new_team IS NOT NULL THEN
    PERFORM private.notify_team_managers(_new_team, l.organization_id, 'lead_transferred', 'Lead moved into your team: ' || l.name,
      NULL, '/leads/' || _lead, 'lead', _lead);
  END IF;

  PERFORM private.write_audit(l.organization_id,
    CASE WHEN l.owner_id IS NULL THEN 'lead.assigned' ELSE 'lead.transferred' END, 'lead', _lead,
    jsonb_build_object('owner_id', l.owner_id, 'team_id', l.team_id),
    jsonb_build_object('owner_id', _new_owner, 'team_id', CASE WHEN _cross THEN _new_team ELSE l.team_id END,
      'kind', _kind, 'reason', _reason, 'notes', _notes, 'transfer_request_id', _request));
END $$;

CREATE FUNCTION private.assert_eligible_owner(_user uuid, _org uuid) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND p.organization_id = _org
                 AND p.status = 'active' AND p.primary_team_id IS NOT NULL) THEN
    RAISE EXCEPTION 'The selected person is not an active member with a primary team' USING ERRCODE = '22023';
  END IF;
END $$;

CREATE FUNCTION private.require_active() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.current_org();
BEGIN
  IF _org IS NULL THEN RAISE EXCEPTION 'Your account is not active' USING ERRCODE = '42501'; END IF;
  RETURN _org;
END $$;

-- ============ MEMBER MANAGEMENT ============
CREATE FUNCTION public.approve_member(_user_id uuid, _role public.app_role, _team_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p public.profiles; _grant_owner boolean;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can approve registrations' USING ERRCODE = '42501'; END IF;
  IF _user_id = auth.uid() THEN RAISE EXCEPTION 'You cannot approve your own registration' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _p FROM public.profiles WHERE id = _user_id AND organization_id = _org FOR UPDATE;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'Registration not found' USING ERRCODE = '22023'; END IF;
  IF _p.status <> 'pending_approval' THEN RAISE EXCEPTION 'Only verified registrations awaiting approval can be approved' USING ERRCODE = '22023'; END IF;
  SELECT s.admins_can_grant_owner INTO _grant_owner FROM public.organization_settings s WHERE s.organization_id = _org;
  IF _role = 'owner' AND NOT (private.is_owner() OR COALESCE(_grant_owner, false)) THEN
    RAISE EXCEPTION 'Only the Owner can grant the Owner role' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.organization_id = _org AND t.is_active) THEN
    RAISE EXCEPTION 'Choose an active team' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles SET status = 'active', approved_by = auth.uid(), approved_at = now(), rejection_reason = NULL WHERE id = _user_id;
  INSERT INTO public.user_roles (user_id, organization_id, role) VALUES (_user_id, _org, _role)
  ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
  UPDATE public.team_memberships SET is_primary = false WHERE user_id = _user_id AND is_primary;
  INSERT INTO public.team_memberships (organization_id, team_id, user_id, role, is_primary)
  VALUES (_org, _team_id, _user_id, CASE WHEN _role = 'manager' THEN 'manager'::public.team_member_role ELSE 'member'::public.team_member_role END, true)
  ON CONFLICT (team_id, user_id) DO UPDATE SET is_primary = true, role = EXCLUDED.role;

  PERFORM private.notify(_user_id, _org, 'registration_approved', 'Your account has been approved', 'Welcome to SIMEX CRM', '/map', 'profile', _user_id);
  PERFORM private.write_audit(_org, 'member.approved', 'profile', _user_id, jsonb_build_object('status', _p.status),
    jsonb_build_object('status', 'active', 'role', _role, 'team_id', _team_id));
END $$;

CREATE FUNCTION public.reject_member(_user_id uuid, _reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p public.profiles;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can reject registrations' USING ERRCODE = '42501'; END IF;
  IF _user_id = auth.uid() THEN RAISE EXCEPTION 'You cannot review your own registration' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _p FROM public.profiles WHERE id = _user_id AND organization_id = _org FOR UPDATE;
  IF _p.id IS NULL OR _p.status NOT IN ('pending_approval','pending_verification') THEN
    RAISE EXCEPTION 'Registration not found or already reviewed' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET status = 'rejected', rejection_reason = NULLIF(trim(COALESCE(_reason, '')), '') WHERE id = _user_id;
  PERFORM private.notify(_user_id, _org, 'registration_rejected', 'Your registration was not approved', _reason, NULL, 'profile', _user_id);
  PERFORM private.write_audit(_org, 'member.rejected', 'profile', _user_id, jsonb_build_object('status', _p.status),
    jsonb_build_object('status', 'rejected', 'reason', _reason));
END $$;

CREATE FUNCTION public.set_member_role(_user_id uuid, _role public.app_role)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _old public.app_role; _grant_owner boolean;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can change roles' USING ERRCODE = '42501'; END IF;
  IF _user_id = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own role' USING ERRCODE = '42501'; END IF;
  SELECT r.role INTO _old FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
  WHERE r.user_id = _user_id AND p.organization_id = _org;
  IF _old IS NULL THEN RAISE EXCEPTION 'Member not found' USING ERRCODE = '22023'; END IF;
  IF _old = _role THEN RETURN; END IF;
  SELECT s.admins_can_grant_owner INTO _grant_owner FROM public.organization_settings s WHERE s.organization_id = _org;
  IF (_old = 'owner' OR _role = 'owner') AND NOT private.is_owner() AND NOT (_role = 'owner' AND COALESCE(_grant_owner, false)) THEN
    RAISE EXCEPTION 'Only the Owner can grant or remove the Owner role' USING ERRCODE = '42501';
  END IF;
  IF _old = 'owner' AND (SELECT count(*) FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                         WHERE r.organization_id = _org AND r.role = 'owner' AND p.status = 'active') <= 1 THEN
    RAISE EXCEPTION 'The organization must keep at least one active Owner' USING ERRCODE = '22023';
  END IF;
  UPDATE public.user_roles SET role = _role WHERE user_id = _user_id;
  IF _role = 'manager' THEN
    UPDATE public.team_memberships SET role = 'manager' WHERE user_id = _user_id AND is_primary;
  ELSE
    UPDATE public.team_memberships SET role = 'member' WHERE user_id = _user_id AND role = 'manager';
    DELETE FROM public.team_memberships WHERE user_id = _user_id AND NOT is_primary;
  END IF;
  PERFORM private.notify(_user_id, _org, 'role_changed', 'Your role changed to ' || initcap(_role::text), NULL, NULL, 'profile', _user_id);
  PERFORM private.write_audit(_org, 'member.role_changed', 'profile', _user_id, jsonb_build_object('role', _old), jsonb_build_object('role', _role));
END $$;

CREATE FUNCTION public.set_member_status(_user_id uuid, _status public.account_status)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p public.profiles; _target_role public.app_role;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can change account status' USING ERRCODE = '42501'; END IF;
  IF _user_id = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own account status' USING ERRCODE = '42501'; END IF;
  IF _status NOT IN ('active','suspended','deactivated') THEN RAISE EXCEPTION 'Unsupported status' USING ERRCODE = '22023'; END IF;
  SELECT * INTO _p FROM public.profiles WHERE id = _user_id AND organization_id = _org FOR UPDATE;
  IF _p.id IS NULL OR _p.status NOT IN ('active','suspended','deactivated') THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO _target_role FROM public.user_roles WHERE user_id = _user_id;
  IF _target_role = 'owner' AND NOT private.is_owner() THEN
    RAISE EXCEPTION 'Only the Owner can change another Owner''s status' USING ERRCODE = '42501';
  END IF;
  IF _status = 'active' AND _p.primary_team_id IS NULL THEN
    RAISE EXCEPTION 'Assign a primary team before reactivating this member' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET status = _status,
    location_sharing = CASE WHEN _status = 'active' THEN location_sharing ELSE false END
  WHERE id = _user_id;
  PERFORM private.write_audit(_org, 'member.' || CASE _status WHEN 'active' THEN 'reactivated' ELSE _status::text END,
    'profile', _user_id, jsonb_build_object('status', _p.status), jsonb_build_object('status', _status));
END $$;

CREATE FUNCTION public.set_member_primary_team(_user_id uuid, _team_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p public.profiles; _role public.app_role;
BEGIN
  SELECT * INTO _p FROM public.profiles WHERE id = _user_id AND organization_id = _org FOR UPDATE;
  IF _p.id IS NULL THEN RAISE EXCEPTION 'Member not found' USING ERRCODE = '22023'; END IF;
  SELECT role INTO _role FROM public.user_roles WHERE user_id = _user_id;
  IF NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.organization_id = _org AND t.is_active) THEN
    RAISE EXCEPTION 'Choose an active team' USING ERRCODE = '22023';
  END IF;
  IF NOT (private.is_org_admin()
          OR (_user_id <> auth.uid() AND _role = 'employee' AND private.manages_team(_team_id)
              AND (_p.primary_team_id IS NULL OR private.manages_team(_p.primary_team_id)))) THEN
    RAISE EXCEPTION 'You are not allowed to move this member to that team' USING ERRCODE = '42501';
  END IF;
  IF _p.primary_team_id = _team_id THEN RETURN; END IF;
  DELETE FROM public.team_memberships WHERE user_id = _user_id AND is_primary AND role = 'member';
  UPDATE public.team_memberships SET is_primary = false WHERE user_id = _user_id AND is_primary;
  INSERT INTO public.team_memberships (organization_id, team_id, user_id, role, is_primary)
  VALUES (_org, _team_id, _user_id, CASE WHEN _role = 'manager' THEN 'manager'::public.team_member_role ELSE 'member'::public.team_member_role END, true)
  ON CONFLICT (team_id, user_id) DO UPDATE SET is_primary = true;
  PERFORM private.notify(_user_id, _org, 'team_changed', 'Your primary team changed', NULL, NULL, 'team', _team_id);
  PERFORM private.write_audit(_org, 'member.team_changed', 'profile', _user_id,
    jsonb_build_object('primary_team_id', _p.primary_team_id), jsonb_build_object('primary_team_id', _team_id));
END $$;

CREATE FUNCTION public.add_team_manager(_team_id uuid, _user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active();
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can assign team managers' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
                 WHERE r.user_id = _user_id AND p.organization_id = _org AND p.status = 'active' AND r.role = 'manager') THEN
    RAISE EXCEPTION 'Only active members with the Manager role can manage a team' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = _team_id AND t.organization_id = _org) THEN
    RAISE EXCEPTION 'Team not found' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.team_memberships (organization_id, team_id, user_id, role, is_primary)
  VALUES (_org, _team_id, _user_id, 'manager', NOT EXISTS (SELECT 1 FROM public.team_memberships WHERE user_id = _user_id AND is_primary))
  ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'manager';
  PERFORM private.notify(_user_id, _org, 'team_manager', 'You now manage a team', NULL, '/teams', 'team', _team_id);
  PERFORM private.write_audit(_org, 'team.manager_added', 'team', _team_id, NULL, jsonb_build_object('user_id', _user_id));
END $$;

CREATE FUNCTION public.remove_team_manager(_team_id uuid, _user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _m public.team_memberships;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can change team managers' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _m FROM public.team_memberships WHERE team_id = _team_id AND user_id = _user_id AND organization_id = _org;
  IF _m.id IS NULL OR _m.role <> 'manager' THEN RAISE EXCEPTION 'This person does not manage that team' USING ERRCODE = '22023'; END IF;
  IF _m.is_primary THEN
    UPDATE public.team_memberships SET role = 'member' WHERE id = _m.id;
  ELSE
    DELETE FROM public.team_memberships WHERE id = _m.id;
  END IF;
  PERFORM private.write_audit(_org, 'team.manager_removed', 'team', _team_id, jsonb_build_object('user_id', _user_id), NULL);
END $$;

CREATE FUNCTION public.reassign_member_leads(_from_user uuid, _to_user uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _lead uuid; _n integer := 0; _to_team uuid;
BEGIN
  IF NOT (private.is_org_admin() OR private.manages_user(_from_user)) THEN
    RAISE EXCEPTION 'You are not allowed to reassign this member''s leads' USING ERRCODE = '42501';
  END IF;
  IF _from_user = _to_user THEN RAISE EXCEPTION 'Choose a different member' USING ERRCODE = '22023'; END IF;
  PERFORM private.assert_eligible_owner(_to_user, _org);
  SELECT primary_team_id INTO _to_team FROM public.profiles WHERE id = _to_user;
  IF NOT private.is_org_admin() AND NOT private.manages_team(_to_team) THEN
    RAISE EXCEPTION 'Managers can only reassign leads within teams they manage' USING ERRCODE = '42501';
  END IF;
  FOR _lead IN SELECT id FROM public.leads WHERE owner_id = _from_user AND organization_id = _org AND deleted_at IS NULL LOOP
    PERFORM private.apply_owner_change(_lead, _to_user, 'offboarding', 'employee_departure', 'Reassigned during offboarding', NULL);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

-- ============ LEAD OWNERSHIP ============
CREATE FUNCTION public.transfer_lead(_lead_id uuid, _new_owner_id uuid, _reason public.transfer_reason DEFAULT NULL, _notes text DEFAULT NULL)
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
    IF NOT private.manages_team(l.team_id) THEN
      RAISE EXCEPTION 'You are not allowed to assign this lead. Submit a transfer request instead.' USING ERRCODE = '42501';
    END IF;
    IF _cross THEN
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

CREATE FUNCTION public.request_lead_transfer(_lead_id uuid, _to_owner_id uuid, _reason public.transfer_reason, _notes text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _to_team uuid; _cross boolean; _id uuid;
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
  IF _cross OR l.team_id IS NULL THEN
    PERFORM private.notify_admins(_org, 'transfer_requested', 'Cross-team transfer request: ' || l.name, NULL, '/leads/' || _lead_id, 'transfer_request', _id);
  ELSE
    PERFORM private.notify_team_managers(l.team_id, _org, 'transfer_requested', 'Transfer request: ' || l.name, NULL, '/leads/' || _lead_id, 'transfer_request', _id);
    IF NOT EXISTS (SELECT 1 FROM public.team_memberships tm JOIN public.user_roles r ON r.user_id = tm.user_id
                   WHERE tm.team_id = l.team_id AND tm.role = 'manager' AND r.role = 'manager') THEN
      PERFORM private.notify_admins(_org, 'transfer_requested', 'Transfer request: ' || l.name, NULL, '/leads/' || _lead_id, 'transfer_request', _id);
    END IF;
  END IF;
  PERFORM private.write_audit(_org, 'lead.transfer_requested', 'lead', _lead_id, NULL,
    jsonb_build_object('request_id', _id, 'to_owner_id', _to_owner_id, 'cross_team', _cross, 'reason', _reason));
  RETURN _id;
END $$;

CREATE FUNCTION public.review_lead_transfer(_request_id uuid, _approve boolean, _notes text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); r public.lead_transfer_requests; l public.leads; _new_team uuid; _cross boolean;
BEGIN
  SELECT * INTO r FROM public.lead_transfer_requests WHERE id = _request_id AND organization_id = _org FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'pending' THEN RAISE EXCEPTION 'Transfer request not found or already reviewed' USING ERRCODE = '22023'; END IF;
  SELECT * INTO l FROM public.leads WHERE id = r.lead_id;
  SELECT primary_team_id INTO _new_team FROM public.profiles WHERE id = r.to_owner_id;
  _cross := l.team_id IS DISTINCT FROM _new_team;
  IF _cross OR r.is_cross_team THEN
    IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only owners and admins can review cross-team transfers' USING ERRCODE = '42501'; END IF;
  ELSIF NOT (private.is_org_admin() OR private.manages_team(l.team_id)) THEN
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

CREATE FUNCTION public.cancel_lead_transfer(_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active();
BEGIN
  UPDATE public.lead_transfer_requests SET status = 'cancelled', reviewed_at = now(), reviewed_by = auth.uid()
  WHERE id = _request_id AND organization_id = _org AND status = 'pending' AND requested_by = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Only the requester can cancel a pending request' USING ERRCODE = '42501'; END IF;
END $$;

CREATE FUNCTION public.add_lead_collaborator(_lead_id uuid, _user_id uuid, _role public.collaborator_role)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _name text; _team uuid;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.manages_team(l.team_id) OR l.owner_id = auth.uid()) THEN
    RAISE EXCEPTION 'Only the lead owner, team manager or an administrator can manage collaborators' USING ERRCODE = '42501';
  END IF;
  IF _user_id = l.owner_id THEN RAISE EXCEPTION 'The primary owner already has full access' USING ERRCODE = '22023'; END IF;
  SELECT full_name, primary_team_id INTO _name, _team FROM public.profiles
  WHERE id = _user_id AND organization_id = _org AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'The selected person is not an active member' USING ERRCODE = '22023'; END IF;
  IF _team IS DISTINCT FROM l.team_id THEN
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

CREATE FUNCTION public.remove_lead_collaborator(_lead_id uuid, _user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _name text;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.manages_team(l.team_id) OR l.owner_id = auth.uid() OR _user_id = auth.uid()) THEN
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

-- ============ LEAD STATUS WORKFLOW ============
CREATE FUNCTION public.change_lead_status(_lead_id uuid, _status public.lead_status, _lost_reason public.lost_reason DEFAULT NULL,
  _notes text DEFAULT NULL, _follow_up_at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads; _assignee uuid; _due timestamptz; _note text := NULLIF(trim(COALESCE(_notes, '')), '');
BEGIN
  IF NOT private.can_edit_lead(_lead_id) THEN RAISE EXCEPTION 'You are not allowed to change this lead''s status' USING ERRCODE = '42501'; END IF;
  SELECT * INTO l FROM public.leads WHERE id = _lead_id FOR UPDATE;
  IF l.status = _status THEN RAISE EXCEPTION 'The lead already has this status' USING ERRCODE = '22023'; END IF;
  IF l.status IN ('won','lost') AND NOT (private.is_org_admin() OR private.manages_team(l.team_id)) THEN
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

CREATE FUNCTION public.soft_delete_lead(_lead_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); l public.leads;
BEGIN
  SELECT * INTO l FROM public.leads WHERE id = _lead_id AND organization_id = _org AND deleted_at IS NULL;
  IF l.id IS NULL THEN RAISE EXCEPTION 'Lead not found' USING ERRCODE = '22023'; END IF;
  IF NOT (private.is_org_admin() OR private.manages_team(l.team_id)) THEN
    RAISE EXCEPTION 'Only a manager or administrator can delete leads' USING ERRCODE = '42501';
  END IF;
  UPDATE public.leads SET deleted_at = now(), deleted_by = auth.uid() WHERE id = _lead_id;
  UPDATE public.tasks SET status = 'cancelled' WHERE lead_id = _lead_id AND status IN ('pending','in_progress');
  UPDATE public.lead_transfer_requests SET status = 'cancelled', reviewed_at = now() WHERE lead_id = _lead_id AND status = 'pending';
  PERFORM private.write_audit(_org, 'lead.deleted', 'lead', _lead_id, jsonb_build_object('name', l.name), NULL);
END $$;

CREATE FUNCTION public.find_lead_duplicates(_phone text, _email text, _exclude_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, name text, company_name text, accessible boolean, match text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _p text := NULLIF(regexp_replace(COALESCE(_phone, ''), '[^0-9]', '', 'g'), ''); _e text := NULLIF(lower(trim(COALESCE(_email, ''))), '');
BEGIN
  RETURN QUERY
  SELECT l.id,
    CASE WHEN private.can_view_lead(l.id) THEN l.name ELSE 'A lead you cannot access' END,
    CASE WHEN private.can_view_lead(l.id) THEN l.company_name END,
    private.can_view_lead(l.id),
    CASE WHEN _p IS NOT NULL AND l.phone_normalized = _p THEN 'phone' ELSE 'email' END
  FROM public.leads l
  WHERE l.organization_id = _org AND l.deleted_at IS NULL AND (_exclude_id IS NULL OR l.id <> _exclude_id)
    AND ((_p IS NOT NULL AND length(_p) >= 6 AND l.phone_normalized = _p) OR (_e IS NOT NULL AND lower(l.email) = _e))
  LIMIT 10;
END $$;

CREATE FUNCTION public.my_lead_access(_lead_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.lead_access(_lead_id)
$$;

-- ============ TERRITORIES ============
CREATE FUNCTION private.geom_from_geojson(_geojson jsonb) RETURNS extensions.geometry LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE _g extensions.geometry; _src jsonb := _geojson;
BEGIN
  IF _src ? 'geometry' THEN _src := _src -> 'geometry'; END IF;
  _g := extensions.ST_SetSRID(extensions.ST_GeomFromGeoJSON(_src::text), 4326);
  IF extensions.GeometryType(_g) <> 'POLYGON' THEN RAISE EXCEPTION 'Territory boundary must be a single polygon' USING ERRCODE = '22023'; END IF;
  IF NOT extensions.ST_IsValid(_g) THEN RAISE EXCEPTION 'Territory boundary is not a valid polygon (edges may cross)' USING ERRCODE = '22023'; END IF;
  RETURN _g;
END $$;

CREATE FUNCTION public.save_territory(_id uuid, _name text, _description text, _team_id uuid, _assigned_to uuid, _color text,
  _status public.territory_status, _geojson jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _old public.territories; _g extensions.geometry; _new_id uuid; _assignee_team uuid;
BEGIN
  IF _id IS NOT NULL THEN
    SELECT * INTO _old FROM public.territories WHERE id = _id AND organization_id = _org FOR UPDATE;
    IF _old.id IS NULL THEN RAISE EXCEPTION 'Territory not found' USING ERRCODE = '22023'; END IF;
    IF NOT private.can_manage_team(_old.team_id) THEN RAISE EXCEPTION 'You cannot edit this territory' USING ERRCODE = '42501'; END IF;
  END IF;
  IF NOT private.is_org_admin() AND (_team_id IS NULL OR NOT private.manages_team(_team_id)) THEN
    RAISE EXCEPTION 'Managers can only save territories for teams they manage' USING ERRCODE = '42501';
  END IF;
  IF _team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id = _team_id AND organization_id = _org) THEN
    RAISE EXCEPTION 'Team not found' USING ERRCODE = '22023';
  END IF;
  IF _assigned_to IS NOT NULL THEN
    SELECT primary_team_id INTO _assignee_team FROM public.profiles WHERE id = _assigned_to AND organization_id = _org AND status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Assigned employee is not an active member' USING ERRCODE = '22023'; END IF;
    IF _team_id IS NOT NULL AND _assignee_team IS DISTINCT FROM _team_id THEN
      RAISE EXCEPTION 'The assigned employee must belong to the territory''s team' USING ERRCODE = '22023';
    END IF;
  END IF;
  _g := private.geom_from_geojson(_geojson);

  IF _id IS NULL THEN
    INSERT INTO public.territories (organization_id, name, description, team_id, assigned_to, boundary, boundary_geojson, area_sq_km, color, status, created_by)
    VALUES (_org, trim(_name), NULLIF(trim(COALESCE(_description, '')), ''), _team_id, _assigned_to, _g, extensions.ST_AsGeoJSON(_g, 7)::jsonb,
      extensions.ST_Area(_g::extensions.geography) / 1000000.0, COALESCE(NULLIF(_color, ''), '#2563eb'), COALESCE(_status, 'active'), auth.uid())
    RETURNING id INTO _new_id;
    PERFORM private.write_audit(_org, 'territory.created', 'territory', _new_id, NULL,
      jsonb_build_object('name', _name, 'team_id', _team_id, 'assigned_to', _assigned_to));
  ELSE
    UPDATE public.territories SET name = trim(_name), description = NULLIF(trim(COALESCE(_description, '')), ''), team_id = _team_id,
      assigned_to = _assigned_to, boundary = _g, boundary_geojson = extensions.ST_AsGeoJSON(_g, 7)::jsonb,
      area_sq_km = extensions.ST_Area(_g::extensions.geography) / 1000000.0, color = COALESCE(NULLIF(_color, ''), color), status = COALESCE(_status, status)
    WHERE id = _id;
    _new_id := _id;
    PERFORM private.write_audit(_org, 'territory.updated', 'territory', _id,
      jsonb_build_object('name', _old.name, 'team_id', _old.team_id, 'assigned_to', _old.assigned_to, 'status', _old.status, 'boundary', _old.boundary_geojson),
      jsonb_build_object('name', _name, 'team_id', _team_id, 'assigned_to', _assigned_to, 'status', _status, 'boundary', extensions.ST_AsGeoJSON(_g, 7)::jsonb));
  END IF;

  IF _id IS NULL OR _old.team_id IS DISTINCT FROM _team_id OR _old.assigned_to IS DISTINCT FROM _assigned_to THEN
    INSERT INTO public.territory_assignments (organization_id, territory_id, team_id, assigned_to, assigned_by)
    VALUES (_org, _new_id, _team_id, _assigned_to, auth.uid());
    IF _assigned_to IS NOT NULL AND (_id IS NULL OR _old.assigned_to IS DISTINCT FROM _assigned_to) THEN
      PERFORM private.notify(_assigned_to, _org, 'territory_assigned', 'Territory assigned to you: ' || _name, NULL, '/territories', 'territory', _new_id);
    END IF;
    IF _id IS NOT NULL THEN
      PERFORM private.write_audit(_org, 'territory.assigned', 'territory', _new_id,
        jsonb_build_object('team_id', _old.team_id, 'assigned_to', _old.assigned_to), jsonb_build_object('team_id', _team_id, 'assigned_to', _assigned_to));
    END IF;
  END IF;

  -- Territory ownership never changes lead ownership: only the territory label of leads is recalculated
  UPDATE public.leads l SET territory_id = private.territory_for_point(l.organization_id, l.location)
  WHERE l.organization_id = _org AND l.location IS NOT NULL
    AND (l.territory_id = _new_id OR extensions.ST_Intersects(l.location, _g) OR (_old.id IS NOT NULL AND extensions.ST_Intersects(l.location, _old.boundary)));
  RETURN _new_id;
END $$;

CREATE FUNCTION public.delete_territory(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _t public.territories;
BEGIN
  SELECT * INTO _t FROM public.territories WHERE id = _id AND organization_id = _org;
  IF _t.id IS NULL THEN RAISE EXCEPTION 'Territory not found' USING ERRCODE = '22023'; END IF;
  IF NOT private.can_manage_team(_t.team_id) OR (_t.team_id IS NULL AND NOT private.is_org_admin()) THEN
    RAISE EXCEPTION 'You cannot delete this territory' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.territories WHERE id = _id;
  UPDATE public.leads l SET territory_id = private.territory_for_point(l.organization_id, l.location)
  WHERE l.organization_id = _org AND l.location IS NOT NULL AND extensions.ST_Intersects(l.location, _t.boundary);
  PERFORM private.write_audit(_org, 'territory.deleted', 'territory', _id, jsonb_build_object('name', _t.name, 'boundary', _t.boundary_geojson), NULL);
END $$;

CREATE FUNCTION public.check_territory_overlaps(_geojson jsonb, _exclude_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, name text, overlap_sq_km double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _g extensions.geometry;
BEGIN
  IF NOT (private.is_org_admin() OR EXISTS (SELECT 1 FROM private.managed_team_ids())) THEN
    RAISE EXCEPTION 'Only managers and administrators can manage territories' USING ERRCODE = '42501';
  END IF;
  _g := private.geom_from_geojson(_geojson);
  RETURN QUERY
  SELECT t.id, t.name, extensions.ST_Area(extensions.ST_Intersection(t.boundary, _g)::extensions.geography) / 1000000.0
  FROM public.territories t
  WHERE t.organization_id = _org AND t.status = 'active' AND (_exclude_id IS NULL OR t.id <> _exclude_id)
    AND extensions.ST_Intersects(t.boundary, _g) AND NOT extensions.ST_Touches(t.boundary, _g);
END $$;

-- ============ REPORTING (security invoker: row-level security defines scope) ============
CREATE FUNCTION public.get_report_summary(_team_id uuid DEFAULT NULL, _since timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH l AS (
    SELECT * FROM public.leads
    WHERE deleted_at IS NULL AND (_team_id IS NULL OR team_id = _team_id) AND (_since IS NULL OR created_at >= _since)
  ),
  t AS (
    SELECT tk.* FROM public.tasks tk
    WHERE (_team_id IS NULL OR tk.lead_id IN (SELECT id FROM l)
           OR tk.assigned_to IN (SELECT p.id FROM public.profiles p WHERE p.primary_team_id = _team_id))
      AND (_since IS NULL OR tk.created_at >= _since)
  ),
  a AS (
    SELECT la.* FROM public.lead_activities la
    WHERE la.lead_id IN (SELECT id FROM l) AND (_since IS NULL OR la.occurred_at >= _since)
  ),
  emp AS (
    SELECT p.id FROM public.profiles p
    WHERE p.status = 'active' AND (_team_id IS NULL OR p.primary_team_id = _team_id)
      AND (private.is_org_admin() OR p.id = auth.uid() OR p.primary_team_id IN (SELECT private.managed_team_ids()))
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM l),
    'assigned', (SELECT count(*) FROM l WHERE owner_id IS NOT NULL),
    'unassigned', (SELECT count(*) FROM l WHERE owner_id IS NULL),
    'new', (SELECT count(*) FROM l WHERE status = 'new'),
    'qualified', (SELECT count(*) FROM l WHERE status = 'qualified'),
    'won', (SELECT count(*) FROM l WHERE status = 'won'),
    'lost', (SELECT count(*) FROM l WHERE status = 'lost'),
    'pipeline_value', (SELECT COALESCE(sum(estimated_value), 0) FROM l WHERE status NOT IN ('won','lost')),
    'won_value', (SELECT COALESCE(sum(estimated_value), 0) FROM l WHERE status = 'won'),
    'active_employees', (SELECT count(*) FROM emp),
    'tasks_completed', (SELECT count(*) FROM t WHERE status = 'completed'),
    'tasks_overdue', (SELECT count(*) FROM t WHERE status IN ('pending','in_progress') AND due_at < now()),
    'visits_completed', (SELECT count(*) FROM a WHERE type = 'visit') + (SELECT count(*) FROM t WHERE kind = 'site_visit' AND status = 'completed'),
    'by_status', (SELECT COALESCE(jsonb_agg(jsonb_build_object('status', s, 'count', c) ORDER BY s), '[]'::jsonb)
                  FROM (SELECT status AS s, count(*) AS c FROM l GROUP BY status) x),
    'by_priority', (SELECT COALESCE(jsonb_agg(jsonb_build_object('priority', s, 'count', c) ORDER BY s), '[]'::jsonb)
                    FROM (SELECT priority AS s, count(*) AS c FROM l GROUP BY priority) x),
    'by_team', (SELECT COALESCE(jsonb_agg(jsonb_build_object('team_id', x.team_id, 'team', COALESCE(tm.name, 'No team'), 'count', x.c, 'won', x.w, 'lost', x.lo) ORDER BY x.c DESC), '[]'::jsonb)
                FROM (SELECT team_id, count(*) AS c, count(*) FILTER (WHERE status = 'won') AS w, count(*) FILTER (WHERE status = 'lost') AS lo FROM l GROUP BY team_id) x
                LEFT JOIN public.teams tm ON tm.id = x.team_id),
    'by_employee', (SELECT COALESCE(jsonb_agg(jsonb_build_object('user_id', x.owner_id, 'name', COALESCE(NULLIF(p.full_name, ''), p.email, 'Unassigned'), 'count', x.c, 'won', x.w, 'lost', x.lo) ORDER BY x.c DESC), '[]'::jsonb)
                    FROM (SELECT owner_id, count(*) AS c, count(*) FILTER (WHERE status = 'won') AS w, count(*) FILTER (WHERE status = 'lost') AS lo FROM l GROUP BY owner_id) x
                    LEFT JOIN public.profiles p ON p.id = x.owner_id),
    'recent_activities', (SELECT COALESCE(jsonb_agg(r ORDER BY r.occurred_at DESC), '[]'::jsonb) FROM (
        SELECT a.id, a.type, a.description, a.occurred_at, a.lead_id, ld.name AS lead_name, COALESCE(NULLIF(p.full_name, ''), p.email) AS user_name
        FROM a JOIN l ld ON ld.id = a.lead_id LEFT JOIN public.profiles p ON p.id = a.user_id
        ORDER BY a.occurred_at DESC LIMIT 12) r)
  )
$$;

CREATE FUNCTION public.get_member_stats()
RETURNS TABLE (user_id uuid, open_leads bigint, won_leads bigint, open_tasks bigint, overdue_tasks bigint, last_activity_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT p.id,
    (SELECT count(*) FROM public.leads l WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status NOT IN ('won','lost')),
    (SELECT count(*) FROM public.leads l WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status = 'won'),
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to = p.id AND t.status IN ('pending','in_progress')),
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to = p.id AND t.status IN ('pending','in_progress') AND t.due_at < now()),
    (SELECT max(a.occurred_at) FROM public.lead_activities a WHERE a.user_id = p.id)
  FROM public.profiles p
  WHERE p.status IN ('active','suspended','deactivated')
$$;

CREATE FUNCTION public.get_latest_locations()
RETURNS TABLE (user_id uuid, latitude double precision, longitude double precision, accuracy_m double precision, recorded_at timestamptz, is_sharing boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT DISTINCT ON (e.user_id) e.user_id, e.latitude, e.longitude, e.accuracy_m, e.recorded_at, p.location_sharing
  FROM public.employee_locations e JOIN public.profiles p ON p.id = e.user_id
  WHERE e.recorded_at > now() - interval '7 days'
  ORDER BY e.user_id, e.recorded_at DESC
$$;

-- ============ SCHEDULED REMINDERS ============
CREATE FUNCTION private.run_reminders() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT t.id, t.organization_id, t.assigned_to, t.title FROM public.tasks t
           WHERE t.status IN ('pending','in_progress') AND t.due_at < now() AND t.overdue_notified_at IS NULL AND t.assigned_to IS NOT NULL LOOP
    INSERT INTO public.notifications (organization_id, user_id, type, title, link, entity_type, entity_id)
    VALUES (r.organization_id, r.assigned_to, 'task_overdue', 'Task overdue: ' || r.title, '/tasks', 'task', r.id);
    UPDATE public.tasks SET overdue_notified_at = now() WHERE id = r.id;
  END LOOP;
  FOR r IN SELECT l.id, l.organization_id, COALESCE(l.owner_id, l.created_by) AS uid, l.name, l.next_follow_up_at FROM public.leads l
           WHERE l.deleted_at IS NULL AND l.status NOT IN ('won','lost') AND l.next_follow_up_at BETWEEN now() AND now() + interval '24 hours'
             AND l.follow_up_notified_for IS DISTINCT FROM l.next_follow_up_at AND COALESCE(l.owner_id, l.created_by) IS NOT NULL LOOP
    INSERT INTO public.notifications (organization_id, user_id, type, title, body, link, entity_type, entity_id)
    VALUES (r.organization_id, r.uid, 'follow_up_due', 'Follow-up due soon: ' || r.name,
      'Scheduled for ' || to_char(r.next_follow_up_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', '/leads/' || r.id, 'lead', r.id);
    UPDATE public.leads SET follow_up_notified_for = r.next_follow_up_at WHERE id = r.id;
  END LOOP;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_cron;
SELECT cron.schedule('simex-reminders', '0 * * * *', 'SELECT private.run_reminders()');

-- ============ OWNER BOOTSTRAP (SQL editor only) ============
CREATE FUNCTION private.bootstrap_owner(_email text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _uid uuid; _org uuid; _team uuid; _confirmed timestamptz;
BEGIN
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'owner') THEN
    RAISE EXCEPTION 'An Owner already exists. Use the Member Management page to change roles.';
  END IF;
  SELECT u.id, u.email_confirmed_at INTO _uid, _confirmed FROM auth.users u WHERE lower(u.email) = lower(trim(_email));
  IF _uid IS NULL THEN RAISE EXCEPTION 'No registered user with email %', _email; END IF;
  IF _confirmed IS NULL THEN RAISE EXCEPTION 'Verify this email address before promoting it to Owner'; END IF;
  SELECT organization_id INTO _org FROM public.profiles WHERE id = _uid;
  SELECT id INTO _team FROM public.teams WHERE organization_id = _org ORDER BY created_at LIMIT 1;
  UPDATE public.profiles SET status = 'active', approved_at = now(), email_verified_at = COALESCE(email_verified_at, _confirmed) WHERE id = _uid;
  INSERT INTO public.user_roles (user_id, organization_id, role) VALUES (_uid, _org, 'owner')
  ON CONFLICT (user_id) DO UPDATE SET role = 'owner';
  INSERT INTO public.team_memberships (organization_id, team_id, user_id, role, is_primary) VALUES (_org, _team, _uid, 'member', true)
  ON CONFLICT (team_id, user_id) DO UPDATE SET is_primary = true;
  INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, new_values)
  VALUES (_org, NULL, 'member.owner_bootstrapped', 'profile', _uid, jsonb_build_object('email', _email));
  RETURN 'Owner provisioned: ' || _email;
END $$;

-- ============ REALTIME ============
ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;

-- ============ FUNCTION PRIVILEGES ============
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- Helpers used by row-level security and invoker triggers
GRANT EXECUTE ON FUNCTION private.current_org(), private.my_role(), private.is_org_admin(), private.is_owner(),
  private.managed_team_ids(), private.manages_team(uuid), private.can_manage_team(uuid), private.manages_user(uuid),
  private.my_collaborations(), private.lead_access(uuid), private.can_view_lead(uuid), private.can_edit_lead(uuid),
  private.can_contribute_lead(uuid), private.is_sharing_location(), private.territory_for_point(uuid, extensions.geometry)
  TO authenticated;

-- App actions callable by signed-in users (each validates the caller)
GRANT EXECUTE ON FUNCTION public.approve_member(uuid, public.app_role, uuid), public.reject_member(uuid, text),
  public.set_member_role(uuid, public.app_role), public.set_member_status(uuid, public.account_status),
  public.set_member_primary_team(uuid, uuid), public.add_team_manager(uuid, uuid), public.remove_team_manager(uuid, uuid),
  public.reassign_member_leads(uuid, uuid), public.transfer_lead(uuid, uuid, public.transfer_reason, text),
  public.request_lead_transfer(uuid, uuid, public.transfer_reason, text), public.review_lead_transfer(uuid, boolean, text),
  public.cancel_lead_transfer(uuid), public.add_lead_collaborator(uuid, uuid, public.collaborator_role),
  public.remove_lead_collaborator(uuid, uuid), public.change_lead_status(uuid, public.lead_status, public.lost_reason, text, timestamptz),
  public.soft_delete_lead(uuid), public.find_lead_duplicates(text, text, uuid), public.my_lead_access(uuid),
  public.save_territory(uuid, text, text, uuid, uuid, text, public.territory_status, jsonb), public.delete_territory(uuid),
  public.check_territory_overlaps(jsonb, uuid), public.get_report_summary(uuid, timestamptz), public.get_member_stats(),
  public.get_latest_locations()
  TO authenticated;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO service_role;
REVOKE EXECUTE ON FUNCTION private.bootstrap_owner(text) FROM service_role;
