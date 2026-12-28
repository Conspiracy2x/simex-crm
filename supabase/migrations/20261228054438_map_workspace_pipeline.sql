CREATE TABLE public.crm_reporting_managers (
  employee_id uuid PRIMARY KEY REFERENCES public.profiles(id),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  manager_id uuid REFERENCES public.profiles(id),
  CHECK (employee_id <> manager_id)
);
CREATE INDEX crm_reporting_by_manager ON public.crm_reporting_managers (organization_id, manager_id);
ALTER TABLE public.crm_reporting_managers ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_reporting_managers TO authenticated;
CREATE POLICY crm_reporting_read ON public.crm_reporting_managers FOR SELECT TO authenticated USING (
  organization_id = (SELECT private.current_org())
  AND (employee_id = (SELECT auth.uid()) OR manager_id = (SELECT auth.uid()) OR (SELECT private.is_org_admin()))
);

-- Keep existing team scope for employees that have never received an explicit assignment.
CREATE OR REPLACE FUNCTION private.manages_user(_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    LEFT JOIN public.crm_reporting_managers r ON r.employee_id = p.id AND r.organization_id = p.organization_id
    WHERE p.id = _user AND p.organization_id = private.current_org()
      AND private.my_role()::text = 'manager'
      AND CASE WHEN r.employee_id IS NOT NULL THEN r.manager_id = auth.uid()
               ELSE private.manages_team(p.primary_team_id) END
  )
$$;

CREATE FUNCTION public.crm_set_reporting_manager(_employee uuid, _manager uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid := private.require_active(); previous uuid;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Reporting administration is required' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id
    WHERE p.id=_employee AND p.organization_id=org AND r.organization_id=org
      AND p.status='active' AND r.role::text='employee')
    OR (_manager IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id
      WHERE p.id=_manager AND p.organization_id=org AND r.organization_id=org
        AND p.status='active' AND r.role::text='manager'
    )) THEN
    RAISE EXCEPTION 'Choose an active employee and a manager from this organization' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
  IF EXISTS (
    WITH RECURSIVE chain(id) AS (
      SELECT _manager
      UNION
      SELECT r.manager_id FROM public.crm_reporting_managers r JOIN chain c ON r.employee_id=c.id
      WHERE r.organization_id=org AND r.manager_id IS NOT NULL
    ) SELECT 1 FROM chain WHERE id=_employee
  ) THEN RAISE EXCEPTION 'Reporting assignments cannot form a cycle' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=_employee FOR UPDATE;
  SELECT manager_id INTO previous FROM public.crm_reporting_managers WHERE employee_id=_employee;
  IF FOUND AND previous IS NOT DISTINCT FROM _manager THEN RETURN; END IF;
  INSERT INTO public.crm_reporting_managers (employee_id, organization_id, manager_id)
    VALUES (_employee,org,_manager)
    ON CONFLICT (employee_id) DO UPDATE SET manager_id=excluded.manager_id;
  PERFORM private.write_audit(org,'employee.reporting_manager_changed','profile',_employee,
    jsonb_build_object('manager_id',previous),jsonb_build_object('manager_id',_manager));
  PERFORM realtime.send('{}','access_changed','secured-projects:'||org::text,true);
END
$$;

