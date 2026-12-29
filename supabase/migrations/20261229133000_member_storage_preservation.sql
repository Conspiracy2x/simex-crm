-- Preserve referenced customer files through the Storage API. No Storage metadata writes.
SET LOCAL lock_timeout='3s';
CREATE TABLE private.member_storage_copies(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 target uuid NOT NULL REFERENCES private.member_retirements(target),
 organization_id uuid NOT NULL,
 bucket text NOT NULL CHECK(bucket IN ('lead-assets','crm-customer-logos')),
 source_path text NOT NULL,
 destination_path text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','switching','switched','removed')),
 UNIQUE(bucket,source_path), UNIQUE(bucket,destination_path)
);
ALTER TABLE private.member_storage_copies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.member_storage_copies FROM PUBLIC,anon,authenticated;

-- Only known, retained, organization-scoped records are eligible.
CREATE FUNCTION private.member_preservable_storage(u uuid, org uuid, files text[])
RETURNS TABLE(bucket text,path text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.bucket_id,b.name FROM storage.objects b
 WHERE b.owner_id=u::text AND (
 (b.bucket_id='lead-assets' AND NOT b.name=ANY(files)
  AND EXISTS(SELECT FROM public.lead_assets a JOIN public.leads l ON l.id=a.lead_id
    WHERE a.organization_id=org AND l.organization_id=org AND a.ready AND a.storage_path=b.name
    AND b.name=org::text||'/'||a.lead_id::text||'/'||a.id::text)
  AND NOT EXISTS(SELECT FROM public.comm_attachments c WHERE c.bucket='lead-assets' AND c.storage_path=b.name AND c.organization_id<>org))
 OR (b.bucket_id='crm-customer-logos' AND EXISTS(SELECT FROM public.crm_customer_logos c
   WHERE c.organization_id=org AND c.storage_path=b.name AND
   b.name ~ ('^'||org::text||'/'||c.lead_id::text||'/[0-9a-f-]{36}[.](png|jpg|webp)$')))
 )
$$;
REVOKE ALL ON FUNCTION private.member_preservable_storage(uuid,uuid,text[]) FROM PUBLIC,anon,authenticated;

-- Browser writes are paused for these two paths until the verified copy has been switched.
CREATE FUNCTION private.member_storage_locked(b text,p text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT FROM private.member_storage_copies c WHERE c.bucket=b AND
 (c.source_path=p OR c.destination_path=p) AND c.state<>'removed')
$$;
REVOKE ALL ON FUNCTION private.member_storage_locked(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.member_storage_locked(text,text) TO authenticated;
CREATE POLICY member_copy_delete_guard ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING(NOT private.member_storage_locked(bucket_id,name));
CREATE POLICY member_copy_update_guard ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(NOT private.member_storage_locked(bucket_id,name)) WITH CHECK(NOT private.member_storage_locked(bucket_id,name));
CREATE POLICY member_copy_insert_guard ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK(NOT private.member_storage_locked(bucket_id,name));

CREATE FUNCTION private.member_copy_reference_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE item private.member_storage_copies;
BEGIN
 SELECT * INTO item FROM private.member_storage_copies c WHERE c.bucket=TG_ARGV[0]
 AND c.state<>'removed' AND OLD.storage_path IN(c.source_path,c.destination_path);
 IF FOUND THEN
  IF TG_OP='UPDATE' AND (NEW.storage_path=OLD.storage_path OR
    (item.state='switching' AND OLD.storage_path=item.source_path AND NEW.storage_path=item.destination_path)) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'File preservation is in progress; retry later';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.member_copy_reference_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER member_copy_asset_guard BEFORE DELETE OR UPDATE OF storage_path ON public.lead_assets
 FOR EACH ROW EXECUTE FUNCTION private.member_copy_reference_guard('lead-assets');
CREATE TRIGGER member_copy_logo_guard BEFORE DELETE OR UPDATE OF storage_path ON public.crm_customer_logos
 FOR EACH ROW EXECUTE FUNCTION private.member_copy_reference_guard('crm-customer-logos');

-- New communications cannot reference an old object after the atomic reference switch.
CREATE FUNCTION private.member_copy_comm_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.bucket='lead-assets' AND EXISTS(SELECT FROM private.member_storage_copies c
   WHERE c.bucket=NEW.bucket AND c.source_path=NEW.storage_path AND c.state IN ('switched','removed'))
 THEN RAISE EXCEPTION 'Attachment moved; reload the attachment and retry'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.member_copy_comm_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER member_copy_comm_guard BEFORE INSERT OR UPDATE OF storage_path,bucket ON public.comm_attachments
 FOR EACH ROW EXECUTE FUNCTION private.member_copy_comm_guard();
CREATE OR REPLACE FUNCTION private.member_plan(u uuid,org uuid,expanded boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE customers uuid[]; sales uuid[]; projects uuid[]; work uuid[]; visits uuid[]; meetings uuid[];
 preservable jsonb; files text[]; pictures text[]; reports uuid[]; counts jsonb; snapshot jsonb;
BEGIN
 SELECT coalesce(array_agg(l.id ORDER BY l.id),'{}') INTO customers FROM public.leads l
 WHERE expanded AND l.organization_id=org AND l.created_by=u AND l.owner_id=u AND l.deleted_at IS NULL
 AND NOT EXISTS(SELECT FROM public.lead_collaborators c WHERE c.lead_id=l.id)
 AND NOT EXISTS(SELECT FROM public.lead_activities a WHERE a.lead_id=l.id AND a.user_id IS DISTINCT FROM u)
 AND NOT EXISTS(SELECT FROM public.lead_assignments a WHERE a.lead_id=l.id AND (a.previous_owner_id<>u OR a.new_owner_id<>u))
 AND NOT EXISTS(SELECT FROM public.lead_assets a WHERE a.lead_id=l.id AND
   (a.uploaded_by<>u OR a.organization_id<>org OR NOT a.ready OR a.storage_path<>org::text||'/'||l.id::text||'/'||a.id::text
    OR EXISTS(SELECT FROM public.comm_attachments x WHERE x.source_asset_id=a.id OR x.saved_asset_id=a.id OR (x.bucket='lead-assets' AND x.storage_path=a.storage_path))
    OR EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id='lead-assets' AND b.name=a.storage_path AND b.owner_id IS DISTINCT FROM u::text)))
 AND NOT EXISTS(SELECT FROM public.crm_customer_logos logo WHERE logo.lead_id=l.id)
 AND NOT EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id='crm-sales-documents' AND split_part(b.name,'/',1)=org::text AND (
    EXISTS(SELECT FROM public.crm_sales_orders so WHERE so.lead_id=l.id AND so.id::text=split_part(b.name,'/',2))
    OR EXISTS(SELECT FROM public.crm_customer_meetings cm WHERE cm.lead_id=l.id AND cm.id::text=split_part(b.name,'/',3))))
 AND NOT EXISTS(SELECT FROM public.comm_conversations c WHERE c.lead_id=l.id)
 AND NOT EXISTS(SELECT FROM public.crm_historical_supplies h WHERE l.id IN(h.lead_id,h.project_id))
 AND NOT EXISTS(SELECT FROM public.crm_customer_meetings m WHERE m.lead_id=l.id AND (m.recorded_by<>u OR NOT m.participants<@ARRAY[u]))
 AND NOT EXISTS(SELECT FROM public.crm_customer_visits v WHERE v.lead_id=l.id AND v.employee_id<>u)
 AND NOT EXISTS(SELECT FROM public.tasks t WHERE t.lead_id=l.id AND (t.created_by IS DISTINCT FROM u OR t.assigned_to IS DISTINCT FROM u))
 AND NOT EXISTS(SELECT FROM public.crm_opportunities o WHERE o.lead_id=l.id AND (o.created_by IS DISTINCT FROM u OR o.employee_id IS DISTINCT FROM u))
 AND NOT EXISTS(SELECT FROM public.crm_sales_orders s WHERE l.id IN(s.lead_id,s.project_id) AND
  (s.employee_id<>u OR s.created_by<>u OR s.approved_by<>u OR s.lead_id<>l.id OR s.project_id<>l.id OR EXISTS(SELECT FROM public.crm_deliveries d WHERE d.order_id=s.id)));
 SELECT ARRAY(SELECT id FROM public.crm_sales_orders WHERE organization_id=org AND lead_id=ANY(customers) ORDER BY id) INTO sales;
 SELECT ARRAY(SELECT id FROM public.crm_opportunities o WHERE organization_id=org AND lead_id=ANY(customers) AND NOT lead_project
   AND NOT EXISTS(SELECT FROM public.crm_sales_orders s WHERE s.opportunity_id=o.id AND NOT s.id=ANY(sales)) ORDER BY id) INTO projects;
 SELECT ARRAY(SELECT id FROM public.tasks t WHERE expanded AND organization_id=org AND created_by=u AND assigned_to=u AND (lead_id IS NULL OR lead_id=ANY(customers))
   AND NOT EXISTS(SELECT FROM public.crm_opportunities o WHERE o.task_id=t.id)
   AND NOT EXISTS(SELECT FROM public.crm_customer_visits v WHERE t.id IN(v.task_id,v.follow_up_task_id)) ORDER BY id) INTO work;
 SELECT ARRAY(SELECT id FROM public.crm_customer_visits WHERE organization_id=org AND lead_id=ANY(customers) AND employee_id=u ORDER BY id) INTO visits;
 SELECT ARRAY(SELECT id FROM public.crm_customer_meetings WHERE organization_id=org AND lead_id=ANY(customers) AND recorded_by=u ORDER BY id) INTO meetings;
 SELECT ARRAY(SELECT storage_path FROM public.lead_assets WHERE lead_id=ANY(customers) AND uploaded_by=u ORDER BY storage_path) INTO files;
 SELECT ARRAY(SELECT name FROM storage.objects WHERE bucket_id='profile-pictures' AND split_part(name,'/',1)=u::text AND (owner_id=u::text OR owner_id IS NULL) ORDER BY name) INTO pictures;
 SELECT ARRAY(SELECT id FROM public.crm_map_members() WHERE manager_id=u ORDER BY id) INTO reports;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bucket',p.bucket,'path',p.path) ORDER BY p.bucket,p.path),'[]'::jsonb)
 INTO preservable FROM private.member_preservable_storage(u,org,files) p;
 SELECT jsonb_build_object(
 'Owned leads', (SELECT count(*) FROM public.leads WHERE organization_id=org AND owner_id=u AND deleted_at IS NULL),
 'Created leads',(SELECT count(*) FROM public.leads WHERE organization_id=org AND created_by=u),
 'Retain leads',(SELECT count(*) FROM public.leads WHERE organization_id=org AND deleted_at IS NULL AND (owner_id=u OR created_by=u) AND NOT id=ANY(customers)),
 'Retain active projects',(SELECT count(*) FROM public.crm_opportunities p WHERE p.organization_id=org AND p.employee_id=u AND p.stage NOT IN ('won','lost','cancelled') AND private.crm_pipeline_remaining(p.id)>0 AND NOT p.lead_id=ANY(customers)),
 'Sales',(SELECT count(*) FROM public.crm_sales_orders WHERE organization_id=org AND (employee_id=u OR created_by=u)),
 'Sales BDT',(SELECT coalesce(sum(total),0)::text FROM public.crm_sales_orders WHERE organization_id=org AND (employee_id=u OR created_by=u)),
 'Active projects',count(*),'Pipeline BDT',coalesce(sum(private.crm_pipeline_remaining(o.id)),0)::text,
 'Tasks',(SELECT count(*) FROM public.tasks WHERE organization_id=org AND (assigned_to=u OR created_by=u)),
 'Visits',(SELECT count(*) FROM public.crm_customer_visits WHERE organization_id=org AND employee_id=u),
 'Meetings',(SELECT count(*) FROM public.crm_customer_meetings WHERE organization_id=org AND recorded_by=u),
 'Retain lead files',(SELECT count(*) FROM public.lead_assets WHERE organization_id=org AND uploaded_by=u AND NOT storage_path=ANY(files)),
 'Delete exclusive files',cardinality(files),
 'Preserve protected files',jsonb_array_length(preservable),
 'Blocking storage references',(SELECT count(*) FROM storage.objects b WHERE (b.owner_id=u::text OR to_jsonb(b)->>'owner'=u::text) AND NOT
  ((b.bucket_id='profile-pictures' AND b.name=ANY(pictures)) OR (b.bucket_id='lead-assets' AND b.name=ANY(files)) OR EXISTS(SELECT FROM private.member_preservable_storage(u,org,files) p WHERE p.bucket=b.bucket_id AND p.path=b.name))),
 'Remove last position',(SELECT count(*) FROM public.crm_latest_locations WHERE user_id=u),
 'Unassign territories',(SELECT count(*) FROM public.territories WHERE assigned_to=u),
 'Unassign tasks',(SELECT count(*) FROM public.tasks WHERE organization_id=org AND assigned_to=u AND status IN ('pending','in_progress') AND NOT id=ANY(work)),
 'Unassign leads',(SELECT count(*) FROM public.leads WHERE organization_id=org AND owner_id=u AND deleted_at IS NULL AND NOT id=ANY(customers)),
 'Remove collaborations',(SELECT count(*) FROM public.lead_collaborators WHERE user_id=u),
 'Affected pipeline BDT',(SELECT coalesce(sum(private.crm_pipeline_remaining(id)),0)::text FROM public.crm_opportunities WHERE lead_id=ANY(customers) AND stage NOT IN ('won','lost','cancelled')),
 'Remove location samples',(SELECT count(*) FROM public.employee_locations WHERE user_id=u),
 'Remove profile pictures',cardinality(pictures),'Remove memberships',(SELECT count(*) FROM public.team_memberships WHERE user_id=u),
 'Remove personal notes',(SELECT count(*) FROM public.personal_notes WHERE user_id=u),
 'Reassign reports',cardinality(reports),'Archive leads',cardinality(customers),'Delete sales',cardinality(sales),
 'Delete sales BDT',(SELECT coalesce(sum(total),0)::text FROM public.crm_sales_orders WHERE id=ANY(sales) AND status='confirmed'),
 'Delete projects',cardinality(projects),'Delete visits',cardinality(visits),'Delete meetings',cardinality(meetings),'Delete tasks',cardinality(work))
 INTO counts FROM public.crm_opportunities o WHERE o.organization_id=org AND o.employee_id=u AND stage NOT IN ('won','lost','cancelled') AND private.crm_pipeline_remaining(o.id)>0;
 snapshot:=jsonb_build_object('counts',counts,'leads',customers,'orders',sales,'projects',projects,'tasks',work,'visits',visits,'meetings',meetings,'pictures',pictures,'files',files,'reports',reports,'preservable',preservable);
 RETURN snapshot||jsonb_build_object('revision',md5(snapshot::text||
   (SELECT to_jsonb(p)::text FROM public.profiles p WHERE p.id=u)||
   (SELECT role::text FROM public.user_roles WHERE user_id=u)||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.id) FROM public.tasks t WHERE organization_id=org AND (assigned_to=u OR created_by=u)),'')||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.id) FROM public.crm_opportunities t WHERE organization_id=org AND (employee_id=u OR created_by=u)),'')||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.id) FROM public.crm_customer_visits t WHERE organization_id=org AND employee_id=u),'')||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.id) FROM public.crm_customer_meetings t WHERE organization_id=org AND recorded_by=u),'')||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.name) FROM storage.objects t WHERE owner_id=u::text),'')||
   coalesce((SELECT string_agg(md5(to_jsonb(t)::text),',' ORDER BY t.id) FROM public.crm_sales_items t WHERE order_id=ANY(sales)),'')||
   coalesce((SELECT string_agg(id::text||updated_at::text,',' ORDER BY id) FROM public.leads WHERE organization_id=org AND (owner_id=u OR created_by=u)),'')||
   coalesce((SELECT string_agg(id::text||updated_at::text,',' ORDER BY id) FROM public.crm_sales_orders WHERE organization_id=org AND (employee_id=u OR created_by=u)),'')));
