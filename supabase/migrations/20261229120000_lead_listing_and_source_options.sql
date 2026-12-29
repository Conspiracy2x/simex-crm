-- Additive migration: no changes to existing lead records or RLS policies.
CREATE FUNCTION public.crm_create_lead_source(_label text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); label_text text:=btrim(_label); saved public.crm_dropdown_options;
BEGIN
  IF label_text IS NULL OR length(label_text) NOT BETWEEN 1 AND 120 OR label_text ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Enter a source name of 1–120 characters';
  END IF;
  INSERT INTO public.crm_dropdown_options(organization_id,kind,label,position)
  VALUES(org,'lead_source',label_text,1000)
  ON CONFLICT (organization_id,kind,lower(btrim(label))) DO NOTHING
  RETURNING * INTO saved;
  IF saved.id IS NULL THEN
    SELECT * INTO saved FROM public.crm_dropdown_options
    WHERE organization_id=org AND kind='lead_source' AND lower(btrim(label))=lower(label_text);
  ELSE
    PERFORM private.write_audit(org,'workflow.option_saved','workflow_option',saved.id,NULL,
      jsonb_build_object('kind','lead_source','label',saved.label));
    PERFORM realtime.send('{}','workflow_options_changed','secured-projects:'||org::text,true);
  END IF;
  IF saved.id IS NULL OR NOT saved.active THEN RAISE EXCEPTION 'This source is archived; contact an administrator'; END IF;
  RETURN saved.label;
