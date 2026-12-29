-- Apply in one migration transaction. No account is retired by installation.
SET LOCAL lock_timeout='3s';
CREATE TABLE private.member_retirements(
 target uuid PRIMARY KEY REFERENCES public.profiles(id), org uuid NOT NULL, actor uuid NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz,
 scope text NOT NULL CHECK(scope IN ('account','exclusive')), counts jsonb NOT NULL,
 pictures text[] NOT NULL, files text[] NOT NULL, revision text NOT NULL, result text NOT NULL DEFAULT 'pending'
);
ALTER TABLE private.member_retirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.member_retirements FROM PUBLIC,anon,authenticated;

-- Retain only a non-login attribution key for mandatory historical FKs.
ALTER TABLE public.profiles ADD COLUMN retired_at timestamptz, ADD COLUMN cleanup_completed_at timestamptz,
 ADD COLUMN login_id uuid GENERATED ALWAYS AS (CASE WHEN retired_at IS NULL THEN id END) STORED;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_login_fk FOREIGN KEY(login_id) REFERENCES auth.users(id) ON DELETE RESTRICT;
ALTER TABLE public.profiles DROP CONSTRAINT profiles_id_fkey;
CREATE UNIQUE INDEX profiles_login_id_idx ON public.profiles(login_id);
CREATE FUNCTION private.member_identity_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF OLD.retired_at IS NOT NULL AND OLD.cleanup_completed_at IS NULL AND NEW.cleanup_completed_at IS NOT NULL
    AND current_user NOT IN ('anon','authenticated') AND NEW.status='deactivated' THEN RETURN NEW; END IF;
 IF NEW.cleanup_completed_at IS DISTINCT FROM OLD.cleanup_completed_at OR OLD.retired_at IS NOT NULL OR (NEW.retired_at IS DISTINCT FROM OLD.retired_at AND
  (current_user IN ('anon','authenticated') OR NEW.status<>'deactivated')) THEN
  RAISE EXCEPTION 'Retired identities are protected';
 END IF;
 IF OLD.status='active' AND NEW.status<>'active' AND EXISTS(SELECT FROM public.user_roles WHERE user_id=OLD.id AND role='developer') THEN
  PERFORM 1 FROM public.organizations WHERE id=OLD.organization_id FOR UPDATE;
  IF NOT EXISTS(SELECT FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id
    WHERE r.role='developer' AND p.organization_id=OLD.organization_id AND p.status='active' AND p.id<>OLD.id)
  THEN RAISE EXCEPTION 'Keep one active Developer'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER member_identity_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.member_identity_guard();
CREATE FUNCTION private.member_role_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.role='developer' AND auth.uid() IS NOT NULL AND NOT private.is_owner() THEN RAISE EXCEPTION 'Developer required'; END IF;
  RETURN NEW;
 END IF;
 IF (OLD.role='developer' OR NEW.role='developer') AND NOT private.is_owner() THEN RAISE EXCEPTION 'Developer required'; END IF;
 IF EXISTS(SELECT FROM public.profiles WHERE id=OLD.user_id AND retired_at IS NOT NULL) THEN RAISE EXCEPTION 'Member retired'; END IF;
 IF OLD.role='developer' AND NEW.role<>'developer' THEN
  PERFORM 1 FROM public.organizations WHERE id=OLD.organization_id FOR UPDATE;
  IF NOT EXISTS(SELECT FROM public.user_roles r JOIN public.profiles p ON p.id=r.user_id WHERE p.organization_id=OLD.organization_id AND r.role='developer' AND p.status='active' AND p.id<>OLD.user_id)
  THEN RAISE EXCEPTION 'Keep one active Developer'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER member_role_guard BEFORE INSERT OR UPDATE OF role ON public.user_roles FOR EACH ROW EXECUTE FUNCTION private.member_role_guard();
CREATE POLICY member_active_notifications ON public.notifications AS RESTRICTIVE TO authenticated USING(organization_id=private.current_org());
CREATE POLICY member_profile_updates ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated
 USING(status NOT IN ('deactivated','suspended') AND private.current_org()=organization_id OR private.is_org_admin() AND private.current_org()=organization_id);
CREATE FUNCTION private.active_assignee() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid:=(to_jsonb(NEW)->>TG_ARGV[0])::uuid;
BEGIN
 IF target IS NOT NULL AND (TG_OP='INSERT' OR TG_ARGV[0]='user_id' OR target IS DISTINCT FROM (to_jsonb(OLD)->>TG_ARGV[0])::uuid) THEN
  PERFORM 1 FROM public.profiles p WHERE p.id=target AND p.organization_id=NEW.organization_id AND p.status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inactive member' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_active_lead BEFORE INSERT OR UPDATE OF owner_id ON public.leads FOR EACH ROW EXECUTE FUNCTION private.active_assignee('owner_id');
