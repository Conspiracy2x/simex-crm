-- Reuse attendance_sessions and existing territory / tracking settings. Historical duplicates remain intact.
ALTER TABLE public.attendance_sessions
  ADD COLUMN attendance_date date,
  ADD COLUMN office_managed boolean NOT NULL DEFAULT false,
  ADD COLUMN classification text CHECK(classification IN ('present','late','holiday','absent')),
  ADD COLUMN check_in_source text NOT NULL DEFAULT 'legacy' CHECK(check_in_source IN ('legacy','gps','manual','correction')),
  ADD COLUMN check_out_source text CHECK(check_out_source IN ('legacy','gps','manual','correction')),
  ADD COLUMN office_territory_id uuid REFERENCES public.territories(id) ON DELETE SET NULL,
  ADD COLUMN check_in_reason text,
  ADD COLUMN check_out_reason text,
  ADD COLUMN check_in_notes text,
  ADD COLUMN check_out_notes text,
  ADD COLUMN check_in_accuracy_m double precision,
  ADD COLUMN check_out_accuracy_m double precision,
  ADD COLUMN correction_count integer NOT NULL DEFAULT 0;
UPDATE public.attendance_sessions SET attendance_date=(checked_in_at AT TIME ZONE 'Asia/Dhaka')::date,
  check_out_source=CASE WHEN checked_out_at IS NOT NULL THEN 'legacy' END;
ALTER TABLE public.attendance_sessions ALTER COLUMN attendance_date SET NOT NULL;
-- One new managed daily record. Older duplicate historical sessions are retained, not merged.
DROP INDEX public.one_active_attendance;
CREATE UNIQUE INDEX crm_attendance_daily_unique ON public.attendance_sessions(organization_id,user_id,attendance_date) WHERE office_managed;
CREATE INDEX crm_attendance_daily_lookup ON public.attendance_sessions(organization_id,attendance_date,user_id);

CREATE TABLE public.crm_office_attendance_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  territory_id uuid REFERENCES public.territories(id) ON DELETE SET NULL,
  enabled boolean NOT NULL DEFAULT false,
  auto_in boolean NOT NULL DEFAULT true,
  auto_out boolean NOT NULL DEFAULT true,
  manual_enabled boolean NOT NULL DEFAULT true,
  grace_minutes integer NOT NULL DEFAULT 10 CHECK(grace_minutes BETWEEN 0 AND 120),
  accuracy_m integer NOT NULL DEFAULT 50 CHECK(accuracy_m BETWEEN 5 AND 100),
  entry_seconds integer NOT NULL DEFAULT 120 CHECK(entry_seconds BETWEEN 30 AND 600),
  exit_seconds integer NOT NULL DEFAULT 120 CHECK(exit_seconds BETWEEN 30 AND 600),
  early_minutes integer NOT NULL DEFAULT 0 CHECK(early_minutes BETWEEN 0 AND 120),
  late_minutes integer NOT NULL DEFAULT 0 CHECK(late_minutes BETWEEN 0 AND 180),
  holidays date[] NOT NULL DEFAULT '{}' CHECK(cardinality(holidays)<=366 AND array_position(holidays,NULL) IS NULL),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.crm_office_attendance_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_office_attendance_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.crm_office_attendance_settings TO authenticated;
CREATE POLICY crm_office_settings_read ON public.crm_office_attendance_settings FOR SELECT TO authenticated
 USING(organization_id=(SELECT private.current_org()));