CREATE FUNCTION public.crm_map_last_visits()
RETURNS TABLE (lead_id uuid, location_id uuid, latest timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT v.lead_id, CASE WHEN grouping(v.location_id)=0 THEN v.location_id END, max(v.arrived_at)
  FROM public.crm_customer_visits v JOIN public.leads l ON l.id=v.lead_id
  WHERE v.organization_id=(SELECT private.current_org()) AND l.deleted_at IS NULL
    AND v.status='confirmed'
  GROUP BY GROUPING SETS ((v.lead_id),(v.lead_id,v.location_id))
  HAVING grouping(v.location_id)=1 OR v.location_id IS NOT NULL
$$;

CREATE TABLE public.crm_opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  category_id uuid NOT NULL REFERENCES public.crm_product_categories(id),
  additional_categories uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(additional_categories)<=20),
  employee_id uuid NOT NULL REFERENCES public.profiles(id),
  estimated_value numeric(24,2) NOT NULL CHECK (estimated_value >= 0 AND estimated_value <> 'NaN'::numeric),
  stage text NOT NULL CHECK (stage IN ('identified','discussion','quotation','negotiation','awaiting','won','lost','cancelled')),
  location text CHECK (length(location) <= 300),
  expected_on date,
  follow_up_on date,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  related_project_reference text CHECK (length(related_project_reference)<=150),
  notes text CHECK (length(notes) <= 2000),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  request_id uuid,
  UNIQUE (organization_id,created_by,request_id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_opportunities_customer ON public.crm_opportunities(organization_id,lead_id,id);
ALTER TABLE public.crm_opportunities ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_opportunities TO authenticated;
CREATE POLICY crm_opportunities_read ON public.crm_opportunities FOR SELECT TO authenticated USING (
  organization_id=(SELECT private.current_org()) AND private.can_view_lead(lead_id)
);

ALTER TABLE public.crm_sales_orders ADD COLUMN opportunity_id uuid REFERENCES public.crm_opportunities(id);
CREATE INDEX crm_sales_opportunity ON public.crm_sales_orders(opportunity_id)
  WHERE opportunity_id IS NOT NULL AND status='confirmed';

CREATE FUNCTION public.crm_save_opportunity(_id uuid, _lead uuid, _data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); prev public.crm_opportunities; result uuid;
  employee uuid:=(_data->>'employee_id')::uuid; category uuid:=(_data->>'category_id')::uuid;
  request uuid:=nullif(_data->>'request_id','')::uuid;
  linked_task uuid:=nullif(_data->>'task_id','')::uuid;
  extra uuid[];
BEGIN
  IF NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Customer contribution access required' USING ERRCODE='42501'; END IF;
  SELECT * INTO prev FROM public.crm_opportunities WHERE id=_id AND lead_id=_lead AND organization_id=org FOR UPDATE;
  IF _id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Opportunity unavailable' USING ERRCODE='42501'; END IF;
  IF employee IS NULL OR (
    employee IS DISTINCT FROM prev.employee_id AND NOT EXISTS(
      SELECT 1 FROM public.profiles p WHERE p.id=employee AND p.organization_id=org AND p.status='active'
        AND (p.id=actor OR private.is_org_admin() OR private.manages_user(p.id))
    )
  ) THEN RAISE EXCEPTION 'Responsible employee unavailable' USING ERRCODE='42501'; END IF;
  IF category IS NULL OR (category IS DISTINCT FROM prev.category_id AND NOT EXISTS(
    SELECT 1 FROM public.crm_product_categories p WHERE p.id=category AND p.organization_id=org AND p.active
  )) THEN RAISE EXCEPTION 'Choose an active product category'; END IF;
  SELECT coalesce(array_agg(DISTINCT category_id),'{}') INTO extra
  FROM (SELECT value::uuid AS category_id FROM jsonb_array_elements_text(coalesce(_data->'additional_categories','[]'))) x
  WHERE category_id<>category;
  IF EXISTS (
    SELECT 1 FROM unnest(extra) x(id)
    WHERE NOT coalesce(x.id=ANY(prev.additional_categories),false) AND NOT EXISTS(
      SELECT 1 FROM public.crm_product_categories c WHERE c.id=x.id AND c.organization_id=org AND c.active
    )
  ) THEN RAISE EXCEPTION 'Choose active additional categories'; END IF;
  IF linked_task IS NOT NULL AND linked_task IS DISTINCT FROM prev.task_id AND NOT EXISTS(
    SELECT 1 FROM public.tasks t WHERE t.id=linked_task AND t.organization_id=org AND t.lead_id=_lead
      AND (t.assigned_to=actor OR private.is_org_admin() OR private.manages_user(t.assigned_to))
  ) THEN RAISE EXCEPTION 'Linked task unavailable' USING ERRCODE='42501'; END IF;
  IF coalesce(_data->>'estimated_value','') !~ '^[0-9]{1,22}(\.[0-9]{1,2})?$' THEN
    RAISE EXCEPTION 'Enter a valid BDT amount';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_opportunities (organization_id,lead_id,name,category_id,employee_id,estimated_value,stage,location,expected_on,follow_up_on,notes,created_by,request_id,additional_categories,task_id,related_project_reference)
      VALUES (org,_lead,btrim(_data->>'name'),category,employee,(_data->>'estimated_value')::numeric,_data->>'stage',
        nullif(btrim(_data->>'location'),''),nullif(_data->>'expected_on','')::date,nullif(_data->>'follow_up_on','')::date,
        nullif(btrim(_data->>'notes'),''),actor,request,extra,linked_task,nullif(btrim(_data->>'related_project_reference'),''))
      ON CONFLICT (organization_id,created_by,request_id) DO NOTHING RETURNING id INTO result;
    IF result IS NULL THEN
      SELECT id INTO result FROM public.crm_opportunities
      WHERE organization_id=org AND created_by=actor AND request_id=request AND lead_id=_lead;
      IF result IS NULL THEN RAISE EXCEPTION 'Opportunity request already used'; END IF;
      RETURN result;
    END IF;
  ELSE
    UPDATE public.crm_opportunities SET name=btrim(_data->>'name'),category_id=category,employee_id=employee,
      estimated_value=(_data->>'estimated_value')::numeric,stage=_data->>'stage',location=nullif(btrim(_data->>'location'),''),
      expected_on=nullif(_data->>'expected_on','')::date,follow_up_on=nullif(_data->>'follow_up_on','')::date,
      notes=nullif(btrim(_data->>'notes'),''),additional_categories=extra,task_id=linked_task,
      related_project_reference=nullif(btrim(_data->>'related_project_reference'),''),updated_at=now() WHERE id=_id RETURNING id INTO result;
  END IF;
  PERFORM private.write_audit(org,'lead.opportunity_saved','lead',_lead,NULL,jsonb_build_object('opportunity_id',result));
  RETURN result;
END $$;

CREATE FUNCTION public.crm_link_opportunity_sale(_opportunity uuid, _sale uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); sale public.crm_sales_orders; customer uuid;
BEGIN
  SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_sale AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR sale.status<>'confirmed' OR sale.total IS NULL OR NOT private.crm_sales_read(_sale)
    OR NOT private.can_contribute_lead(sale.lead_id)
    OR NOT (private.is_org_admin() OR private.crm_sales_approver(sale.employee_id,sale.team_id)) THEN
    RAISE EXCEPTION 'Confirmed sale access required' USING ERRCODE='42501';
  END IF;
  SELECT lead_id INTO customer FROM public.crm_opportunities WHERE id=_opportunity AND organization_id=org;
  IF customer IS DISTINCT FROM sale.lead_id THEN RAISE EXCEPTION 'Select an opportunity for the same customer'; END IF;
  IF sale.opportunity_id = _opportunity THEN RETURN; END IF;
  UPDATE public.crm_sales_orders SET opportunity_id=_opportunity WHERE id=_sale;
  PERFORM private.write_audit(org,'lead.opportunity_sale_linked','lead',customer,
    jsonb_build_object('opportunity_id',sale.opportunity_id),jsonb_build_object('opportunity_id',_opportunity,'sale_id',_sale));
END
$$;

-- Suppress the remaining estimate whenever computing it would disclose a restricted sale.
CREATE FUNCTION private.crm_pipeline_remaining(_opportunity uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN coalesce(bool_or(NOT private.crm_sales_read(s.id)) FILTER (WHERE s.id IS NOT NULL),false)
    THEN NULL ELSE greatest(o.estimated_value-coalesce(sum(s.total),0),0) END
  FROM public.crm_opportunities o
  LEFT JOIN public.crm_sales_orders s ON s.opportunity_id=o.id AND s.status='confirmed' AND s.total IS NOT NULL
  WHERE o.id=_opportunity AND o.organization_id=private.current_org() AND private.can_view_lead(o.lead_id)
  GROUP BY o.estimated_value
$$;
REVOKE ALL ON FUNCTION private.crm_pipeline_remaining(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_pipeline_remaining(uuid) TO authenticated;

CREATE FUNCTION public.crm_pipeline(_lead uuid DEFAULT NULL,_search text DEFAULT '',_stage text DEFAULT NULL,_offset integer DEFAULT 0,_limit integer DEFAULT 25)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  WITH eligible AS MATERIALIZED (
    SELECT o.*, coalesce(nullif(btrim(l.company_name),''),l.name) AS customer,
      private.crm_pipeline_remaining(o.id) AS remaining
    FROM public.crm_opportunities o JOIN public.leads l ON l.id=o.lead_id AND l.deleted_at IS NULL
    WHERE o.organization_id=(SELECT private.current_org()) AND (_lead IS NULL OR o.lead_id=_lead)
      AND (_stage IS NULL OR o.stage=_stage)
      AND strpos(lower(concat_ws(' ',o.name,l.company_name,l.name)),lower(left(coalesce(_search,''),100)))>0
  ), active AS (
    SELECT * FROM eligible WHERE stage NOT IN ('won','lost','cancelled') AND remaining>0
  ), page AS (
    SELECT * FROM eligible
    WHERE _lead IS NOT NULL OR (stage NOT IN ('won','lost','cancelled') AND remaining>0)
    ORDER BY remaining DESC NULLS LAST,id LIMIT least(25,greatest(coalesce(_limit,25),1)) OFFSET greatest(coalesce(_offset,0),0)
  )
  SELECT jsonb_build_object('total',(SELECT coalesce(sum(remaining),0)::text FROM active),'count',(SELECT count(*) FROM active),
    'matches',(SELECT count(*) FROM eligible),'rows',(SELECT coalesce(jsonb_agg(to_jsonb(page)||jsonb_build_object(
      'estimated_value',estimated_value::text,'remaining',remaining::text) ORDER BY remaining DESC NULLS LAST,id),'[]') FROM page))
$$;

CREATE FUNCTION private.crm_notify_map_workspace() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='crm_customer_visits' THEN
    IF NEW.status='suggested' AND TG_OP='INSERT' THEN
      PERFORM realtime.send('{}','visit_suggested','crm-location-consent:'||NEW.employee_id::text,true);
    END IF;
    IF NEW.status <> 'confirmed' THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND OLD.status='confirmed' AND NEW.lead_id=OLD.lead_id
      AND NEW.location_id IS NOT DISTINCT FROM OLD.location_id AND NEW.arrived_at=OLD.arrived_at
      AND NEW.purpose IS NOT DISTINCT FROM OLD.purpose AND NEW.outcome IS NOT DISTINCT FROM OLD.outcome
      AND NEW.next_action IS NOT DISTINCT FROM OLD.next_action THEN RETURN NEW; END IF;
  END IF;
  PERFORM realtime.send('{}',TG_ARGV[0],'secured-projects:'||NEW.organization_id::text,true);
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION private.crm_notify_map_workspace() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER crm_notify_opportunity AFTER INSERT OR UPDATE ON public.crm_opportunities
  FOR EACH ROW EXECUTE FUNCTION private.crm_notify_map_workspace('pipeline_changed');
CREATE TRIGGER crm_notify_confirmed_visit AFTER INSERT OR UPDATE ON public.crm_customer_visits
  FOR EACH ROW EXECUTE FUNCTION private.crm_notify_map_workspace('visits_changed');

REVOKE ALL ON FUNCTION public.crm_set_reporting_manager(uuid,uuid), public.crm_map_last_visits(),
  public.crm_save_opportunity(uuid,uuid,jsonb), public.crm_link_opportunity_sale(uuid,uuid),
  public.crm_pipeline(uuid,text,text,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_set_reporting_manager(uuid,uuid), public.crm_map_last_visits(),
  public.crm_save_opportunity(uuid,uuid,jsonb), public.crm_link_opportunity_sale(uuid,uuid),
  public.crm_pipeline(uuid,text,text,integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_recent_confirmed_sales()
RETURNS TABLE (
  id uuid, lead_id uuid, customer text, created_at timestamptz, total text,
  product_name text, quantity text, unit text, item_count integer
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH recent AS MATERIALIZED (
    SELECT s.id, s.lead_id, COALESCE(NULLIF(btrim(l.company_name), ''), l.name) AS customer,
      s.created_at, s.total
    FROM public.crm_sales_orders s
    JOIN public.leads l ON l.id = s.lead_id AND l.organization_id = s.organization_id
    WHERE s.organization_id = (SELECT private.current_org())
      AND s.status = 'confirmed' AND s.total IS NOT NULL AND l.deleted_at IS NULL
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT 1
  )
  SELECT r.id, r.lead_id, r.customer, r.created_at, r.total::text,
    first_item.product_name, first_item.quantity::text, first_item.unit,
    COALESCE(first_item.item_count, 0)
  FROM recent r
  LEFT JOIN LATERAL (
    SELECT i.product_name, i.quantity, i.unit, count(*) OVER ()::integer AS item_count
    FROM public.crm_sales_items i
    WHERE i.order_id = r.id
    ORDER BY i.id
    LIMIT 1
  ) first_item ON true
  ORDER BY r.created_at DESC, r.id DESC;
$$;

CREATE FUNCTION public.crm_map_members()
RETURNS TABLE (id uuid, manager_id uuid, has_assignment boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT p.id, CASE WHEN private.is_org_admin() OR p.id = auth.uid() THEN r.manager_id
                    WHEN r.manager_id=auth.uid() THEN auth.uid() END, r.employee_id IS NOT NULL
  FROM public.profiles p
  LEFT JOIN public.crm_reporting_managers r ON r.employee_id=p.id AND r.organization_id=p.organization_id
  WHERE p.organization_id=private.current_org() AND p.status='active'
    AND (p.id=auth.uid() OR private.is_org_admin() OR private.manages_user(p.id))
$$;
REVOKE ALL ON FUNCTION public.crm_map_members() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_map_members() TO authenticated;

ALTER TABLE public.tasks ADD COLUMN visit_location_id uuid REFERENCES public.crm_customer_locations(id),
  ADD COLUMN visit_purpose text CHECK (length(visit_purpose)<=120),
  ADD COLUMN visit_request_id uuid;
CREATE UNIQUE INDEX crm_visit_task_request ON public.tasks(organization_id,created_by,visit_request_id);
CREATE INDEX crm_visit_task_matching ON public.tasks(organization_id,assigned_to,lead_id,due_at)
  WHERE kind='site_visit' AND status IN ('pending','in_progress');
CREATE FUNCTION private.crm_protect_visit_task_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.visit_location_id IS NOT NULL OR NEW.visit_purpose IS NOT NULL OR NEW.visit_request_id IS NOT NULL THEN
      RAISE EXCEPTION 'Use the customer visit scheduling workflow' USING ERRCODE='42501';
    END IF;
  ELSIF NEW.visit_location_id IS DISTINCT FROM OLD.visit_location_id
    OR NEW.visit_purpose IS DISTINCT FROM OLD.visit_purpose OR NEW.visit_request_id IS DISTINCT FROM OLD.visit_request_id THEN
    RAISE EXCEPTION 'Visit task details cannot be changed directly' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.crm_protect_visit_task_fields() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_protect_visit_task_fields BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW WHEN (current_user IN ('authenticated','anon'))
  EXECUTE FUNCTION private.crm_protect_visit_task_fields();

ALTER TABLE public.crm_customer_visits ADD COLUMN task_id uuid UNIQUE REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN follow_up_task_id uuid UNIQUE REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN next_action text CHECK (length(next_action)<=120);

CREATE FUNCTION public.crm_schedule_customer_visit(_lead uuid, _data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); employee uuid:=(_data->>'employee_id')::uuid;
  location uuid:=nullif(_data->>'location_id','')::uuid; purpose text:=btrim(_data->>'purpose');
  due timestamptz:=(_data->>'due_at')::timestamptz; request uuid:=(_data->>'request_id')::uuid;
  result uuid; customer text;
BEGIN
  IF NOT private.can_contribute_lead(_lead) OR NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=employee AND p.organization_id=org AND p.status='active'
      AND (p.id=actor OR private.is_org_admin() OR private.manages_user(p.id))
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

CREATE FUNCTION private.crm_complete_visit_task() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE matched uuid;
BEGIN
  IF NEW.status <> 'confirmed' OR NEW.task_id IS NOT NULL OR NEW.employee_id IS DISTINCT FROM auth.uid()
    OR NOT private.can_contribute_lead(NEW.lead_id) THEN RETURN NEW; END IF;
  SELECT t.id INTO matched FROM public.tasks t
  WHERE t.organization_id=NEW.organization_id AND t.assigned_to=NEW.employee_id AND t.lead_id=NEW.lead_id
    AND t.kind='site_visit' AND t.status IN ('pending','in_progress')
    AND (t.visit_location_id IS NULL OR t.visit_location_id=NEW.location_id)
    AND (t.due_at AT TIME ZONE 'Asia/Dhaka')::date=(NEW.arrived_at AT TIME ZONE 'Asia/Dhaka')::date
    AND t.due_at BETWEEN NEW.arrived_at-interval '2 hours' AND NEW.arrived_at+interval '2 hours'
  ORDER BY (t.visit_location_id IS NOT NULL) DESC, abs(extract(epoch FROM t.due_at-NEW.arrived_at)),t.id
  LIMIT 1 FOR UPDATE;
  IF matched IS NOT NULL THEN
    UPDATE public.tasks SET status='completed' WHERE id=matched AND status IN ('pending','in_progress');
    NEW.task_id:=matched;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.crm_complete_visit_task() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER crm_complete_visit_task BEFORE UPDATE OF status ON public.crm_customer_visits
  FOR EACH ROW EXECUTE FUNCTION private.crm_complete_visit_task();

CREATE TABLE private.crm_visit_candidates (
  visit_id uuid NOT NULL REFERENCES public.crm_customer_visits(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.crm_customer_locations(id) ON DELETE CASCADE,
  PRIMARY KEY (visit_id,location_id)
);

CREATE FUNCTION public.crm_visit_choices(_visit uuid)
RETURNS TABLE (location_id uuid, lead_id uuid, location text, customer text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT l.id,l.lead_id,l.name,coalesce(nullif(btrim(c.company_name),''),c.name)
  FROM private.crm_visit_candidates vc
  JOIN public.crm_customer_visits v ON v.id=vc.visit_id
  JOIN public.crm_customer_locations l ON l.id=vc.location_id AND l.organization_id=v.organization_id AND l.active
  JOIN public.leads c ON c.id=l.lead_id
  WHERE v.id=_visit AND v.organization_id=private.current_org() AND v.status='suggested'
    AND v.employee_id=auth.uid() AND v.arrived_at>now()-interval '90 days' AND private.can_contribute_lead(l.lead_id)
  ORDER BY c.name,l.name,l.id
$$;
REVOKE ALL ON FUNCTION public.crm_visit_choices(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_visit_choices(uuid) TO authenticated;

ALTER FUNCTION public.crm_save_visit(uuid,uuid,uuid,jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.crm_save_visit(uuid,uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.crm_save_visit(_lead uuid,_location uuid,_suggestion uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid; task uuid; visit public.crm_customer_visits; next_step text:=nullif(btrim(_data->>'next_action'),'');
  chosen uuid:=nullif(_data->>'candidate_location_id','')::uuid; completed_task uuid;
BEGIN
  IF (_data->>'purpose'='Other' OR _data->>'outcome'='Other') AND nullif(btrim(_data->>'meeting_notes'),'') IS NULL THEN
    RAISE EXCEPTION 'Add a short explanation for Other';
  END IF;
  IF _suggestion IS NOT NULL AND chosen IS NOT NULL AND _data->>'action' IS DISTINCT FROM 'dismiss' THEN
    PERFORM 1 FROM public.crm_customer_visits WHERE id=_suggestion AND employee_id=auth.uid() AND status='suggested' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Suggestion unavailable'; END IF;
    SELECT lead_id,location_id INTO _lead,_location FROM public.crm_visit_choices(_suggestion) WHERE location_id=chosen;
    IF NOT FOUND THEN RAISE EXCEPTION 'Visit location unavailable' USING ERRCODE='42501'; END IF;
    UPDATE public.crm_customer_visits SET lead_id=_lead,location_id=_location WHERE id=_suggestion;
  END IF;
  result:=private.crm_save_visit(_lead,_location,_suggestion,_data);
  IF _data->>'action'='dismiss' THEN RETURN result; END IF;
  SELECT * INTO visit FROM public.crm_customer_visits WHERE id=result AND employee_id=auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='42501'; END IF;
  IF coalesce((_data->>'create_follow_up_task')::boolean,false) AND visit.follow_up_task_id IS NULL THEN
    IF next_step IS NULL OR next_step='No action required' OR visit.follow_up_at IS NULL
      OR NOT isfinite(visit.follow_up_at) OR visit.follow_up_at<=now() THEN
      RAISE EXCEPTION 'Choose a follow-up action and a future date';
    END IF;
    INSERT INTO public.tasks (organization_id,lead_id,title,assigned_to,created_by,due_at)
    VALUES (visit.organization_id,visit.lead_id,next_step,visit.employee_id,visit.employee_id,visit.follow_up_at)
    RETURNING id INTO task;
  END IF;
  IF coalesce((_data->>'add_completed_task')::boolean,false) AND visit.task_id IS NULL THEN
    INSERT INTO public.tasks (organization_id,lead_id,title,assigned_to,created_by,due_at,kind,status,visit_location_id,visit_purpose)
    VALUES (visit.organization_id,visit.lead_id,'Customer visit · '||coalesce(visit.purpose,'Recorded visit'),
      visit.employee_id,visit.employee_id,visit.arrived_at,'site_visit','completed',visit.location_id,left(visit.purpose,120))
    RETURNING id INTO completed_task;
  END IF;
  UPDATE public.crm_customer_visits SET next_action=next_step,follow_up_task_id=coalesce(task,follow_up_task_id),
    task_id=coalesce(completed_task,task_id)
    WHERE id=result AND (next_action IS DISTINCT FROM next_step OR task IS NOT NULL OR completed_task IS NOT NULL);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.crm_schedule_customer_visit(uuid,jsonb),public.crm_save_visit(uuid,uuid,uuid,jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_schedule_customer_visit(uuid,jsonb),public.crm_save_visit(uuid,uuid,uuid,jsonb)
  TO authenticated;

ALTER POLICY "Scoped task access" ON public.tasks USING (
  organization_id=(SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR assigned_to=(SELECT auth.uid()) OR private.manages_user(assigned_to)
  )
);
ALTER POLICY "Members update permitted tasks" ON public.tasks USING (
  organization_id=(SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR assigned_to=(SELECT auth.uid()) OR private.manages_user(assigned_to)
  )
);

ALTER TABLE public.crm_customer_locations
  ADD COLUMN visit_radius_m integer CHECK (visit_radius_m BETWEEN 25 AND 500),
  ADD COLUMN visit_dwell_minutes integer CHECK (visit_dwell_minutes BETWEEN 2 AND 60);
ALTER FUNCTION public.crm_save_customer_location(uuid,uuid,jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.crm_save_customer_location(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.crm_save_customer_location(_lead uuid,_id uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE location uuid;
BEGIN
  location:=private.crm_save_customer_location(_lead,_id,_data);
  UPDATE public.crm_customer_locations SET
    visit_radius_m=CASE WHEN _data ? 'visit_radius_m' THEN nullif(_data->>'visit_radius_m','')::integer ELSE visit_radius_m END,
    visit_dwell_minutes=CASE WHEN _data ? 'visit_dwell_minutes' THEN nullif(_data->>'visit_dwell_minutes','')::integer ELSE visit_dwell_minutes END
  WHERE id=location AND organization_id=private.current_org();
  RETURN location;
END $$;
REVOKE ALL ON FUNCTION public.crm_save_customer_location(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_save_customer_location(uuid,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_record_location(_lat double precision,_lng double precision,_accuracy double precision,_observed timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); stamp timestamptz:=statement_timestamp();
  previous public.crm_latest_locations; config public.crm_tracking_settings; candidate record;
  visit_id uuid; candidate_ids uuid[];
  moved double precision; elapsed double precision; start_stop timestamptz; anchor_lat double precision;
  anchor_lng double precision; append_history boolean; gap_before boolean;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=actor AND organization_id=org AND status='active' AND location_sharing FOR UPDATE;
  IF NOT FOUND THEN RETURN 'sharing_disabled'; END IF;
  IF NOT private.crm_in_work_hours(org,stamp) THEN RETURN 'outside_hours'; END IF;
  IF _lat IS NULL OR _lng IS NULL OR _accuracy IS NULL OR _observed IS NULL
    OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 OR _accuracy NOT BETWEEN 0 AND 100
    OR _observed<stamp-interval '90 seconds' OR _observed>stamp+interval '15 seconds'
  THEN RETURN 'invalid_position'; END IF;
  IF NOT private.crm_in_work_hours(org,_observed) THEN RETURN 'outside_hours'; END IF;
  config:=private.crm_tracking_settings(org);
  SELECT * INTO previous FROM public.crm_latest_locations WHERE user_id=actor AND organization_id=org;
  elapsed:=extract(epoch FROM stamp-previous.recorded_at);
  gap_before:=previous.user_id IS NULL OR elapsed>config.idle_seconds*2
    OR NOT private.crm_in_work_hours(org,previous.recorded_at);
  IF previous.user_id IS NOT NULL AND (_observed<=previous.device_observed_at OR elapsed<12) THEN RETURN 'duplicate'; END IF;
  moved:=private.crm_distance_m(previous.latitude,previous.longitude,_lat,_lng);
  IF NOT gap_before AND moved>greatest(250,elapsed*70+coalesce(previous.accuracy_m,0)+_accuracy) THEN RETURN 'invalid_motion'; END IF;
  IF NOT gap_before AND previous.stop_started_at IS NOT NULL
     AND private.crm_distance_m(previous.stop_latitude,previous.stop_longitude,_lat,_lng)<=greatest(50,(previous.accuracy_m+_accuracy)/2) THEN
    start_stop:=previous.stop_started_at; anchor_lat:=previous.stop_latitude; anchor_lng:=previous.stop_longitude;
  ELSIF gap_before OR moved<=greatest(50,(previous.accuracy_m+_accuracy)/2) THEN
    start_stop:=stamp; anchor_lat:=_lat; anchor_lng:=_lng;
  END IF;
  IF previous.stop_started_at IS NOT NULL AND start_stop IS DISTINCT FROM previous.stop_started_at THEN
    IF previous.last_history_at<previous.recorded_at
      AND previous.recorded_at>stamp-interval '90 days'
      AND private.crm_in_work_hours(org,previous.recorded_at) THEN
      INSERT INTO public.employee_locations(organization_id,user_id,latitude,longitude,accuracy_m,recorded_at)
      VALUES(org,actor,previous.latitude,previous.longitude,previous.accuracy_m,previous.recorded_at);
    END IF;
    UPDATE public.crm_customer_visits SET departed_at=previous.recorded_at
    WHERE organization_id=org AND employee_id=actor AND arrived_at=previous.stop_started_at
      AND source='gps' AND status IN ('suggested','confirmed') AND departed_at IS DISTINCT FROM previous.recorded_at;
  END IF;
  append_history:=gap_before OR start_stop IS DISTINCT FROM previous.stop_started_at
    OR moved>greatest(50,(previous.accuracy_m+_accuracy)/2)
    OR stamp-previous.last_history_at >= interval '15 minutes';
  IF append_history THEN
    INSERT INTO public.employee_locations(organization_id,user_id,latitude,longitude,accuracy_m,recorded_at,tracking_gap_before)
    VALUES(org,actor,_lat,_lng,_accuracy,stamp,gap_before);
  END IF;
  INSERT INTO public.crm_latest_locations VALUES(actor,org,_lat,_lng,_accuracy,stamp,_observed,
    start_stop,anchor_lat,anchor_lng,CASE WHEN append_history THEN stamp ELSE previous.last_history_at END)
  ON CONFLICT(user_id) DO UPDATE SET organization_id=excluded.organization_id,latitude=excluded.latitude,longitude=excluded.longitude,
    accuracy_m=excluded.accuracy_m,recorded_at=excluded.recorded_at,device_observed_at=excluded.device_observed_at,
    stop_started_at=excluded.stop_started_at,stop_latitude=excluded.stop_latitude,
    stop_longitude=excluded.stop_longitude,last_history_at=excluded.last_history_at;
  IF start_stop IS NOT NULL THEN
    WITH matches AS MATERIALIZED (
    SELECT l.id,l.lead_id,private.crm_distance_m(l.latitude,l.longitude,_lat,_lng) AS distance
    FROM public.crm_customer_locations l
    WHERE l.organization_id=org AND l.active
      AND l.latitude BETWEEN _lat-500/110000.0 AND _lat+500/110000.0
      AND stamp-start_stop>=make_interval(mins=>coalesce(l.visit_dwell_minutes,config.stop_minutes))
      AND _accuracy<=coalesce(l.visit_radius_m,config.customer_radius_m)/2.0
      AND private.can_contribute_lead(l.lead_id)
      AND private.crm_distance_m(l.latitude,l.longitude,_lat,_lng)+_accuracy<=coalesce(l.visit_radius_m,config.customer_radius_m)
      AND private.crm_distance_m(l.latitude,l.longitude,anchor_lat,anchor_lng)+_accuracy<=coalesce(l.visit_radius_m,config.customer_radius_m)
    ORDER BY distance,l.id LIMIT 20
    )
    SELECT array_agg(id ORDER BY distance,id) INTO candidate_ids FROM matches;
    IF cardinality(candidate_ids)>0 THEN
      SELECT id,lead_id INTO candidate FROM public.crm_customer_locations WHERE id=candidate_ids[1];
      INSERT INTO public.crm_customer_visits(organization_id,lead_id,location_id,employee_id,arrived_at,departed_at,source,status,possible_location_count)
      VALUES(org,candidate.lead_id,candidate.id,actor,start_stop,stamp,'gps','suggested',cardinality(candidate_ids))
      ON CONFLICT (employee_id,arrived_at) WHERE source='gps' DO UPDATE SET departed_at=excluded.departed_at
      WHERE crm_customer_visits.status IN ('suggested','confirmed') RETURNING id INTO visit_id;
      IF visit_id IS NOT NULL AND cardinality(candidate_ids)>1 THEN
        INSERT INTO private.crm_visit_candidates(visit_id,location_id)
        SELECT visit_id,x FROM unnest(candidate_ids) AS location(x) ON CONFLICT DO NOTHING;
      END IF;
    END IF;
  END IF;
  RETURN 'recorded';
END $$;


CREATE INDEX crm_leads_creator_activity ON public.leads(organization_id,created_by,created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX crm_sales_employee_activity ON public.crm_sales_orders(organization_id,employee_id,ordered_on DESC)
  WHERE status='confirmed' AND total IS NOT NULL;

CREATE FUNCTION public.crm_member_activity(_employee uuid,_from date,_to date,_section text DEFAULT 'summary',_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE org uuid:=private.current_org(); start_at timestamptz; end_at timestamptz; result jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.crm_map_members() m WHERE m.id=_employee) THEN
    RAISE EXCEPTION 'Employee activity access required' USING ERRCODE='42501';
  END IF;
  IF _from IS NULL OR _to IS NULL OR NOT isfinite(_from) OR NOT isfinite(_to) OR _to<_from OR _to-_from>366
    OR _section IS NULL OR _section NOT IN ('summary','created','assigned','visits','sales','opportunities','activity') THEN
      RAISE EXCEPTION 'Choose a valid date range and activity section' USING ERRCODE='22023';
  END IF;
  start_at:=_from::timestamp AT TIME ZONE 'Asia/Dhaka';
  end_at:=(_to+1)::timestamp AT TIME ZONE 'Asia/Dhaka';
  IF _section='summary' THEN
    SELECT jsonb_build_object(
      'created',(SELECT count(*) FROM public.leads l WHERE l.organization_id=org AND l.created_by=_employee AND l.deleted_at IS NULL AND l.created_at>=start_at AND l.created_at<end_at),
      'assigned',(SELECT count(*) FROM public.leads l WHERE l.organization_id=org AND l.owner_id=_employee AND l.deleted_at IS NULL AND l.created_at<end_at),
      'visits',(SELECT count(*) FROM public.crm_customer_visits v WHERE v.organization_id=org AND v.employee_id=_employee AND v.status='confirmed' AND v.arrived_at>=start_at AND v.arrived_at<end_at),
      'sales',(SELECT coalesce(sum(s.total),0)::text FROM public.crm_sales_orders s WHERE s.organization_id=org AND s.employee_id=_employee AND s.status='confirmed' AND s.ordered_on BETWEEN _from AND _to),
      'tasks',(SELECT count(*) FROM public.tasks t WHERE t.organization_id=org AND t.assigned_to=_employee AND t.status NOT IN ('completed','cancelled') AND t.due_at>=start_at AND t.due_at<end_at),
      'eligible',(SELECT count(*) FROM public.tasks t WHERE t.organization_id=org AND t.assigned_to=_employee AND t.status<>'cancelled' AND t.due_at>=start_at AND t.due_at<end_at),
      'completed',(SELECT count(*) FROM public.tasks t WHERE t.organization_id=org AND t.assigned_to=_employee AND t.status='completed' AND t.completed_at<end_at AND t.due_at>=start_at AND t.due_at<end_at),
      'opportunities',(SELECT count(*) FROM public.crm_opportunities o WHERE o.organization_id=org AND o.employee_id=_employee AND o.stage NOT IN ('won','lost','cancelled') AND o.created_at<end_at AND private.crm_pipeline_remaining(o.id)>0)
    ) INTO result;
  ELSE
    WITH records(id,lead_id,title,detail,stamp) AS (
      SELECT l.id,l.id,coalesce(nullif(btrim(l.company_name),''),l.name),l.name,l.created_at
      FROM public.leads l WHERE l.organization_id=org AND l.deleted_at IS NULL AND l.created_at<end_at
        AND ((_section='created' AND l.created_by=_employee AND l.created_at>=start_at)
         OR (_section='assigned' AND l.owner_id=_employee))
      UNION ALL
      SELECT v.id,l.id,coalesce(nullif(btrim(l.company_name),''),l.name),coalesce(v.purpose,v.source),v.arrived_at
      FROM public.crm_customer_visits v JOIN public.leads l ON l.id=v.lead_id AND l.deleted_at IS NULL
      WHERE _section='visits' AND v.organization_id=org AND v.employee_id=_employee
        AND v.status='confirmed' AND v.arrived_at>=start_at AND v.arrived_at<end_at
      UNION ALL
      SELECT s.id,l.id,coalesce(nullif(btrim(l.company_name),''),l.name),s.total::text,s.ordered_on::timestamp AT TIME ZONE 'Asia/Dhaka'
      FROM public.crm_sales_orders s JOIN public.leads l ON l.id=s.lead_id AND l.deleted_at IS NULL
      WHERE _section='sales' AND s.organization_id=org AND s.employee_id=_employee AND s.status='confirmed'
        AND s.total IS NOT NULL AND s.ordered_on BETWEEN _from AND _to
      UNION ALL
      SELECT o.id,o.lead_id,o.name,o.stage,o.created_at FROM public.crm_opportunities o
      WHERE _section='opportunities' AND o.organization_id=org AND o.employee_id=_employee
        AND o.created_at>=start_at AND o.created_at<end_at
      UNION ALL
      SELECT a.id,l.id,coalesce(nullif(btrim(l.company_name),''),l.name),a.type::text,a.occurred_at
      FROM public.lead_activities a JOIN public.leads l ON l.id=a.lead_id AND l.deleted_at IS NULL
      WHERE _section='activity' AND a.organization_id=org AND a.user_id=_employee AND a.occurred_at>=start_at AND a.occurred_at<end_at
    )
    SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY stamp DESC,id),'[]') INTO result
    FROM (SELECT * FROM records ORDER BY stamp DESC,id LIMIT 10 OFFSET greatest(coalesce(_offset,0),0)) page;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.crm_member_activity(uuid,date,date,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_member_activity(uuid,date,date,text,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_member_stats()
RETURNS TABLE (user_id uuid, open_leads bigint, won_leads bigint, open_tasks bigint, overdue_tasks bigint, last_activity_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT p.id,
    (SELECT count(*) FROM public.leads l WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status NOT IN ('won','lost')),
    (SELECT count(*) FROM public.leads l WHERE l.owner_id = p.id AND l.deleted_at IS NULL AND l.status = 'won'),
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to = p.id AND t.status IN ('pending','in_progress')),
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to = p.id AND t.status IN ('pending','in_progress') AND t.due_at < now()),
    (SELECT max(a.occurred_at) FROM public.lead_activities a WHERE a.user_id = p.id)
  FROM public.profiles p
  WHERE p.organization_id=private.current_org() AND p.status IN ('active','suspended','deactivated')
    AND (p.id=auth.uid() OR private.is_org_admin() OR private.manages_user(p.id))
$$;


CREATE FUNCTION public.crm_reporting_team_today(_manager uuid)
RETURNS TABLE (id uuid, completed bigint, total bigint, visits bigint, created_leads bigint,
  sales_total text, pipeline_total text, location_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  WITH boundaries AS (
    SELECT (statement_timestamp() AT TIME ZONE 'Asia/Dhaka')::date AS day
  )
  SELECT r.employee_id,
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to=r.employee_id AND t.status='completed'
      AND t.due_at>=b.day::timestamp AT TIME ZONE 'Asia/Dhaka'
      AND t.due_at<(b.day+1)::timestamp AT TIME ZONE 'Asia/Dhaka'),
    (SELECT count(*) FROM public.tasks t WHERE t.assigned_to=r.employee_id AND t.status<>'cancelled'
      AND t.due_at>=b.day::timestamp AT TIME ZONE 'Asia/Dhaka'
      AND t.due_at<(b.day+1)::timestamp AT TIME ZONE 'Asia/Dhaka'),
    (SELECT count(*) FROM public.crm_customer_visits v WHERE v.employee_id=r.employee_id AND v.status='confirmed'
      AND v.arrived_at>=b.day::timestamp AT TIME ZONE 'Asia/Dhaka'),
    (SELECT count(*) FROM public.leads l WHERE l.created_by=r.employee_id AND l.deleted_at IS NULL
      AND l.created_at>=b.day::timestamp AT TIME ZONE 'Asia/Dhaka'),
    (SELECT coalesce(sum(s.total),0)::text FROM public.crm_sales_orders s
      WHERE s.employee_id=r.employee_id AND s.status='confirmed' AND s.ordered_on=b.day),
    (SELECT coalesce(sum(private.crm_pipeline_remaining(o.id)),0)::text FROM public.crm_opportunities o
      WHERE o.employee_id=r.employee_id AND o.stage NOT IN ('won','lost','cancelled')),
    (SELECT l.recorded_at FROM public.crm_latest_locations l WHERE l.user_id=r.employee_id)
  FROM public.crm_reporting_managers r CROSS JOIN boundaries b
  JOIN public.crm_map_members() m ON m.id=r.employee_id
  WHERE r.organization_id=private.current_org() AND r.manager_id=_manager
    AND (_manager=auth.uid() OR private.is_org_admin())
  ORDER BY r.employee_id
$$;
REVOKE ALL ON FUNCTION public.crm_reporting_team_today(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_reporting_team_today(uuid) TO authenticated;