CREATE TRIGGER zz_active_task BEFORE INSERT OR UPDATE OF assigned_to ON public.tasks FOR EACH ROW EXECUTE FUNCTION private.active_assignee('assigned_to');
CREATE TRIGGER zz_active_location BEFORE INSERT OR UPDATE ON public.employee_locations FOR EACH ROW EXECUTE FUNCTION private.active_assignee('user_id');
CREATE TRIGGER zz_active_latest BEFORE INSERT OR UPDATE ON public.crm_latest_locations FOR EACH ROW EXECUTE FUNCTION private.active_assignee('user_id');

-- Route legacy status changes through the same reporting and authorization checks.
ALTER FUNCTION public.set_member_status(uuid,public.account_status) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.set_member_status(uuid,public.account_status) FROM PUBLIC,authenticated,anon;
CREATE FUNCTION public.crm_member_status(_user_id uuid,_status public.account_status,_manager uuid,_reports uuid[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); ids uuid[]; emp uuid;
BEGIN
 IF NOT private.is_org_admin() OR _user_id=auth.uid() OR _manager=_user_id THEN RAISE EXCEPTION 'Invalid member action'; END IF;
 PERFORM 1 FROM public.organizations WHERE id=org FOR UPDATE;
 PERFORM 1 FROM public.profiles WHERE id=_user_id AND organization_id=org AND retired_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Member unavailable'; END IF;
 IF _status IN ('deactivated','suspended') THEN
  SELECT coalesce(array_agg(id ORDER BY id),'{}') INTO ids FROM public.crm_map_members() WHERE manager_id=_user_id;
  IF ids IS DISTINCT FROM _reports THEN RAISE EXCEPTION 'Reports changed. Review again.'; END IF;
  FOREACH emp IN ARRAY ids LOOP PERFORM public.crm_set_reporting_manager(emp,_manager); END LOOP;
  UPDATE public.crm_reporting_managers SET manager_id=NULL WHERE organization_id=org AND manager_id=_user_id;
 END IF;
 PERFORM private.set_member_status(_user_id,_status);
END $$;
CREATE FUNCTION public.set_member_status(_user_id uuid,_status public.account_status)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT public.crm_member_status(_user_id,_status,NULL,'{}')
$$;

-- Only entirely personal rows qualify. Shared customers, communications, deliveries,
-- other people's approvals and linked history are never inferred to be disposable.
CREATE FUNCTION private.member_plan(u uuid,org uuid,expanded boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE customers uuid[]; sales uuid[]; projects uuid[]; work uuid[]; visits uuid[]; meetings uuid[];
 files text[]; pictures text[]; reports uuid[]; counts jsonb; snapshot jsonb;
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
 SELECT jsonb_build_object(
 'Owned leads', (SELECT count(*) FROM public.leads WHERE organization_id=org AND owner_id=u AND deleted_at IS NULL),
 'Created leads',(SELECT count(*) FROM public.leads WHERE organization_id=org AND created_by=u),
 'Sales',(SELECT count(*) FROM public.crm_sales_orders WHERE organization_id=org AND (employee_id=u OR created_by=u)),
 'Sales BDT',(SELECT coalesce(sum(total),0)::text FROM public.crm_sales_orders WHERE organization_id=org AND (employee_id=u OR created_by=u)),
 'Active projects',count(*),'Pipeline BDT',coalesce(sum(private.crm_pipeline_remaining(o.id)),0)::text,
 'Tasks',(SELECT count(*) FROM public.tasks WHERE organization_id=org AND (assigned_to=u OR created_by=u)),
 'Visits',(SELECT count(*) FROM public.crm_customer_visits WHERE organization_id=org AND employee_id=u),
 'Meetings',(SELECT count(*) FROM public.crm_customer_meetings WHERE organization_id=org AND recorded_by=u),
 'Retain lead files',(SELECT count(*) FROM public.lead_assets WHERE organization_id=org AND uploaded_by=u AND NOT storage_path=ANY(files)),
 'Delete exclusive files',cardinality(files),
 'Blocking storage references',(SELECT count(*) FROM storage.objects b WHERE b.owner_id=u::text AND NOT
  ((b.bucket_id='profile-pictures' AND b.name=ANY(pictures)) OR (b.bucket_id='lead-assets' AND b.name=ANY(files)))),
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
 'Delete sales BDT',(SELECT coalesce(sum(total),0)::text FROM public.crm_sales_orders WHERE id=ANY(sales)),
 'Delete projects',cardinality(projects),'Delete visits',cardinality(visits),'Delete meetings',cardinality(meetings),'Delete tasks',cardinality(work))
 INTO counts FROM public.crm_opportunities o WHERE o.organization_id=org AND o.employee_id=u AND stage NOT IN ('won','lost','cancelled') AND private.crm_pipeline_remaining(o.id)>0;
 snapshot:=jsonb_build_object('counts',counts,'leads',customers,'orders',sales,'projects',projects,'tasks',work,'visits',visits,'meetings',meetings,'pictures',pictures,'files',files,'reports',reports);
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

CREATE FUNCTION public.crm_member_preview(_target uuid,_scope text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); plan jsonb; job private.member_retirements;
BEGIN
 IF NOT private.is_owner() OR _target=auth.uid() OR _scope IS NULL OR _scope NOT IN ('account','exclusive')
 OR NOT EXISTS(SELECT FROM public.profiles WHERE id=_target AND organization_id=org AND status IN ('active','suspended','deactivated'))
 THEN RAISE EXCEPTION 'Developer and eligible member required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM private.member_retirements WHERE target=_target;
 IF FOUND THEN RETURN jsonb_build_object('scope',job.scope,'revision',job.revision,'counts',job.counts,'result',job.result,'reports','[]'::jsonb); END IF;
 plan:=private.member_plan(_target,org,_scope='exclusive');
 RETURN jsonb_build_object('scope',_scope,'counts',plan->'counts','reports',plan->'reports','revision',plan->>'revision');
END $$;

-- Only the trusted server supplies the verified actor. A retry resumes the saved manifest.
CREATE FUNCTION public.crm_member_retire(_actor uuid,_target uuid,_scope text,_revision text,_manager uuid,_confirm text,_step text)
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
  IF _step='finish' THEN
   IF EXISTS(SELECT FROM auth.users WHERE id=_target) OR EXISTS(SELECT FROM storage.objects WHERE (bucket_id='profile-pictures' AND name=ANY(job.pictures)) OR (bucket_id='lead-assets' AND name=ANY(job.files)))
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
   public.team_memberships,public.personal_notes,public.crm_historical_supplies IN SHARE ROW EXCLUSIVE MODE;
  PERFORM 1 FROM public.lead_assets WHERE uploaded_by=_target FOR UPDATE;
  plan:=private.member_plan(_target,org,_scope='exclusive');
  IF _revision IS NULL OR plan->>'revision' IS DISTINCT FROM _revision THEN RAISE EXCEPTION 'Review impact again'; END IF;
  IF (plan->'counts'->>'Blocking storage references')::int>0 THEN RAISE EXCEPTION 'Retained storage ownership blocks authentication deletion'; END IF;
  reports:=ARRAY(SELECT jsonb_array_elements_text(plan->'reports')::uuid);
  PERFORM public.crm_member_status(_target,'deactivated',_manager,reports);
  INSERT INTO private.member_retirements(target,org,actor,scope,counts,pictures,files,revision)
  VALUES(_target,org,_actor,_scope,plan->'counts',ARRAY(SELECT jsonb_array_elements_text(plan->'pictures')),ARRAY(SELECT jsonb_array_elements_text(plan->'files')),_revision) RETURNING * INTO job;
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
 RETURN jsonb_build_object('done',false,'pictures',job.pictures,'files',job.files);
END $$;
REVOKE ALL ON FUNCTION public.crm_member_retire(uuid,uuid,text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_member_retire(uuid,uuid,text,text,uuid,text,text) TO service_role;
REVOKE ALL ON FUNCTION public.crm_member_preview(uuid,text),public.crm_member_status(uuid,public.account_status,uuid,uuid[]),public.set_member_status(uuid,public.account_status) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_member_preview(uuid,text),public.crm_member_status(uuid,public.account_status,uuid,uuid[]),public.set_member_status(uuid,public.account_status) TO authenticated;
CREATE FUNCTION private.crm_confirmed_email_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE public.profiles SET email=lower(NEW.email) WHERE id=NEW.id AND retired_at IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_confirmed_email_sync AFTER UPDATE OF email ON auth.users
 FOR EACH ROW WHEN(NEW.email IS DISTINCT FROM OLD.email AND NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL)
 EXECUTE FUNCTION private.crm_confirmed_email_sync();
NOTIFY pgrst,'reload schema';