END $$;
REVOKE ALL ON FUNCTION public.crm_create_lead_source(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_create_lead_source(text) TO authenticated;

-- All relations are queried as the requesting user: existing RLS, including shared
-- customer access, visit visibility and project permissions, remains authoritative.
CREATE FUNCTION public.crm_lead_listing(_filters jsonb DEFAULT '{}',_offset integer DEFAULT 0,
  _limit integer DEFAULT 25,_sort text DEFAULT 'updated_at',_asc boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
WITH scoped AS MATERIALIZED (
  SELECT l.* FROM public.leads l WHERE l.deleted_at IS NULL AND l.organization_id=private.current_org()
), visits AS (
  SELECT v.lead_id,max(v.arrived_at) AS last_visit FROM public.crm_customer_visits v
  JOIN scoped l ON l.id=v.lead_id WHERE v.status='confirmed' GROUP BY v.lead_id
), filtered AS MATERIALIZED (
  SELECT l.*,v.last_visit FROM scoped l LEFT JOIN visits v ON v.lead_id=l.id
  WHERE (coalesce(_filters->>'q','')='' OR strpos(lower(concat_ws(' ',l.name,l.company_name,l.phone,l.address,l.contact_person,l.email,l.source)),lower(_filters->>'q'))>0)
    AND (coalesce(_filters->>'company','')='' OR strpos(lower(l.company_name),lower(_filters->>'company'))>0)
    AND (coalesce(_filters->>'phone','')='' OR strpos(l.phone,_filters->>'phone')>0)
    AND (coalesce(jsonb_array_length(_filters->'statuses'),0)=0 OR (_filters->'statuses') ? l.status::text)
    AND (coalesce(jsonb_array_length(_filters->'priorities'),0)=0 OR (_filters->'priorities') ? l.priority::text)
    AND (coalesce(_filters->>'teamId','')='' OR l.team_id::text=_filters->>'teamId')
    AND (coalesce(_filters->>'ownerId','')='' OR l.owner_id::text=_filters->>'ownerId')
    AND (coalesce(_filters->>'creatorId','')='' OR l.created_by::text=_filters->>'creatorId')
    AND (coalesce(_filters->>'territoryId','')='' OR l.territory_id::text=_filters->>'territoryId')
    AND (coalesce(_filters->>'categoryId','')='' OR l.company_category_id::text=_filters->>'categoryId')
    AND (coalesce(_filters->>'source','')='' OR lower(btrim(l.source))=lower(btrim(_filters->>'source')))
    AND (coalesce(_filters->>'relationship','')='' OR l.relationship_type::text=_filters->>'relationship')
    AND (coalesce(_filters->>'managerId','')='' OR l.owner_id::text=_filters->>'managerId' OR EXISTS
      (SELECT 1 FROM public.crm_map_members() m WHERE m.id=l.owner_id AND m.manager_id::text=_filters->>'managerId'))
    AND (NOT coalesce((_filters->>'unassigned')::boolean,false) OR l.owner_id IS NULL)
    AND (NOT coalesce((_filters->>'assigned')::boolean,false) OR l.owner_id IS NOT NULL)
    AND (NOT coalesce((_filters->>'due')::boolean,false) OR l.next_follow_up_at<=now())
    AND (coalesce(_filters->>'createdFrom','')='' OR l.created_at>=((_filters->>'createdFrom')::date::timestamp AT TIME ZONE 'Asia/Dhaka'))
    AND (coalesce(_filters->>'createdTo','')='' OR l.created_at<(((_filters->>'createdTo')::date+1)::timestamp AT TIME ZONE 'Asia/Dhaka'))
    AND (coalesce(_filters->>'followUpFrom','')='' OR l.next_follow_up_at>=((_filters->>'followUpFrom')::date::timestamp AT TIME ZONE 'Asia/Dhaka'))
    AND (coalesce(_filters->>'followUpTo','')='' OR l.next_follow_up_at<(((_filters->>'followUpTo')::date+1)::timestamp AT TIME ZONE 'Asia/Dhaka'))
    AND (coalesce(_filters->>'visit','')='' OR (_filters->>'visit'='recent' AND v.last_visit>=now()-interval '7 days') OR (_filters->>'visit'='never' AND v.last_visit IS NULL))
    AND (coalesce(_filters->>'mapped','')='' OR (_filters->>'mapped'='yes' AND l.latitude IS NOT NULL AND l.longitude IS NOT NULL) OR (_filters->>'mapped'='no' AND (l.latitude IS NULL OR l.longitude IS NULL)))
    AND (coalesce(_filters->>'projects','')='' OR EXISTS (SELECT 1 FROM public.crm_opportunities o WHERE o.lead_id=l.id AND o.stage NOT IN ('won','lost','cancelled') AND private.crm_pipeline_remaining(o.id)>0)=(_filters->>'projects'='yes'))
), paged AS (
  SELECT f.* FROM filtered f ORDER BY
    CASE WHEN _asc THEN CASE _sort WHEN 'name' THEN f.name WHEN 'status' THEN f.status::text WHEN 'priority' THEN f.priority::text END END ASC NULLS LAST,
    CASE WHEN NOT _asc THEN CASE _sort WHEN 'name' THEN f.name WHEN 'status' THEN f.status::text WHEN 'priority' THEN f.priority::text END END DESC NULLS LAST,
    CASE WHEN _asc THEN CASE _sort WHEN 'created_at' THEN f.created_at WHEN 'next_follow_up_at' THEN f.next_follow_up_at WHEN 'updated_at' THEN f.updated_at END END ASC NULLS LAST,
    CASE WHEN NOT _asc THEN CASE _sort WHEN 'created_at' THEN f.created_at WHEN 'next_follow_up_at' THEN f.next_follow_up_at WHEN 'updated_at' THEN f.updated_at END END DESC NULLS LAST,
    f.id
  OFFSET greatest(_offset,0) LIMIT least(greatest(_limit,1),500)
), sources AS (
  SELECT min(btrim(source)) AS label,count(*) AS count FROM scoped WHERE nullif(btrim(source),'') IS NOT NULL GROUP BY lower(btrim(source))
)
SELECT jsonb_build_object('rows',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('estimated_value_text',p.estimated_value::text)) FROM paged p),'[]'),
  'count',(SELECT count(*) FROM filtered),
  'summary',(SELECT jsonb_build_object('total',count(*),'assigned',count(*) FILTER(WHERE owner_id IS NOT NULL),'unassigned',count(*) FILTER(WHERE owner_id IS NULL),'due',count(*) FILTER(WHERE next_follow_up_at<=now())) FROM scoped),
  'sources',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.label) FROM sources s),'[]'));
$$;
REVOKE ALL ON FUNCTION public.crm_lead_listing(jsonb,integer,integer,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_lead_listing(jsonb,integer,integer,text,boolean) TO authenticated;