END $$;
REVOKE ALL ON FUNCTION private.member_plan(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.crm_member_preview(_target uuid,_scope text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); plan jsonb; job private.member_retirements;
BEGIN
 IF NOT private.is_owner() OR _target=auth.uid() OR _scope IS NULL OR _scope NOT IN ('account','exclusive')
 OR NOT EXISTS(SELECT FROM public.profiles WHERE id=_target AND organization_id=org AND status IN ('active','suspended','deactivated'))
 THEN RAISE EXCEPTION 'Developer and eligible member required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM private.member_retirements WHERE target=_target;
 IF FOUND THEN RETURN jsonb_build_object('scope',job.scope,'revision',job.revision,'counts',job.counts,'result',job.result,'reports','[]'::jsonb); END IF;
 plan:=private.member_plan(_target,org,_scope='exclusive');
 RETURN jsonb_build_object('scope',_scope,'counts',plan->'counts','reports',plan->'reports','revision',plan->>'revision',
 'blockedBuckets',coalesce((SELECT jsonb_agg(DISTINCT b.bucket_id) FROM storage.objects b WHERE (b.owner_id=_target::text OR to_jsonb(b)->>'owner'=_target::text)
 AND NOT (b.bucket_id='profile-pictures' AND b.name IN(SELECT jsonb_array_elements_text(plan->'pictures')))
 AND NOT (b.bucket_id='lead-assets' AND b.name IN(SELECT jsonb_array_elements_text(plan->'files')))
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(plan->'preservable') p WHERE p->>'bucket'=b.bucket_id AND p->>'path'=b.name)),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.crm_member_retire(_actor uuid,_target uuid,_scope text,_revision text,_manager uuid,_confirm text,_step text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE org uuid; job private.member_retirements; plan jsonb; reports uuid[];
BEGIN
 IF _actor IS NULL OR _target IS NULL OR _actor=_target OR _confirm IS DISTINCT FROM 'DELETE'
 OR _scope IS NULL OR _scope NOT IN ('account','exclusive') OR _manager=_target THEN RAISE EXCEPTION 'Invalid confirmation'; END IF;
 PERFORM set_config('request.jwt.claim.sub',_actor::text,true);
 org:=private.require_active();
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id AND r.organization_id=p.organization_id
 WHERE p.id=_actor AND p.status='active' AND r.role='developer' AND p.organization_id=org FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Developer required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=_target AND organization_id=org AND status IN ('active','suspended','deactivated') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Member unavailable'; END IF;
 SELECT * INTO job FROM private.member_retirements WHERE target=_target FOR UPDATE;
 IF FOUND THEN
  IF job.revision IS DISTINCT FROM _revision OR job.scope<>_scope THEN RAISE EXCEPTION 'Review impact again'; END IF;
  IF job.completed_at IS NOT NULL THEN RETURN '{"done":true}'; END IF;
  IF _step='verify_storage' THEN
   IF EXISTS(SELECT FROM private.member_storage_copies WHERE target=_target AND state<>'removed') OR EXISTS(SELECT FROM storage.objects b WHERE b.owner_id=_target::text OR to_jsonb(b)->>'owner'=_target::text)
   THEN RAISE EXCEPTION 'Storage references still depend on member'; END IF;
   RETURN '{"done":false}';
  END IF;
  IF _step='finish' THEN
   IF EXISTS(SELECT FROM private.member_storage_copies WHERE target=_target AND state<>'removed') OR EXISTS(SELECT FROM storage.objects b WHERE b.owner_id=_target::text OR to_jsonb(b)->>'owner'=_target::text) OR EXISTS(SELECT FROM auth.users WHERE id=_target) OR EXISTS(SELECT FROM storage.objects WHERE (bucket_id='profile-pictures' AND name=ANY(job.pictures)) OR (bucket_id='lead-assets' AND name=ANY(job.files)))
   THEN RAISE EXCEPTION 'Removal incomplete'; END IF;
   UPDATE public.profiles SET cleanup_completed_at=now() WHERE id=_target;
   UPDATE private.member_retirements SET result='complete',completed_at=now(),pictures='{}',files='{}' WHERE target=_target;
   PERFORM private.write_audit(org,'member.deleted','profile',_target,NULL,jsonb_build_object('scope',job.scope,'counts',job.counts));
   RETURN '{"done":true}';
  ELSIF _step IN ('storage_failed','auth_failed') THEN
   UPDATE private.member_retirements SET result=_step WHERE target=_target;
   RETURN '{"done":false}';
  END IF;
 ELSE
  IF _step IS DISTINCT FROM 'prepare' THEN RAISE EXCEPTION 'Missing removal'; END IF;
  -- Serialize the short manifest comparison and writes, never the network calls.
  LOCK TABLE public.leads,public.tasks,public.crm_sales_orders,public.crm_sales_items,public.crm_deliveries,
   public.crm_opportunities,public.crm_customer_visits,public.crm_customer_meetings,public.lead_assets,
   public.lead_collaborators,public.lead_activities,public.lead_assignments,public.crm_reporting_managers,
   public.team_memberships,public.personal_notes,public.crm_historical_supplies,public.crm_customer_logos,public.comm_attachments IN SHARE ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.lead_assets WHERE uploaded_by=_target FOR UPDATE;
  plan:=private.member_plan(_target,org,_scope='exclusive');
  IF _revision IS NULL OR plan->>'revision' IS DISTINCT FROM _revision THEN RAISE EXCEPTION 'Review impact again'; END IF;
  IF (plan->'counts'->>'Blocking storage references')::int>0 THEN RAISE EXCEPTION 'Retained storage ownership blocks authentication deletion'; END IF;
  reports:=ARRAY(SELECT jsonb_array_elements_text(plan->'reports')::uuid);
  PERFORM public.crm_member_status(_target,'deactivated',_manager,reports);
  INSERT INTO private.member_retirements(target,org,actor,scope,counts,pictures,files,revision)
  VALUES(_target,org,_actor,_scope,plan->'counts',ARRAY(SELECT jsonb_array_elements_text(plan->'pictures')),ARRAY(SELECT jsonb_array_elements_text(plan->'files')),_revision) RETURNING * INTO job;
  INSERT INTO private.member_storage_copies(target,organization_id,bucket,source_path,destination_path)
  SELECT _target,org,p->>'bucket',p->>'path',
    split_part(p->>'path','/',1)||'/'||split_part(p->>'path','/',2)||'/'||gen_random_uuid()::text||
    CASE WHEN p->>'bucket'='crm-customer-logos' THEN '.'||substring(p->>'path' FROM '(png|jpg|webp)$') ELSE '' END
  FROM jsonb_array_elements(plan->'preservable') p;
  IF EXISTS(SELECT FROM public.comm_attachments c JOIN public.lead_assets a ON a.id IN(c.source_asset_id,c.saved_asset_id)
     OR (c.bucket='lead-assets' AND c.storage_path=a.storage_path) WHERE a.storage_path=ANY(job.files))
  THEN RAISE EXCEPTION 'Shared attachment changed'; END IF;
  DELETE FROM public.lead_assets WHERE storage_path=ANY(job.files) AND uploaded_by=_target AND organization_id=org;
  DELETE FROM public.crm_customer_meetings WHERE id IN(SELECT jsonb_array_elements_text(plan->'meetings')::uuid);
  DELETE FROM public.crm_customer_visits WHERE id IN(SELECT jsonb_array_elements_text(plan->'visits')::uuid);
  DELETE FROM public.crm_sales_orders WHERE id IN(SELECT jsonb_array_elements_text(plan->'orders')::uuid);
  DELETE FROM public.crm_opportunities WHERE id IN(SELECT jsonb_array_elements_text(plan->'projects')::uuid);
  DELETE FROM public.tasks WHERE id IN(SELECT jsonb_array_elements_text(plan->'tasks')::uuid);
  UPDATE public.leads SET deleted_at=now(),deleted_by=_actor WHERE id IN(SELECT jsonb_array_elements_text(plan->'leads')::uuid);
  UPDATE public.leads SET owner_id=NULL,assigned_at=NULL,assigned_by=NULL WHERE owner_id=_target AND deleted_at IS NULL AND organization_id=org;
  UPDATE public.tasks SET assigned_to=NULL WHERE assigned_to=_target AND organization_id=org AND status IN ('pending','in_progress');
  UPDATE public.territories SET assigned_to=NULL WHERE assigned_to=_target AND organization_id=org;
  DELETE FROM public.lead_collaborators WHERE user_id=_target;
  DELETE FROM public.crm_reporting_managers WHERE employee_id=_target;
  DELETE FROM public.team_memberships WHERE user_id=_target;
  DELETE FROM public.personal_notes WHERE user_id=_target;
  DELETE FROM public.notifications WHERE user_id=_target;
  DELETE FROM public.employee_locations WHERE user_id=_target;
  DELETE FROM public.crm_latest_locations WHERE user_id=_target;
  DELETE FROM public.crm_tracking_diagnostics WHERE user_id=_target;
  UPDATE public.profiles SET retired_at=now(),full_name='Deleted member',email='',phone=NULL,gender=NULL,job_title=NULL,
    primary_team_id=NULL,avatar_url=NULL,avatar_path=NULL,rejection_reason=NULL,last_active_at=NULL,email_verified_at=NULL,
    approved_at=NULL,approved_by=NULL,onboarding_completed_at=NULL WHERE id=_target;
 END IF;
 RETURN jsonb_build_object('done',false,'pictures',job.pictures,'files',job.files,'preserve',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'bucket',bucket,'source',source_path,'destination',destination_path,'state',state) ORDER BY id) FROM private.member_storage_copies WHERE target=_target AND state<>'removed'),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.crm_member_retire(uuid,uuid,text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_member_retire(uuid,uuid,text,text,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_member_preview(uuid,text),public.crm_member_status(uuid,public.account_status,uuid,uuid[]),public.set_member_status(uuid,public.account_status) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_member_preview(uuid,text),public.crm_member_status(uuid,public.account_status,uuid,uuid[]),public.set_member_status(uuid,public.account_status) TO authenticated;
-- The trusted server verifies original and copied bytes before requesting a switch.
CREATE FUNCTION public.crm_member_storage_step(_actor uuid,_target uuid,_revision text,_id uuid,_step text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='3s' AS $$
DECLARE v_org uuid; item private.member_storage_copies; job private.member_retirements;
BEGIN
 IF _actor IS NULL OR _actor=_target OR _step IS NULL OR _step NOT IN ('switch','removed','check') THEN RAISE EXCEPTION 'Invalid request'; END IF;
 PERFORM set_config('request.jwt.claim.sub',_actor::text,true);
 v_org:=private.require_active();
 PERFORM 1 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id AND r.organization_id=p.organization_id
 WHERE p.id=_actor AND p.status='active' AND r.role='developer' AND p.organization_id=v_org FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Developer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM private.member_retirements WHERE target=_target AND member_retirements.org=v_org AND revision=_revision FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Removal unavailable'; END IF;
 SELECT * INTO item FROM private.member_storage_copies WHERE id=_id AND target=_target AND organization_id=v_org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'File unavailable'; END IF;
 IF _step='check' OR item.state='removed' THEN RETURN item.state; END IF;
 IF _step='switch' AND item.state='pending' THEN
   IF NOT EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id=item.bucket AND b.name=item.source_path AND b.owner_id=_target::text)
      OR NOT EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id=item.bucket AND b.name=item.destination_path AND b.owner_id IS NULL AND (to_jsonb(b)->>'owner') IS NULL)
   THEN RAISE EXCEPTION 'Storage copy or ownership verification failed'; END IF;
   UPDATE private.member_storage_copies SET state='switching' WHERE id=item.id;
   IF item.bucket='lead-assets' THEN
    LOCK TABLE public.comm_attachments IN SHARE ROW EXCLUSIVE MODE;
    IF EXISTS(SELECT FROM public.comm_attachments c WHERE c.bucket='lead-assets' AND c.storage_path=item.source_path AND c.organization_id<>v_org)
      THEN RAISE EXCEPTION 'Cross-organization reference'; END IF;
    UPDATE public.lead_assets SET storage_path=item.destination_path WHERE organization_id=v_org AND storage_path=item.source_path AND ready;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer attachment changed'; END IF;
    UPDATE public.comm_attachments SET storage_path=item.destination_path WHERE organization_id=v_org AND bucket='lead-assets' AND storage_path=item.source_path;
   ELSE
    UPDATE public.crm_customer_logos SET storage_path=item.destination_path WHERE organization_id=v_org AND storage_path=item.source_path;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer logo changed'; END IF;
   END IF;
   UPDATE private.member_storage_copies SET state='switched' WHERE id=item.id;
   RETURN 'switched';
 END IF;
 IF _step='removed' AND item.state='switched' THEN
  IF EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id=item.bucket AND b.name=item.source_path)
   OR NOT EXISTS(SELECT FROM storage.objects b WHERE b.bucket_id=item.bucket AND b.name=item.destination_path AND b.owner_id IS NULL AND (to_jsonb(b)->>'owner') IS NULL)
   OR EXISTS(SELECT FROM public.lead_assets WHERE storage_path=item.source_path AND item.bucket='lead-assets')
   OR EXISTS(SELECT FROM public.comm_attachments WHERE bucket=item.bucket AND storage_path=item.source_path)
   OR EXISTS(SELECT FROM public.crm_customer_logos WHERE storage_path=item.source_path AND item.bucket='crm-customer-logos')
  THEN RAISE EXCEPTION 'File preservation incomplete'; END IF;
  UPDATE private.member_storage_copies SET state='removed' WHERE id=item.id;
  RETURN 'removed';
 END IF;
 RETURN item.state;
END $$;
REVOKE ALL ON FUNCTION public.crm_member_storage_step(uuid,uuid,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_member_storage_step(uuid,uuid,text,uuid,text) TO service_role;
NOTIFY pgrst,'reload schema';
