CREATE OR REPLACE FUNCTION public.delete_team(_team_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid := private.require_active(); _team public.teams;
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Only Developers and Admins can delete teams' USING ERRCODE = '42501'; END IF;
 SELECT * INTO _team FROM public.teams WHERE id = _team_id AND organization_id = _org FOR UPDATE;
 IF _team.id IS NULL THEN RAISE EXCEPTION 'Team not found in your organization' USING ERRCODE = '22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.profiles WHERE primary_team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.team_memberships WHERE team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.leads WHERE team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.territories WHERE team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.lead_assignments WHERE previous_team_id = _team_id OR new_team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.lead_transfer_requests WHERE from_team_id = _team_id OR to_team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.territory_assignments WHERE team_id = _team_id)
 OR EXISTS(SELECT 1 FROM public.attendance_sessions WHERE team_id = _team_id)
 THEN RAISE EXCEPTION 'This team has members, leads, territories or history. Move current relationships first, or deactivate the team to retain its history.' USING ERRCODE = '23503'; END IF;
 PERFORM private.write_audit(_org, 'team.deleted', 'team', _team_id, to_jsonb(_team), NULL);
 DELETE FROM public.teams WHERE id = _team_id AND organization_id = _org;
END $$;
REVOKE ALL ON FUNCTION public.delete_team(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_team(uuid) TO authenticated;