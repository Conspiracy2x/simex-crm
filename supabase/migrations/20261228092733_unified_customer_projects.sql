-- Run after workspace_release_hardening in one transaction. Review overlapping
-- legacy and opportunity estimates before applying. Never merge by title alone.
SET LOCAL lock_timeout='3s';
LOCK TABLE public.leads, public.crm_opportunities IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.leads l JOIN public.crm_opportunities o ON o.lead_id=l.id
   WHERE l.estimated_value>0 AND (o.estimated_value=l.estimated_value OR lower(btrim(o.name))=lower(btrim(l.project_type)))) THEN
   RAISE EXCEPTION 'Review possible duplicate lead and opportunity estimates before migration';
 END IF;
END $$;
-- Preserve the original lock fields even after a subsequent soft delete or loss.
ALTER TABLE public.leads DROP CONSTRAINT valid_locked_in_project,
 ADD CONSTRAINT valid_locked_in_project CHECK (locked_in_value IS NULL OR
 (locked_in_value>0 AND locked_in_value<>'NaN'::numeric AND locked_in_at IS NOT NULL AND lock_in_method IS NOT NULL));
REVOKE EXECUTE ON FUNCTION public.change_lead_lock_in(uuid,text,timestamptz,text,text),
 public.secured_projects(uuid,uuid,uuid,text,date,date,text,integer,boolean,boolean) FROM PUBLIC,anon,authenticated;
-- Keep previous unlock decisions durable without changing existing rows or audit data.
CREATE OR REPLACE FUNCTION private.guard_lead_lock_in() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN
      IF num_nonnulls(NEW.locked_in_value, NEW.locked_in_at, NEW.locked_in_by,
        NEW.lock_in_method, NEW.unlocked_at, NEW.unlocked_by, NEW.lock_change_reason) > 0 THEN
        RAISE EXCEPTION 'Historical project data is read-only' USING ERRCODE = '42501';
      END IF;
    ELSIF ROW(NEW.locked_in_value, NEW.locked_in_at, NEW.locked_in_by, NEW.lock_in_method,
        NEW.unlocked_at, NEW.unlocked_by, NEW.lock_change_reason) IS DISTINCT FROM
      ROW(OLD.locked_in_value, OLD.locked_in_at, OLD.locked_in_by, OLD.lock_in_method,
        OLD.unlocked_at, OLD.unlocked_by, OLD.lock_change_reason) THEN
      RAISE EXCEPTION 'Historical project data is read-only' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END $$;

-- Anchor the lead's original project to one opportunity. No invented responsible
-- employee or creator for historical imports. New submissions still require an employee.
ALTER TABLE public.crm_opportunities ADD COLUMN lead_project boolean NOT NULL DEFAULT false,
 ALTER COLUMN category_id DROP NOT NULL, ALTER COLUMN employee_id DROP NOT NULL,
 ALTER COLUMN created_by DROP NOT NULL,
 ADD CONSTRAINT crm_project_actor CHECK (lead_project OR (employee_id IS NOT NULL AND created_by IS NOT NULL));
CREATE UNIQUE INDEX crm_one_original_project ON public.crm_opportunities(lead_id) WHERE lead_project;
CREATE FUNCTION private.crm_original_project(l public.leads) RETURNS void
LANGUAGE sql SET search_path='' AS $$
 INSERT INTO public.crm_opportunities(organization_id,lead_id,name,estimated_value,employee_id,created_by,created_at,stage,lead_project)
 SELECT l.organization_id,l.id,left(coalesce(nullif(btrim(l.project_type),''),nullif(btrim(l.company_name),''),l.name),200),
 coalesce(l.estimated_value,0),l.owner_id,l.created_by,l.created_at,
 CASE WHEN l.status::text IN ('won','lost') THEN l.status::text WHEN l.status::text='proposal_sent' THEN 'quotation'
 WHEN l.status::text='negotiation' THEN 'negotiation' ELSE 'identified' END,true
 WHERE (l.estimated_value IS NOT NULL OR nullif(btrim(l.project_type),'') IS NOT NULL)
 ON CONFLICT (lead_id) WHERE lead_project DO NOTHING
$$;
REVOKE ALL ON FUNCTION private.crm_original_project(public.leads) FROM PUBLIC,anon,authenticated;
ALTER TABLE public.crm_opportunities DISABLE TRIGGER crm_notify_opportunity;
SELECT private.crm_original_project(l) FROM public.leads l WHERE l.deleted_at IS NULL AND
 (l.estimated_value IS NOT NULL OR nullif(btrim(l.project_type),'') IS NOT NULL);
