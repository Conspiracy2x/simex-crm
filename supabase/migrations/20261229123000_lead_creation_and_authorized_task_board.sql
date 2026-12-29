-- Use incoming row attributes for SELECT, including INSERT ... RETURNING.
-- The stable lookup-by-id helper cannot see a row newly inserted by the statement.
-- Collaborator grants still use the original centralized access helper.
ALTER POLICY "Scoped lead access" ON public.leads USING (
  organization_id=(SELECT private.current_org()) AND deleted_at IS NULL AND (
    (SELECT private.is_org_admin())
    OR (owner_id IS NOT NULL AND private.manages_user(owner_id))
    OR (owner_id IS NULL AND private.manages_team(team_id))
    OR owner_id=(SELECT auth.uid())
    OR (owner_id IS NULL AND created_by=(SELECT auth.uid()))
    OR private.can_view_lead(id)
  )
);

-- The existing BEFORE INSERT trigger normalizes creator, owner, status and team.
-- Reinforce the normalized row's role, organization, team and unassigned state.
ALTER POLICY "Active members create leads" ON public.leads WITH CHECK (
  organization_id=(SELECT private.current_org())
  AND (SELECT private.my_role()) IS NOT NULL
  AND created_by=(SELECT auth.uid())
  AND owner_id IS NULL AND deleted_at IS NULL
  AND (team_id IS NULL OR (
    EXISTS (SELECT 1 FROM public.teams t WHERE t.id=team_id AND t.organization_id=leads.organization_id)
    AND (private.can_manage_team(team_id) OR team_id=(
      SELECT p.primary_team_id FROM public.profiles p WHERE p.id=(SELECT auth.uid())
    ))
  ))
);

-- TASK BOARD POLICIES
-- A reporting manager sees their own tasks and employees they manage, never another
-- manager's private tasks merely because a legacy team is shared.
CREATE FUNCTION private.crm_task_assignee_access(_assignee uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT private.current_org() IS NOT NULL AND (
    (_assignee IS NULL AND private.is_org_admin())
    OR (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=_assignee
      AND p.organization_id=private.current_org()) AND (
      private.is_org_admin() OR _assignee=auth.uid()
    OR (private.my_role()::text='manager' AND private.manages_user(_assignee)
      AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id=_assignee
        AND r.organization_id=private.current_org() AND r.role::text='employee'))
    ))
  )