-- A single ephemeral presence/candidate state per member, never a second GPS history.
CREATE TABLE private.crm_office_presence (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  work_date date NOT NULL, config_key text NOT NULL,
  inside boolean, candidate boolean, candidate_since timestamptz,
  candidate_accuracy double precision,
  last_seen timestamptz NOT NULL, last_device timestamptz NOT NULL
);
ALTER TABLE private.crm_office_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.crm_office_presence FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE private.crm_attendance_requests (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_id uuid NOT NULL, action text NOT NULL, session_id uuid NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id,request_id)
);
ALTER TABLE private.crm_attendance_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.crm_attendance_requests FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.profiles ADD COLUMN preferred_display_name text CHECK(length(btrim(preferred_display_name)) BETWEEN 1 AND 40);
CREATE FUNCTION public.crm_set_preferred_display_name(_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
  IF length(btrim(_name))>40 THEN RAISE EXCEPTION 'Preferred name is too long'; END IF;
  UPDATE public.profiles SET preferred_display_name=nullif(btrim(_name),'')
    WHERE id=auth.uid() AND organization_id=org AND status='active';
END $$;
CREATE FUNCTION private.crm_reset_office_presence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.location_sharing IS DISTINCT FROM OLD.location_sharing OR NEW.status IS DISTINCT FROM OLD.status OR NEW.retired_at IS DISTINCT FROM OLD.retired_at THEN
    DELETE FROM private.crm_office_presence WHERE user_id=NEW.id;
  END IF;
  IF NEW.retired_at IS NOT NULL THEN NEW.preferred_display_name:=NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_reset_office_presence BEFORE UPDATE OF location_sharing,status,retired_at ON public.profiles
 FOR EACH ROW EXECUTE FUNCTION private.crm_reset_office_presence();

-- Use current reporting hierarchy, not historical team_id alone.
DROP POLICY scoped_attendance ON public.attendance_sessions;
CREATE POLICY scoped_attendance ON public.attendance_sessions FOR SELECT TO authenticated
 USING(organization_id=(SELECT private.current_org()) AND
 (user_id=(SELECT auth.uid()) OR (SELECT private.is_org_admin()) OR private.manages_user(user_id)));

CREATE FUNCTION public.crm_save_office_attendance_settings(_data jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); office uuid:=nullif(_data->>'territory_id','')::uuid;
  days smallint[]:=ARRAY(SELECT DISTINCT value::smallint FROM jsonb_array_elements_text(_data->'working_days') AS value ORDER BY value::smallint);
  start_time time:=(_data->>'starts_at')::time; close_time time:=(_data->>'ends_at')::time;
  holidays date[]:=ARRAY(SELECT DISTINCT value::date FROM jsonb_array_elements_text(coalesce(_data->'holidays','[]')) AS value ORDER BY value::date);
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Attendance administration required' USING ERRCODE='42501'; END IF;
 IF office IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.territories WHERE id=office AND organization_id=org AND status='active') THEN
  RAISE EXCEPTION 'Select an active office territory in your organization';
 END IF;
 IF coalesce((_data->>'enabled')::boolean,false) AND office IS NULL THEN RAISE EXCEPTION 'Select an office territory'; END IF;
 IF cardinality(days)=0 OR NOT days <@ ARRAY[0,1,2,3,4,5,6]::smallint[] OR start_time IS NULL OR close_time IS NULL OR start_time=close_time THEN
   RAISE EXCEPTION 'Choose valid working days and different start / close times';
 END IF;
 IF ((extract(epoch FROM close_time-start_time)::int+86400)%86400)/60
      + coalesce((_data->>'early_minutes')::int,0)+coalesce((_data->>'late_minutes')::int,0)>=1440 THEN
   RAISE EXCEPTION 'Attendance windows must not overlap the next day';
 END IF;
 INSERT INTO public.crm_tracking_settings(organization_id,working_days,starts_at,ends_at) VALUES(org,days,start_time,close_time)
 ON CONFLICT(organization_id) DO UPDATE SET working_days=excluded.working_days,starts_at=excluded.starts_at,ends_at=excluded.ends_at;
 INSERT INTO public.crm_office_attendance_settings(organization_id,territory_id,enabled,auto_in,auto_out,manual_enabled,grace_minutes,accuracy_m,entry_seconds,exit_seconds,early_minutes,late_minutes,holidays)
 VALUES(org,office,coalesce((_data->>'enabled')::boolean,false),coalesce((_data->>'auto_in')::boolean,true),coalesce((_data->>'auto_out')::boolean,true),
 coalesce((_data->>'manual_enabled')::boolean,true),coalesce((_data->>'grace_minutes')::int,10),coalesce((_data->>'accuracy_m')::int,50),
 coalesce((_data->>'entry_seconds')::int,120),coalesce((_data->>'exit_seconds')::int,120),coalesce((_data->>'early_minutes')::int,0),coalesce((_data->>'late_minutes')::int,0),holidays)
 ON CONFLICT(organization_id) DO UPDATE SET territory_id=excluded.territory_id,enabled=excluded.enabled,auto_in=excluded.auto_in,auto_out=excluded.auto_out,
 manual_enabled=excluded.manual_enabled,grace_minutes=excluded.grace_minutes,accuracy_m=excluded.accuracy_m,entry_seconds=excluded.entry_seconds,
 exit_seconds=excluded.exit_seconds,early_minutes=excluded.early_minutes,late_minutes=excluded.late_minutes,holidays=excluded.holidays,updated_at=clock_timestamp();
 PERFORM private.write_audit(org,'attendance.settings_updated','organization',org,NULL,_data);
