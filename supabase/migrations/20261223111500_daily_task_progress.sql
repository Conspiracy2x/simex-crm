-- Keep just the fields needed to reconstruct the daily board. Deleted tasks remain excluded.
CREATE TABLE private.daily_task_history_start (
  started_at timestamptz NOT NULL
);
INSERT INTO private.daily_task_history_start VALUES (statement_timestamp());

CREATE TABLE private.daily_task_history (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  observed_at timestamptz NOT NULL,
  due_at timestamptz,
  assigned_to uuid,
  status public.task_status NOT NULL
);
CREATE INDEX daily_task_history_as_of_idx
  ON private.daily_task_history(task_id, observed_at DESC, event_id DESC);
CREATE INDEX daily_task_history_due_idx ON private.daily_task_history(organization_id, due_at);
CREATE INDEX tasks_daily_due_idx ON public.tasks(organization_id, due_at)
  WHERE status <> 'cancelled' AND due_at IS NOT NULL;

ALTER TABLE private.daily_task_history_start ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.daily_task_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.daily_task_history_start, private.daily_task_history FROM PUBLIC, anon, authenticated;

-- Install the trigger under the task-table lock before recording the baseline.
CREATE FUNCTION private.record_daily_task_state() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR ROW(NEW.due_at, NEW.assigned_to, NEW.status)
      IS DISTINCT FROM ROW(OLD.due_at, OLD.assigned_to, OLD.status) THEN
    INSERT INTO private.daily_task_history(task_id, organization_id, observed_at, due_at, assigned_to, status)
    VALUES (NEW.id, NEW.organization_id, clock_timestamp(), NEW.due_at, NEW.assigned_to, NEW.status);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.record_daily_task_state() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER tasks_record_daily_state AFTER INSERT OR UPDATE OF due_at, assigned_to, status
  ON public.tasks FOR EACH ROW EXECUTE FUNCTION private.record_daily_task_state();

-- Use the actual observation time. Existing tasks have no reliable pre-migration status history.
INSERT INTO private.daily_task_history(task_id, organization_id, observed_at, due_at, assigned_to, status)
SELECT id, organization_id, statement_timestamp(), due_at, assigned_to, status FROM public.tasks;
UPDATE private.daily_task_history_start SET started_at = statement_timestamp();

CREATE FUNCTION public.crm_daily_task_progress(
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
    _scope <> 'managed' OR NOT (admin_scope OR private.manages_user(_employee))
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
        ELSE admin_scope OR private.manages_user(t.assigned_to) END)
  ), eligible AS MATERIALIZED (
    SELECT * FROM daily d WHERE d.board_status <> 'cancelled'
      AND d.board_due >= start_at AND d.board_due < end_at
      AND (CASE WHEN _scope = 'mine' THEN d.board_assignee = actor
        ELSE admin_scope OR private.manages_user(d.board_assignee) END)
  ), overdue AS MATERIALIZED (
    SELECT t AS task, t.id, t.assigned_to AS board_assignee, t.due_at AS board_due, t.status AS board_status
    FROM public.tasks t
    WHERE t.organization_id = org AND t.due_at < today_at AND t.status IN ('pending','in_progress')
      AND (CASE WHEN _scope = 'mine' THEN t.assigned_to = actor
        ELSE admin_scope OR private.manages_user(t.assigned_to) END)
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
NOTIFY pgrst, 'reload schema';