$$;
REVOKE ALL ON FUNCTION private.crm_task_assignee_access(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_task_assignee_access(uuid) TO authenticated;

ALTER POLICY "Scoped task access" ON public.tasks USING (
  organization_id=(SELECT private.current_org()) AND private.crm_task_assignee_access(assigned_to)
);
ALTER POLICY "Members create permitted tasks" ON public.tasks WITH CHECK (
  organization_id=(SELECT private.current_org()) AND created_by=(SELECT auth.uid())
  AND private.crm_task_assignee_access(assigned_to)
  AND (lead_id IS NULL OR private.can_contribute_lead(lead_id))
);
ALTER POLICY "Members update permitted tasks" ON public.tasks USING (
  organization_id=(SELECT private.current_org()) AND private.crm_task_assignee_access(assigned_to)
) WITH CHECK (
  organization_id=(SELECT private.current_org()) AND private.crm_task_assignee_access(assigned_to)
);
ALTER POLICY "Creators and admins delete manual tasks" ON public.tasks USING (
  organization_id=(SELECT private.current_org()) AND kind='manual'
  AND private.crm_task_assignee_access(assigned_to)
  AND ((SELECT private.is_org_admin()) OR created_by=(SELECT auth.uid()))
);

-- DAILY TASK RPC
CREATE OR REPLACE FUNCTION public.crm_daily_task_progress(
  _day text DEFAULT 'today',
  _scope text DEFAULT 'mine',
  _view text DEFAULT 'summary',
  _employee uuid DEFAULT NULL,
  _status text DEFAULT 'all',
  _offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  org uuid := private.current_org();
  admin_scope boolean := private.is_org_admin();
  manager_scope boolean := COALESCE(private.my_role()::text = 'manager', false);
  today date := (statement_timestamp() AT TIME ZONE 'Asia/Dhaka')::date;
  selected_day date;
  start_at timestamptz;
  end_at timestamptz;
  today_at timestamptz := today::timestamp AT TIME ZONE 'Asia/Dhaka';
  history_available boolean;
  result jsonb;
BEGIN
  IF actor IS NULL OR org IS NULL THEN
    RAISE EXCEPTION 'Active organization membership required' USING ERRCODE = '42501';
  END IF;
  IF _day IS NULL OR _day NOT IN ('today','yesterday')
    OR _scope IS NULL OR _scope NOT IN ('mine','managed')
    OR _view IS NULL OR _view NOT IN ('summary','daily','overdue')
    OR _status IS NULL OR _status NOT IN ('all','pending','completed')
    OR _offset IS NULL OR _offset < 0 THEN
    RAISE EXCEPTION 'Invalid task board selection' USING ERRCODE = '22023';
  END IF;
  IF _scope = 'managed' AND NOT (admin_scope OR manager_scope) THEN
    RAISE EXCEPTION 'Management scope not allowed' USING ERRCODE = '42501';
  END IF;
  IF _employee IS NOT NULL AND (
    _scope <> 'managed' OR NOT (private.crm_task_assignee_access(_employee))
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _employee AND p.organization_id = org)
  ) THEN
    RAISE EXCEPTION 'Employee scope not allowed' USING ERRCODE = '42501';
  END IF;

  selected_day := today - CASE WHEN _day = 'yesterday' THEN 1 ELSE 0 END;
  start_at := selected_day::timestamp AT TIME ZONE 'Asia/Dhaka';
  end_at := (selected_day + 1)::timestamp AT TIME ZONE 'Asia/Dhaka';
  SELECT EXISTS (SELECT 1 FROM private.daily_task_history_start WHERE started_at < end_at)
    INTO history_available;

  WITH candidates AS (
    SELECT t.id FROM public.tasks t
    WHERE t.organization_id = org AND t.status <> 'cancelled'
      AND t.due_at >= start_at AND t.due_at < end_at
      AND (_day = 'today' OR NOT history_available)
    UNION
    SELECT h.task_id FROM private.daily_task_history h
    WHERE _day = 'yesterday' AND history_available AND h.organization_id = org
      AND h.due_at >= start_at AND h.due_at < end_at AND h.observed_at < end_at
  ), daily AS MATERIALIZED (
    SELECT t AS task, t.id,
      CASE WHEN _day = 'yesterday' AND history_available THEN h.assigned_to ELSE t.assigned_to END AS board_assignee,
      CASE WHEN _day = 'yesterday' AND history_available THEN h.due_at ELSE t.due_at END AS board_due,
      CASE WHEN _day = 'today' THEN t.status
        WHEN history_available THEN h.status
        WHEN t.status = 'completed' AND t.completed_at < end_at THEN 'completed'::public.task_status
        ELSE 'pending'::public.task_status
      END AS board_status
    FROM candidates c JOIN public.tasks t ON t.id = c.id AND t.organization_id = org
    LEFT JOIN LATERAL (
      SELECT h.assigned_to, h.due_at, h.status FROM private.daily_task_history h
      WHERE _day = 'yesterday' AND history_available AND h.task_id = t.id AND h.observed_at < end_at
      ORDER BY h.observed_at DESC, h.event_id DESC LIMIT 1
    ) h ON true
    WHERE t.created_at < end_at
      -- The current task must still be accessible. Historic assignment alone never grants access.
      AND (CASE WHEN _scope = 'mine' THEN t.assigned_to = actor
        ELSE private.crm_task_assignee_access(t.assigned_to) END)
  ), eligible AS MATERIALIZED (
    SELECT * FROM daily d WHERE d.board_status <> 'cancelled'
      AND d.board_due >= start_at AND d.board_due < end_at
      AND (CASE WHEN _scope = 'mine' THEN d.board_assignee = actor
        ELSE private.crm_task_assignee_access(d.board_assignee) END)
  ), overdue AS MATERIALIZED (
    SELECT t AS task, t.id, t.assigned_to AS board_assignee, t.due_at AS board_due, t.status AS board_status
    FROM public.tasks t
    WHERE t.organization_id = org AND t.due_at < today_at AND t.status IN ('pending','in_progress')
      AND (CASE WHEN _scope = 'mine' THEN t.assigned_to = actor
        ELSE private.crm_task_assignee_access(t.assigned_to) END)
  ), filtered AS (
    SELECT * FROM eligible WHERE _view = 'daily'
    UNION ALL SELECT * FROM overdue WHERE _view = 'overdue'
  ), matching AS MATERIALIZED (
    SELECT * FROM filtered f WHERE (_employee IS NULL OR f.board_assignee = _employee)
      AND (_status = 'all' OR (_status = 'completed') = (f.board_status = 'completed'))
  ), page AS (
    SELECT * FROM matching ORDER BY board_due, id LIMIT 30 OFFSET _offset
  )
  SELECT jsonb_build_object(
    'date', selected_day,
    'total', (SELECT count(*) FROM eligible),
    'completed', (SELECT count(*) FROM eligible WHERE board_status = 'completed'),
    'overdue', (SELECT count(*) FROM overdue),
    'historical_estimate', _day = 'yesterday' AND NOT history_available,
    'matching', (SELECT count(*) FROM matching),
    'employees', CASE WHEN _scope = 'managed' AND _view <> 'summary' THEN COALESCE((
      SELECT jsonb_agg(to_jsonb(stats) ORDER BY stats.assignee NULLS LAST)
      FROM (
        SELECT board_assignee AS assignee, count(*) AS total,
          count(*) FILTER (WHERE board_status = 'completed') AS completed
        FROM eligible GROUP BY board_assignee
      ) stats
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'task', to_jsonb(page.task), 'assignee', page.board_assignee,
        'due_at', page.board_due, 'status', page.board_status,
        'customer', CASE WHEN private.can_view_lead((page.task).lead_id) THEN (
          SELECT COALESCE(NULLIF(trim(l.company_name), ''), l.name)
          FROM public.leads l WHERE l.id = (page.task).lead_id AND l.organization_id = org
        ) END
      ) ORDER BY page.board_due, page.id)
      FROM page
    ), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.crm_daily_task_progress(text,text,text,uuid,text,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_daily_task_progress(text,text,text,uuid,text,integer) TO authenticated;

-- VISIT ASSIGNMENT RPC
ALTER POLICY crm_visits_read ON public.crm_customer_visits USING (
  organization_id=(SELECT private.current_org())
  AND (status='confirmed' OR (arrived_at>now()-interval '90 days' AND employee_id=(SELECT auth.uid())))
  AND private.can_view_lead(lead_id)
  AND private.crm_task_assignee_access(employee_id)
);

CREATE OR REPLACE FUNCTION public.crm_schedule_customer_visit(_lead uuid, _data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); employee uuid:=(_data->>'employee_id')::uuid;
  location uuid:=nullif(_data->>'location_id','')::uuid; purpose text:=btrim(_data->>'purpose');
  due timestamptz:=(_data->>'due_at')::timestamptz; request uuid:=(_data->>'request_id')::uuid;
  result uuid; customer text;
BEGIN
  IF NOT private.can_contribute_lead(_lead) OR NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=employee AND p.organization_id=org AND p.status='active'
      AND private.crm_task_assignee_access(p.id)
  ) THEN RAISE EXCEPTION 'Visit assignment access required' USING ERRCODE='42501'; END IF;
  IF location IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_customer_locations l
    WHERE l.id=location AND l.lead_id=_lead AND l.organization_id=org AND l.active) THEN
    RAISE EXCEPTION 'Choose an active location for this customer';
  END IF;
  IF request IS NULL OR due IS NULL OR NOT isfinite(due) OR due<=now()
    OR coalesce(length(purpose),0) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Provide a visit purpose and a future schedule';
  END IF;
  SELECT coalesce(nullif(btrim(company_name),''),name) INTO customer FROM public.leads WHERE id=_lead;
  INSERT INTO public.tasks (organization_id,lead_id,title,description,assigned_to,created_by,kind,due_at,visit_location_id,visit_purpose,visit_request_id)
  VALUES (org,_lead,'Visit '||customer||' · '||purpose,left(nullif(btrim(_data->>'notes'),''),2000),employee,actor,'site_visit',due,location,purpose,request)
  ON CONFLICT (organization_id,created_by,visit_request_id) DO NOTHING RETURNING id INTO result;
  IF result IS NULL THEN
    SELECT id INTO result FROM public.tasks WHERE organization_id=org AND created_by=actor AND visit_request_id=request AND lead_id=_lead;
    IF result IS NULL THEN RAISE EXCEPTION 'Visit request already used'; END IF;
  END IF;
  RETURN result;
END $$;

NOTIFY pgrst, 'reload schema';