END $$;

-- The work date is the shift start date, including overnight schedules. No fabricated checkout.
CREATE FUNCTION private.crm_office_window(_org uuid,_stamp timestamptz)
RETURNS TABLE(work_date date,opens timestamptz,closes timestamptz,mode text,expires timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT day.d,b.opens,b.closes,CASE WHEN _stamp<b.opens THEN 'early' WHEN _stamp>=b.closes THEN 'late' ELSE 'regular' END,
 CASE WHEN _stamp<b.opens THEN b.opens WHEN _stamp>=b.closes THEN b.closes+make_interval(mins=>o.late_minutes) ELSE b.closes END
 FROM public.crm_tracking_settings s JOIN public.crm_office_attendance_settings o USING(organization_id)
 JOIN public.territories t ON t.id=o.territory_id AND t.organization_id=s.organization_id AND t.status='active'
 CROSS JOIN LATERAL (VALUES ((_stamp AT TIME ZONE 'Asia/Dhaka')::date-1),((_stamp AT TIME ZONE 'Asia/Dhaka')::date),((_stamp AT TIME ZONE 'Asia/Dhaka')::date+1)) day(d)
 CROSS JOIN LATERAL(SELECT (day.d+s.starts_at) AT TIME ZONE 'Asia/Dhaka' AS opens,
 (day.d+CASE WHEN s.ends_at<s.starts_at THEN 1 ELSE 0 END+s.ends_at) AT TIME ZONE 'Asia/Dhaka' AS closes)b
 WHERE s.organization_id=_org AND o.enabled AND extract(dow FROM day.d)::smallint=ANY(s.working_days)
 AND NOT day.d=ANY(o.holidays) AND _stamp>=b.opens-make_interval(mins=>o.early_minutes)
 AND _stamp<b.closes+make_interval(mins=>o.late_minutes)
 ORDER BY b.opens DESC LIMIT 1
$$;

CREATE FUNCTION private.crm_office_day(_org uuid,_now timestamptz)
RETURNS date LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce((SELECT work_date FROM private.crm_office_window(_org,_now)),
   (SELECT CASE WHEN s.starts_at>s.ends_at AND (_now AT TIME ZONE 'Asia/Dhaka')::time<s.ends_at
     THEN (_now AT TIME ZONE 'Asia/Dhaka')::date-1 ELSE (_now AT TIME ZONE 'Asia/Dhaka')::date END
     FROM public.crm_tracking_settings s WHERE s.organization_id=_org),
   (_now AT TIME ZONE 'Asia/Dhaka')::date)
$$;

-- Confidence band around the polygon: the complete accuracy circle must be on one side.
CREATE FUNCTION private.crm_office_side(_territory uuid,_org uuid,_lat double precision,_lng double precision,_accuracy double precision)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE WHEN extensions.ST_Distance(extensions.ST_Boundary(t.boundary)::extensions.geography,p.pt::extensions.geography)
   > _accuracy+5 THEN extensions.ST_Covers(t.boundary,p.pt) ELSE NULL END
 FROM public.territories t CROSS JOIN LATERAL(SELECT extensions.ST_SetSRID(extensions.ST_MakePoint(_lng,_lat),4326) pt)p
 WHERE t.id=_territory AND t.organization_id=_org AND t.status='active'
$$;

CREATE FUNCTION private.crm_office_extended(_org uuid,_actor uuid,_stamp timestamptz)
RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.expires FROM private.crm_office_window(_org,_stamp) w
 JOIN public.crm_office_attendance_settings o ON o.organization_id=_org
 JOIN public.profiles p ON p.id=_actor AND p.organization_id=_org AND p.status='active' AND p.location_sharing
 WHERE (w.mode='early' AND o.auto_in AND NOT EXISTS(SELECT 1 FROM public.attendance_sessions a WHERE a.organization_id=_org AND a.user_id=_actor AND a.attendance_date=w.work_date))
 OR (w.mode='late' AND o.auto_out AND EXISTS(SELECT 1 FROM public.attendance_sessions a WHERE a.organization_id=_org AND a.user_id=_actor AND a.attendance_date=w.work_date AND a.checked_out_at IS NULL))
$$;
CREATE FUNCTION public.crm_office_tracking_access() RETURNS timestamptz
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN RETURN private.crm_office_extended(org,auth.uid(),statement_timestamp()); END $$;

CREATE FUNCTION private.crm_office_process(_org uuid,_actor uuid,_lat double precision,_lng double precision,_accuracy double precision,_observed timestamptz,_stamp timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.crm_office_attendance_settings; w record; state private.crm_office_presence; side boolean;
  key text; prior boolean; first_seen timestamptz; first_accuracy double precision; active_id uuid; any_id uuid; result text:='none';
  gap boolean; team uuid;
BEGIN
 SELECT * INTO o FROM public.crm_office_attendance_settings WHERE organization_id=_org;
 IF NOT coalesce(o.enabled,false) OR o.territory_id IS NULL THEN RETURN result; END IF;
 SELECT * INTO w FROM private.crm_office_window(_org,_stamp);
 IF NOT FOUND THEN RETURN result; END IF;
 SELECT concat(o.updated_at,'/',t.updated_at,'/',w.opens,'/',w.closes) INTO key FROM public.territories t WHERE t.id=o.territory_id AND t.organization_id=_org AND t.status='active';
 IF key IS NULL THEN RETURN result; END IF;
 SELECT * INTO state FROM private.crm_office_presence WHERE user_id=_actor FOR UPDATE;
 IF FOUND AND (_observed<=state.last_device OR _stamp-state.last_seen<interval '12 seconds') THEN RETURN 'duplicate'; END IF;
 side:=CASE WHEN _accuracy<=o.accuracy_m THEN private.crm_office_side(o.territory_id,_org,_lat,_lng,_accuracy) END;
 gap:=state.user_id IS NULL OR state.work_date<>w.work_date OR state.config_key<>key OR _stamp-state.last_seen>interval '150 seconds';
 prior:=CASE WHEN gap THEN NULL ELSE state.inside END;
 IF side IS NULL THEN
  -- Do not confirm boundary drift; discard continuous evidence and any exit anchor.
  INSERT INTO private.crm_office_presence VALUES(_actor,_org,w.work_date,key,NULL,NULL,NULL,NULL,_stamp,_observed)
  ON CONFLICT(user_id) DO UPDATE SET work_date=excluded.work_date,config_key=excluded.config_key,inside=NULL,candidate=NULL,candidate_since=NULL,candidate_accuracy=NULL,last_seen=excluded.last_seen,last_device=excluded.last_device;
  RETURN 'uncertain';
 END IF;
 first_seen:=CASE WHEN NOT gap AND state.candidate IS NOT DISTINCT FROM side THEN state.candidate_since ELSE _stamp END;
 first_accuracy:=CASE WHEN NOT gap AND state.candidate IS NOT DISTINCT FROM side THEN state.candidate_accuracy ELSE _accuracy END;
 IF first_seen IS NULL THEN first_seen:=_stamp;first_accuracy:=_accuracy; END IF;
 IF _stamp-first_seen>=make_interval(secs=>CASE WHEN side THEN o.entry_seconds ELSE o.exit_seconds END) THEN
  SELECT id INTO any_id FROM public.attendance_sessions WHERE organization_id=_org AND user_id=_actor AND attendance_date=w.work_date ORDER BY checked_in_at LIMIT 1;
  SELECT id INTO active_id FROM public.attendance_sessions WHERE organization_id=_org AND user_id=_actor AND attendance_date=w.work_date AND checked_out_at IS NULL ORDER BY checked_in_at DESC LIMIT 1 FOR UPDATE;
  IF side AND o.auto_in AND w.mode IN ('early','regular') AND any_id IS NULL THEN
   SELECT primary_team_id INTO team FROM public.profiles WHERE id=_actor;
   INSERT INTO public.attendance_sessions(organization_id,user_id,team_id,checked_in_at,attendance_date,office_managed,classification,check_in_source,office_territory_id,check_in_accuracy_m)
   VALUES(_org,_actor,team,first_seen,w.work_date,true,CASE WHEN first_seen>w.opens+make_interval(mins=>o.grace_minutes) THEN 'late' ELSE 'present' END,'gps',o.territory_id,first_accuracy)
   RETURNING id INTO active_id;
   PERFORM private.write_audit(_org,'attendance.checked_in','attendance',active_id,NULL,jsonb_build_object('source','gps','at',first_seen));
   result:='checked_in';
  ELSIF NOT side AND prior IS TRUE AND o.auto_out AND w.mode='late' AND first_seen>=w.closes AND active_id IS NOT NULL THEN
   UPDATE public.attendance_sessions SET checked_out_at=first_seen,check_out_source='gps',check_out_accuracy_m=first_accuracy,office_territory_id=coalesce(office_territory_id,o.territory_id)
     WHERE id=active_id AND checked_out_at IS NULL AND checked_in_at<=first_seen;
   IF FOUND THEN
    PERFORM private.write_audit(_org,'attendance.checked_out','attendance',active_id,NULL,jsonb_build_object('source','gps','at',first_seen));
    result:='checked_out';
   END IF;
  END IF;
  prior:=side;
 END IF;
 INSERT INTO private.crm_office_presence VALUES(_actor,_org,w.work_date,key,prior,side,first_seen,first_accuracy,_stamp,_observed)
 ON CONFLICT(user_id) DO UPDATE SET organization_id=excluded.organization_id,work_date=excluded.work_date,config_key=excluded.config_key,
 inside=excluded.inside,candidate=excluded.candidate,candidate_since=excluded.candidate_since,candidate_accuracy=excluded.candidate_accuracy,last_seen=excluded.last_seen,last_device=excluded.last_device;
 RETURN result;
END $$;

-- Preserve the original work-hour location/visit implementation without exposing its bypass.
ALTER FUNCTION public.crm_record_location(double precision,double precision,double precision,timestamptz) SET SCHEMA private;
ALTER FUNCTION private.crm_record_location(double precision,double precision,double precision,timestamptz) RENAME TO crm_record_regular_location;
REVOKE ALL ON FUNCTION private.crm_record_regular_location(double precision,double precision,double precision,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.crm_record_location(_lat double precision,_lng double precision,_accuracy double precision,_observed timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); stamp timestamptz:=statement_timestamp(); result text; attendance text; extended boolean;
BEGIN
 PERFORM 1 FROM public.profiles WHERE id=actor AND organization_id=org AND status='active' AND location_sharing FOR UPDATE;
 IF NOT FOUND THEN RETURN 'sharing_disabled'; END IF;
 IF _lat IS NULL OR _lng IS NULL OR _accuracy IS NULL OR _observed IS NULL OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180
 OR _accuracy NOT BETWEEN 0 AND 100 OR _observed<stamp-interval '90 seconds' OR _observed>stamp+interval '15 seconds' THEN RETURN 'invalid_position'; END IF;
 extended:=NOT private.crm_in_work_hours(org,stamp);
 IF extended THEN
  IF private.crm_office_extended(org,actor,stamp) IS NULL OR private.crm_office_extended(org,actor,_observed) IS NULL THEN RETURN 'outside_hours'; END IF;
 ELSE
  result:=private.crm_record_regular_location(_lat,_lng,_accuracy,_observed);
  IF result<>'recorded' THEN RETURN result; END IF;
 END IF;
 attendance:=private.crm_office_process(org,actor,_lat,_lng,_accuracy,_observed,stamp);
 IF extended THEN RETURN CASE WHEN attendance IN ('checked_in','checked_out') THEN 'attendance_complete' ELSE 'attendance_only' END; END IF;
 RETURN 'recorded';
END $$;

-- Manual action uses server time. An explicitly requested GPS fix only evaluates reason requirement;
-- it is never presented as automatic GPS attendance or stored as duplicate location history.
CREATE FUNCTION public.crm_manual_attendance(_action text,_request uuid,_session uuid DEFAULT NULL,_reason text DEFAULT NULL,_notes text DEFAULT NULL,
 _lat double precision DEFAULT NULL,_lng double precision DEFAULT NULL,_accuracy double precision DEFAULT NULL,_observed timestamptz DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); stamp timestamptz:=statement_timestamp();
 o public.crm_office_attendance_settings; workday date; s public.crm_tracking_settings; session public.attendance_sessions;
 prior private.crm_attendance_requests; inside boolean:=false; result uuid; team uuid; kind text; opens timestamptz;
BEGIN
 IF _action IS NULL OR _action NOT IN ('in','out') OR _request IS NULL THEN RAISE EXCEPTION 'Invalid attendance action'; END IF;
 SELECT primary_team_id INTO team FROM public.profiles WHERE id=actor AND organization_id=org AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active member required' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM private.crm_attendance_requests WHERE user_id=actor AND request_id=_request;
 IF FOUND THEN
  IF prior.action<>_action OR (_action='out' AND prior.session_id IS DISTINCT FROM _session) THEN RAISE EXCEPTION 'Request already used'; END IF;
  RETURN prior.session_id;
 END IF;
 SELECT * INTO o FROM public.crm_office_attendance_settings WHERE organization_id=org;
 IF NOT coalesce(o.manual_enabled,true) THEN RAISE EXCEPTION 'Manual attendance disabled by administrator'; END IF;
 IF o.territory_id IS NOT NULL AND _lat BETWEEN -90 AND 90 AND _lng BETWEEN -180 AND 180 AND _accuracy BETWEEN 0 AND o.accuracy_m
  AND _observed BETWEEN stamp-interval '90 seconds' AND stamp+interval '15 seconds' THEN
  inside:=coalesce(private.crm_office_side(o.territory_id,org,_lat,_lng,_accuracy),false);
 END IF;
 IF NOT inside AND _lat IS NULL AND o.territory_id IS NOT NULL THEN
  SELECT coalesce(private.crm_office_side(o.territory_id,org,l.latitude,l.longitude,l.accuracy_m),false) INTO inside
   FROM public.crm_latest_locations l JOIN public.profiles p ON p.id=l.user_id AND p.organization_id=l.organization_id
   WHERE l.user_id=actor AND l.organization_id=org AND p.location_sharing AND l.recorded_at>stamp-interval '90 seconds'
     AND l.accuracy_m BETWEEN 0 AND o.accuracy_m;
  inside:=coalesce(inside,false);
 END IF;
 IF (NOT inside AND _reason IS NULL) OR (_reason IS NOT NULL AND _reason NOT IN ('Customer visit','Client meeting','Project site visit','Official fieldwork','Working remotely','Travel for company work','GPS unavailable','Internet unavailable','Other')) THEN
  RAISE EXCEPTION 'Select a manual attendance reason';
 END IF;
 IF _reason='Other' AND nullif(btrim(_notes),'') IS NULL THEN RAISE EXCEPTION 'Describe the other reason'; END IF;
 IF length(coalesce(_notes,''))>1000 THEN RAISE EXCEPTION 'Notes too long'; END IF;
 workday:=private.crm_office_day(org,stamp);
 IF _action='in' THEN
   SELECT * INTO session FROM public.attendance_sessions WHERE organization_id=org AND user_id=actor AND attendance_date=workday ORDER BY checked_in_at LIMIT 1 FOR UPDATE;
   IF FOUND THEN
    IF session.checked_out_at IS NOT NULL THEN RAISE EXCEPTION 'Attendance already completed for this day'; END IF;
    result:=session.id;
   ELSE
    SELECT * INTO s FROM public.crm_tracking_settings WHERE organization_id=org;
    opens:=(workday+s.starts_at) AT TIME ZONE 'Asia/Dhaka';
    kind:=CASE WHEN s.organization_id IS NOT NULL AND (NOT extract(dow FROM workday)::smallint=ANY(s.working_days) OR workday=ANY(coalesce(o.holidays,'{}'))) THEN 'holiday'
       WHEN stamp>opens+make_interval(mins=>coalesce(o.grace_minutes,10)) THEN 'late' ELSE 'present' END;
    INSERT INTO public.attendance_sessions(organization_id,user_id,team_id,checked_in_at,attendance_date,office_managed,classification,check_in_source,office_territory_id,check_in_reason,check_in_notes)
    VALUES(org,actor,team,stamp,workday,true,kind,'manual',o.territory_id,_reason,nullif(btrim(_notes),'')) RETURNING id INTO result;
    PERFORM private.write_audit(org,'attendance.checked_in','attendance',result,NULL,jsonb_build_object('source','manual','reason',_reason,'at',stamp));
   END IF;
 ELSE
   SELECT * INTO session FROM public.attendance_sessions WHERE id=_session AND organization_id=org AND user_id=actor FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'No authorized attendance session' USING ERRCODE='42501'; END IF;
   IF session.checked_out_at IS NOT NULL THEN
     INSERT INTO private.crm_attendance_requests VALUES(actor,_request,_action,session.id);
     RETURN session.id;
   END IF;
   IF stamp-session.checked_in_at>interval '24 hours' THEN RAISE EXCEPTION 'Use an authorized historical correction for this missing checkout'; END IF;
   UPDATE public.attendance_sessions SET checked_out_at=stamp,check_out_source='manual',check_out_reason=_reason,check_out_notes=nullif(btrim(_notes),'') WHERE id=session.id RETURNING id INTO result;
   PERFORM private.write_audit(org,'attendance.checked_out','attendance',result,NULL,jsonb_build_object('source','manual','reason',_reason,'at',stamp));
 END IF;
 INSERT INTO private.crm_attendance_requests VALUES(actor,_request,_action,result);
 RETURN result;
END $$;

-- Old clients cannot bypass the new manual reason / daily rules, even while deployment is rolling out.
CREATE OR REPLACE FUNCTION public.record_attendance(_action text,_latitude double precision DEFAULT NULL,_longitude double precision DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Refresh SIMEX CRM to use the updated attendance actions'; END $$;

CREATE FUNCTION public.crm_correct_attendance(_user uuid,_day date,_session uuid,_in timestamptz,_out timestamptz,_classification text,_reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); before public.attendance_sessions; result uuid; team uuid; stamp timestamptz:=statement_timestamp();
BEGIN
 IF NOT (private.is_org_admin() OR (private.my_role()::text='manager' AND _user<>auth.uid() AND private.manages_user(_user))) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 SELECT primary_team_id INTO team FROM public.profiles WHERE id=_user AND organization_id=org FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Member not found' USING ERRCODE='42501'; END IF;
 IF _day IS NULL OR _in IS NULL OR _in>stamp OR (_out IS NOT NULL AND (_out<_in OR _out>stamp OR _out-_in>interval '48 hours'))
 OR NOT (
    (_in AT TIME ZONE 'Asia/Dhaka')::date=_day
    OR private.crm_office_day(org,_in)=_day
 ) OR _classification IS NULL OR _classification NOT IN ('present','late','holiday','absent')
 OR coalesce(length(btrim(_reason)),0) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Invalid correction dates, status or reason'; END IF;
 IF _session IS NULL THEN
   IF EXISTS(SELECT 1 FROM public.attendance_sessions WHERE organization_id=org AND user_id=_user AND attendance_date=_day) THEN RAISE EXCEPTION 'Correct the existing session instead'; END IF;
   INSERT INTO public.attendance_sessions(organization_id,user_id,team_id,attendance_date,office_managed,checked_in_at,checked_out_at,classification,check_in_source,check_out_source,correction_count)
   VALUES(org,_user,team,_day,true,_in,_out,_classification,'correction',CASE WHEN _out IS NOT NULL THEN 'correction' END,1) RETURNING id INTO result;
 ELSE
   SELECT * INTO before FROM public.attendance_sessions WHERE id=_session AND organization_id=org AND user_id=_user AND attendance_date=_day FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Record not found' USING ERRCODE='42501'; END IF;
   UPDATE public.attendance_sessions SET checked_in_at=_in,checked_out_at=_out,classification=_classification,
     check_in_source=CASE WHEN checked_in_at IS DISTINCT FROM _in THEN 'correction' ELSE check_in_source END,
     check_out_source=CASE WHEN _out IS NULL THEN NULL WHEN checked_out_at IS DISTINCT FROM _out THEN 'correction' ELSE check_out_source END,
     correction_count=correction_count+1 WHERE id=_session RETURNING id INTO result;
 END IF;
 PERFORM private.write_audit(org,'attendance.corrected','attendance',result,
   CASE WHEN before.id IS NOT NULL THEN jsonb_build_object('check_in',before.checked_in_at,'check_out',before.checked_out_at,'classification',before.classification,'check_in_source',before.check_in_source,'check_out_source',before.check_out_source) END,
   jsonb_build_object('user_id',_user,'date',_day,'check_in',_in,'check_out',_out,'classification',_classification,'reason',_reason));
 RETURN result;
END $$;

CREATE FUNCTION public.crm_attendance_overview(_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); today date:=private.crm_office_day(org,statement_timestamp()); tracking public.crm_tracking_settings; office public.crm_office_attendance_settings; result jsonb; working boolean; close_at timestamptz;
BEGIN
 IF _day IS NULL OR _day> greatest(today,(statement_timestamp() AT TIME ZONE 'Asia/Dhaka')::date) THEN RAISE EXCEPTION 'Invalid day'; END IF;
 SELECT * INTO tracking FROM public.crm_tracking_settings WHERE organization_id=org;
 SELECT * INTO office FROM public.crm_office_attendance_settings WHERE organization_id=org;
 working:=coalesce(extract(dow FROM _day)::smallint=ANY(tracking.working_days),false) AND NOT _day=ANY(coalesce(office.holidays,'{}'));
 close_at:=(_day+CASE WHEN tracking.ends_at<tracking.starts_at THEN 1 ELSE 0 END+tracking.ends_at) AT TIME ZONE 'Asia/Dhaka';
 SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.full_name,'role',r.role,'team_id',p.primary_team_id,'manager_id',rm.manager_id,'eligible',p.status='active',
  'session',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a)-'check_in_latitude'-'check_in_longitude'-'check_out_latitude'-'check_out_longitude' END,
  'classification',coalesce(a.classification,CASE WHEN a.id IS NOT NULL THEN 'legacy' WHEN NOT working THEN 'holiday' WHEN statement_timestamp()>=close_at THEN 'absent' ELSE 'not_checked_in' END),
  'state',CASE WHEN a.checked_out_at IS NOT NULL THEN 'checked_out' WHEN a.id IS NULL THEN 'not_checked_in' WHEN _day<today THEN 'missing_checkout' WHEN statement_timestamp()>=close_at THEN 'awaiting_manual_checkout' ELSE 'checked_in' END,
  'presence',CASE WHEN _day<>today THEN 'unavailable' WHEN NOT p.location_sharing THEN 'disabled'
   WHEN pr.last_seen>statement_timestamp()-interval '150 seconds' AND pr.work_date=_day
     AND pr.config_key=concat(office.updated_at,'/',t.updated_at,'/',w.opens,'/',w.closes) THEN CASE WHEN pr.inside THEN 'inside' WHEN NOT pr.inside THEN 'outside' ELSE 'unavailable' END ELSE 'unavailable' END
  ) ORDER BY p.full_name,p.id),'[]') INTO result
 FROM public.profiles p JOIN public.user_roles r ON r.user_id=p.id AND r.organization_id=p.organization_id
 LEFT JOIN public.crm_reporting_managers rm ON rm.employee_id=p.id AND rm.organization_id=org
 LEFT JOIN LATERAL(SELECT * FROM public.attendance_sessions a WHERE a.organization_id=org AND a.user_id=p.id AND a.attendance_date=_day ORDER BY a.checked_in_at DESC LIMIT 1)a ON true
 LEFT JOIN private.crm_office_presence pr ON pr.user_id=p.id AND pr.organization_id=org
 LEFT JOIN public.territories t ON t.id=office.territory_id AND t.organization_id=org AND t.status='active'
 LEFT JOIN LATERAL private.crm_office_window(org,statement_timestamp()) w ON true
 WHERE p.organization_id=org AND (p.status='active' OR a.id IS NOT NULL) AND (p.id=auth.uid() OR private.is_org_admin() OR private.manages_user(p.id));
 RETURN jsonb_build_object('day',_day,'today',today,'working',working,'close_at',close_at,'rows',result);