ALTER TABLE public.crm_opportunities ENABLE TRIGGER crm_notify_opportunity;

CREATE FUNCTION private.crm_sync_original_project() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
 PERFORM private.crm_original_project(NEW);
 IF TG_OP='UPDATE' THEN
  UPDATE public.crm_opportunities SET
    name=CASE WHEN NEW.project_type IS DISTINCT FROM OLD.project_type THEN left(coalesce(nullif(btrim(NEW.project_type),''),name),200) ELSE name END,
    estimated_value=coalesce(NEW.estimated_value,0),
    stage=CASE WHEN NEW.status::text IN ('lost','won') THEN NEW.status::text
          WHEN OLD.status::text IN ('lost','won') AND stage=OLD.status::text THEN 'identified' ELSE stage END,
    updated_at=now()
  WHERE lead_id=NEW.id AND lead_project AND (NEW.project_type IS DISTINCT FROM OLD.project_type
    OR NEW.estimated_value IS DISTINCT FROM OLD.estimated_value OR NEW.status IS DISTINCT FROM OLD.status);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.crm_sync_original_project() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER crm_original_project_sync AFTER INSERT OR UPDATE OF project_type,estimated_value,status,deleted_at ON public.leads
 FOR EACH ROW EXECUTE FUNCTION private.crm_sync_original_project();

CREATE OR REPLACE FUNCTION public.crm_save_opportunity(_id uuid, _lead uuid, _data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); prev public.crm_opportunities; result uuid;
  employee uuid:=(_data->>'employee_id')::uuid; category uuid:=nullif(_data->>'category_id','')::uuid;
  request uuid:=nullif(_data->>'request_id','')::uuid;
  linked_task uuid:=nullif(_data->>'task_id','')::uuid;
  extra uuid[];
BEGIN
  IF NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Customer contribution access required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.leads WHERE id=_lead AND organization_id=org AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO prev FROM public.crm_opportunities WHERE id=_id AND lead_id=_lead AND organization_id=org FOR UPDATE;
  IF _id IS NOT NULL AND NOT FOUND THEN RAISE EXCEPTION 'Opportunity unavailable' USING ERRCODE='42501'; END IF;
  IF prev.lead_project AND NOT private.can_edit_lead(_lead) THEN
    RAISE EXCEPTION 'Lead edit permission required' USING ERRCODE='42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.crm_opportunities p WHERE p.lead_id=_lead AND p.id IS DISTINCT FROM _id
    AND lower(btrim(p.name))=lower(btrim(_data->>'name'))
    AND NOT (_id IS NULL AND p.created_by IS NOT DISTINCT FROM actor AND request IS NOT NULL AND p.request_id IS NOT DISTINCT FROM request)) THEN
    RAISE EXCEPTION 'A project with this name already exists for this customer';
  END IF;
  IF employee IS NULL OR (
    employee IS DISTINCT FROM prev.employee_id AND NOT EXISTS(
      SELECT 1 FROM public.profiles p WHERE p.id=employee AND p.organization_id=org AND p.status='active'
        AND (p.id=actor OR private.is_org_admin() OR private.manages_user(p.id))
    )
  ) THEN RAISE EXCEPTION 'Responsible employee unavailable' USING ERRCODE='42501'; END IF;
  IF (category IS DISTINCT FROM prev.category_id AND NOT EXISTS(
    SELECT 1 FROM public.crm_product_categories p WHERE p.id=category AND p.organization_id=org AND p.active
  )) THEN RAISE EXCEPTION 'Choose an active product category'; END IF;
  SELECT coalesce(array_agg(DISTINCT category_id),'{}') INTO extra
  FROM (SELECT value::uuid AS category_id FROM jsonb_array_elements_text(coalesce(_data->'additional_categories','[]'))) x
  WHERE category_id IS DISTINCT FROM category;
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
  IF prev.lead_project THEN
    IF EXISTS (SELECT 1 FROM public.leads WHERE id=_lead AND status::text IN ('lost','won') AND status::text<>_data->>'stage') THEN
      RAISE EXCEPTION 'Reopen this customer before changing the original project stage';
    END IF;
    UPDATE public.leads SET project_type=btrim(_data->>'name'),estimated_value=(_data->>'estimated_value')::numeric WHERE id=_lead;
  END IF;
  PERFORM private.write_audit(org,'lead.opportunity_saved','lead',_lead,NULL,jsonb_build_object('opportunity_id',result));
  RETURN result;