END $$;

CREATE FUNCTION public.crm_attendance_corrections(_session uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); target uuid; result jsonb;
BEGIN
 SELECT user_id INTO target FROM public.attendance_sessions WHERE id=_session AND organization_id=org;
 IF target IS NULL OR NOT (target=auth.uid() OR private.is_org_admin() OR private.manages_user(target)) THEN
  RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('at',created_at,'actor_id',actor_id,'before',old_values,'after',new_values) ORDER BY created_at),'[]')
 INTO result FROM public.audit_logs WHERE organization_id=org AND entity_id=_session AND action='attendance.corrected';
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.crm_attendance_corrections(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_attendance_corrections(uuid) TO authenticated;

-- Office attendance territory remains visible to active organization members, but no write privilege is expanded.
CREATE POLICY crm_office_territory_read ON public.territories FOR SELECT TO authenticated
 USING(organization_id=(SELECT private.current_org()) AND EXISTS(SELECT 1 FROM public.crm_office_attendance_settings o WHERE o.organization_id=territories.organization_id AND o.territory_id=territories.id));

REVOKE ALL ON FUNCTION private.crm_reset_office_presence(),private.crm_office_day(uuid,timestamptz),private.crm_office_window(uuid,timestamptz),
 private.crm_office_side(uuid,uuid,double precision,double precision,double precision),private.crm_office_extended(uuid,uuid,timestamptz),
 private.crm_office_process(uuid,uuid,double precision,double precision,double precision,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.crm_set_preferred_display_name(text),public.crm_save_office_attendance_settings(jsonb),public.crm_office_tracking_access(),
 public.crm_record_location(double precision,double precision,double precision,timestamptz),public.crm_manual_attendance(text,uuid,uuid,text,text,double precision,double precision,double precision,timestamptz),
 public.crm_correct_attendance(uuid,date,uuid,timestamptz,timestamptz,text,text),public.crm_attendance_overview(date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.crm_set_preferred_display_name(text),public.crm_save_office_attendance_settings(jsonb),public.crm_office_tracking_access(),
 public.crm_record_location(double precision,double precision,double precision,timestamptz),public.crm_manual_attendance(text,uuid,uuid,text,text,double precision,double precision,double precision,timestamptz),
 public.crm_correct_attendance(uuid,date,uuid,timestamptz,timestamptz,text,text),public.crm_attendance_overview(date) TO authenticated;
NOTIFY pgrst,'reload schema';