END $$;
CREATE OR REPLACE FUNCTION private.crm_pipeline_remaining(_opportunity uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT CASE WHEN coalesce(bool_or(NOT private.crm_sales_read(s.id)) FILTER (WHERE s.id IS NOT NULL),false)
    THEN NULL ELSE greatest(o.estimated_value-coalesce(sum(s.total),0),0) END
  FROM public.crm_opportunities o
  LEFT JOIN public.crm_sales_orders s ON (s.opportunity_id=o.id OR (s.opportunity_id IS NULL AND o.lead_project AND s.project_id=o.lead_id))
   AND s.organization_id=o.organization_id AND s.status='confirmed' AND s.total IS NOT NULL
  WHERE o.id=_opportunity AND o.organization_id=private.current_org() AND private.can_view_lead(o.lead_id)
    AND EXISTS (SELECT 1 FROM public.leads l WHERE l.id=o.lead_id AND l.deleted_at IS NULL)
  GROUP BY o.estimated_value
$$;
CREATE OR REPLACE FUNCTION public.crm_map_last_visits()
RETURNS TABLE (lead_id uuid, location_id uuid, latest timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT v.lead_id, CASE WHEN loc.is_primary THEN NULL ELSE v.location_id END,max(v.arrived_at)
  FROM public.crm_customer_visits v JOIN public.leads l ON l.id=v.lead_id
  LEFT JOIN public.crm_customer_locations loc ON loc.id=v.location_id AND loc.lead_id=v.lead_id
  WHERE v.organization_id=(SELECT private.current_org()) AND l.deleted_at IS NULL AND v.status='confirmed'
  GROUP BY 1,2
$$;
-- Only an explicit primary membership with a single active manager is unambiguous.
-- An explicit reporting row, including a null manager, always takes precedence.
CREATE OR REPLACE FUNCTION public.crm_map_members()
RETURNS TABLE (id uuid, manager_id uuid, has_assignment boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH verified AS (
   SELECT t.organization_id,t.team_id,min(t.user_id::text)::uuid AS manager_id
   FROM public.team_memberships t JOIN public.profiles p ON p.id=t.user_id AND p.organization_id=t.organization_id
   JOIN public.user_roles u ON u.user_id=t.user_id AND u.organization_id=t.organization_id
   JOIN public.teams team ON team.id=t.team_id AND team.organization_id=t.organization_id AND team.is_active
   WHERE t.organization_id=private.current_org() AND t.role::text='manager' AND u.role::text='manager' AND p.status='active'
   GROUP BY t.organization_id,t.team_id HAVING count(DISTINCT t.user_id)=1
  )
  SELECT p.id, CASE WHEN private.is_org_admin() OR effective.manager_id=auth.uid() OR (p.id=auth.uid() AND r.employee_id IS NOT NULL)
    THEN effective.manager_id END, r.employee_id IS NOT NULL
  FROM public.profiles p
  LEFT JOIN public.crm_reporting_managers r ON r.employee_id=p.id AND r.organization_id=p.organization_id
  LEFT JOIN public.team_memberships m ON m.user_id=p.id AND m.organization_id=p.organization_id AND m.team_id=p.primary_team_id AND m.is_primary AND EXISTS(SELECT 1 FROM public.user_roles u WHERE u.user_id=p.id AND u.organization_id=p.organization_id AND u.role::text='employee')
  LEFT JOIN verified v ON v.organization_id=p.organization_id AND v.team_id=m.team_id
  CROSS JOIN LATERAL (SELECT CASE WHEN r.employee_id IS NOT NULL THEN r.manager_id ELSE v.manager_id END AS manager_id) effective
  WHERE p.organization_id=private.current_org() AND p.status='active'
    AND (p.id=auth.uid() OR private.is_org_admin() OR private.manages_user(p.id))
$$;
CREATE OR REPLACE FUNCTION public.crm_reporting_team_today(_manager uuid)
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
  FROM (SELECT m.id AS employee_id,m.manager_id FROM public.crm_map_members() m
    JOIN public.user_roles u ON u.user_id=m.id AND u.organization_id=private.current_org() AND u.role::text='employee') r
  CROSS JOIN boundaries b WHERE r.manager_id=_manager AND (_manager=auth.uid() OR private.is_org_admin())
  ORDER BY r.employee_id
$$;
NOTIFY pgrst,'reload schema';
