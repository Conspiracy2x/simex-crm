-- Customer records and field work use the existing organization and lead authorization boundaries.
ALTER TABLE public.leads
  ADD COLUMN relationship_type text NOT NULL DEFAULT 'prospect' CHECK (relationship_type IN ('prospect','customer')),
  ADD COLUMN customer_since date,
  ADD COLUMN products_of_interest text;

CREATE TABLE public.crm_customer_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('head_office','branch','factory','warehouse','project_site','other')),
  address text,
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  notes text,
  is_primary boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (NOT is_primary OR active)
);
CREATE UNIQUE INDEX crm_location_primary ON public.crm_customer_locations(lead_id) WHERE is_primary;
CREATE INDEX crm_locations_by_lead ON public.crm_customer_locations(organization_id,lead_id);
CREATE INDEX crm_active_location_scan ON public.crm_customer_locations(organization_id,latitude,longitude)
  WHERE active AND latitude IS NOT NULL;
ALTER TABLE public.crm_customer_locations ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_customer_locations TO authenticated;
CREATE POLICY crm_location_read ON public.crm_customer_locations FOR SELECT TO authenticated
  USING (organization_id=(SELECT private.current_org()) AND private.can_view_lead(lead_id));

INSERT INTO public.crm_customer_locations
  (organization_id,lead_id,name,kind,address,latitude,longitude,is_primary)
SELECT organization_id,id,'Primary location','other',address,
  CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN latitude END,
  CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN longitude END,true
FROM public.leads WHERE latitude IS NOT NULL OR longitude IS NOT NULL OR nullif(btrim(address),'') IS NOT NULL;

-- Existing map-pin edits continue to update the designated primary location.
CREATE FUNCTION private.crm_sync_primary_location() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.latitude IS NULL AND NEW.longitude IS NULL AND nullif(btrim(NEW.address),'') IS NULL
     AND NOT EXISTS(SELECT 1 FROM public.crm_customer_locations WHERE lead_id=NEW.id AND is_primary) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.crm_customer_locations(organization_id,lead_id,name,kind,address,latitude,longitude,is_primary)
  VALUES (NEW.organization_id,NEW.id,'Primary location','other',NEW.address,
    CASE WHEN NEW.longitude IS NOT NULL THEN NEW.latitude END,
    CASE WHEN NEW.latitude IS NOT NULL THEN NEW.longitude END,true)
  ON CONFLICT (lead_id) WHERE is_primary DO UPDATE
  SET address=excluded.address,latitude=excluded.latitude,longitude=excluded.longitude;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_sync_primary_location AFTER INSERT OR UPDATE OF address,latitude,longitude ON public.leads
FOR EACH ROW EXECUTE FUNCTION private.crm_sync_primary_location();

CREATE FUNCTION public.crm_save_customer_location(_lead uuid,_id uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); saved uuid; old_primary boolean; next_primary boolean;
  lat double precision:=nullif(_data->>'latitude','')::double precision;
  lng double precision:=nullif(_data->>'longitude','')::double precision;
BEGIN
  PERFORM 1 FROM public.leads WHERE id=_lead AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR NOT private.can_edit_lead(_lead) THEN RAISE EXCEPTION 'Lead edit access required' USING ERRCODE='42501'; END IF;
  IF _id IS NOT NULL THEN
    SELECT is_primary INTO old_primary FROM public.crm_customer_locations WHERE id=_id AND lead_id=_lead;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer location unavailable'; END IF;
  END IF;
  next_primary := coalesce((_data->>'is_primary')::boolean,false) OR coalesce(old_primary,false)
    OR NOT EXISTS(SELECT 1 FROM public.crm_customer_locations WHERE lead_id=_lead AND is_primary);
  IF next_primary AND NOT coalesce((_data->>'active')::boolean,true) THEN
    RAISE EXCEPTION 'Choose another primary location before deactivating this location';
  END IF;
  IF next_primary THEN
    UPDATE public.crm_customer_locations SET is_primary=false WHERE lead_id=_lead AND is_primary AND id IS DISTINCT FROM _id;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_customer_locations(organization_id,lead_id,name,kind,address,latitude,longitude,notes,is_primary,active)
    VALUES(org,_lead,btrim(_data->>'name'),_data->>'kind',nullif(btrim(_data->>'address'),''),lat,lng,
      nullif(btrim(_data->>'notes'),''),next_primary,coalesce((_data->>'active')::boolean,true))
    RETURNING id INTO saved;
  ELSE
    UPDATE public.crm_customer_locations
    SET name=btrim(_data->>'name'),kind=_data->>'kind',address=nullif(btrim(_data->>'address'),''),
      latitude=lat,longitude=lng,notes=nullif(btrim(_data->>'notes'),''),is_primary=next_primary,
      active=coalesce((_data->>'active')::boolean,true)
    WHERE id=_id AND lead_id=_lead RETURNING id INTO saved;
  END IF;
  IF next_primary THEN
    UPDATE public.leads SET latitude=lat,longitude=lng,address=nullif(btrim(_data->>'address'),'') WHERE id=_lead;
  END IF;
  PERFORM private.write_audit(org,'lead.customer_location_saved','lead',_lead,NULL,jsonb_build_object('location_id',saved));
  RETURN saved;
END $$;

CREATE TABLE public.crm_tracking_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
  working_days smallint[] NOT NULL DEFAULT ARRAY[0,1,2,3,4,6]::smallint[]
    CHECK (cardinality(working_days)>0 AND working_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[] AND array_position(working_days,NULL) IS NULL),
  starts_at time NOT NULL DEFAULT '09:00',
  ends_at time NOT NULL DEFAULT '18:00',
  moving_seconds integer NOT NULL DEFAULT 30 CHECK(moving_seconds BETWEEN 15 AND 120),
  stationary_seconds integer NOT NULL DEFAULT 180 CHECK(stationary_seconds BETWEEN moving_seconds AND 600),
  idle_seconds integer NOT NULL DEFAULT 300 CHECK(idle_seconds BETWEEN stationary_seconds AND 900),
  stop_minutes integer NOT NULL DEFAULT 5 CHECK(stop_minutes BETWEEN 2 AND 60),
  customer_radius_m integer NOT NULL DEFAULT 100 CHECK(customer_radius_m BETWEEN 25 AND 500),
  CHECK(starts_at <> ends_at)
);
INSERT INTO public.crm_tracking_settings(organization_id) SELECT id FROM public.organizations;
ALTER TABLE public.crm_tracking_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_tracking_settings TO authenticated;
CREATE POLICY crm_tracking_read ON public.crm_tracking_settings FOR SELECT TO authenticated
  USING (organization_id=(SELECT private.current_org()));
CREATE FUNCTION private.crm_tracking_settings(_org uuid) RETURNS public.crm_tracking_settings
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (SELECT s FROM public.crm_tracking_settings s WHERE organization_id=_org)
$$;
CREATE FUNCTION private.crm_in_work_hours(_org uuid,_moment timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce((
    SELECT CASE WHEN s.starts_at < s.ends_at THEN
      extract(dow FROM d.local_time)::smallint=ANY(s.working_days)
      AND d.local_time::time>=s.starts_at AND d.local_time::time<s.ends_at
    ELSE (d.local_time::time>=s.starts_at AND extract(dow FROM d.local_time)::smallint=ANY(s.working_days))
      OR (d.local_time::time<s.ends_at AND extract(dow FROM d.local_time-interval '1 day')::smallint=ANY(s.working_days))
    END
    FROM public.crm_tracking_settings s
    CROSS JOIN LATERAL (SELECT _moment AT TIME ZONE 'Asia/Dhaka' AS local_time) d
    WHERE s.organization_id=_org
  ),false)
$$;
CREATE FUNCTION public.crm_set_tracking_settings(_data jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
  IF private.my_role()::text IS DISTINCT FROM 'developer' THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE='42501'; END IF;
  INSERT INTO public.crm_tracking_settings
  VALUES(org,ARRAY(SELECT jsonb_array_elements_text(_data->'working_days')::smallint),
    (_data->>'starts_at')::time,(_data->>'ends_at')::time,(_data->>'moving_seconds')::integer,
    (_data->>'stationary_seconds')::integer,(_data->>'idle_seconds')::integer,
    (_data->>'stop_minutes')::integer,(_data->>'customer_radius_m')::integer)
  ON CONFLICT (organization_id) DO UPDATE SET working_days=excluded.working_days,
    starts_at=excluded.starts_at,ends_at=excluded.ends_at,moving_seconds=excluded.moving_seconds,
    stationary_seconds=excluded.stationary_seconds,idle_seconds=excluded.idle_seconds,
    stop_minutes=excluded.stop_minutes,customer_radius_m=excluded.customer_radius_m;
  PERFORM private.write_audit(org,'tracking.schedule_updated','organization',org,NULL,_data);
END $$;

CREATE TABLE public.crm_latest_locations (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
  accuracy_m double precision NOT NULL CHECK(accuracy_m BETWEEN 0 AND 100),
  recorded_at timestamptz NOT NULL,
  device_observed_at timestamptz NOT NULL,
  stop_started_at timestamptz,
  stop_latitude double precision,
  stop_longitude double precision,
  last_history_at timestamptz NOT NULL
);
ALTER TABLE public.crm_latest_locations ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_latest_locations TO authenticated;
CREATE POLICY crm_latest_read ON public.crm_latest_locations FOR SELECT TO authenticated
  USING (organization_id=(SELECT private.current_org()) AND recorded_at > now()-interval '90 days'
    AND (user_id=(SELECT auth.uid()) OR (
      private.crm_in_work_hours(organization_id,now())
      AND (private.is_org_admin() OR private.manages_user(user_id))
      AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=user_id AND p.location_sharing AND p.status='active')
    )));
CREATE INDEX crm_locations_retention ON public.employee_locations(recorded_at);
REVOKE INSERT ON public.employee_locations FROM authenticated;
ALTER POLICY "Scoped location access" ON public.employee_locations USING (
  recorded_at>now()-interval '90 days' AND organization_id=(SELECT private.current_org())
  AND (user_id=(SELECT auth.uid()) OR (
    (private.is_org_admin() OR private.manages_user(user_id))
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=employee_locations.user_id AND p.location_sharing AND p.status='active')
  ))
);

CREATE TABLE public.crm_tracking_diagnostics (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  status text NOT NULL CHECK(status IN ('gps_unavailable','permission_denied','invalid_reading','active')),
  reported_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_tracking_diagnostics ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_tracking_diagnostics TO authenticated;
CREATE POLICY crm_diagnostics_read ON public.crm_tracking_diagnostics FOR SELECT TO authenticated
USING (organization_id=(SELECT private.current_org()) AND reported_at>now()-interval '1 day' AND
  (user_id=(SELECT auth.uid()) OR ((private.is_org_admin() OR private.manages_user(user_id))
    AND private.crm_in_work_hours(organization_id,now())
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=user_id AND p.status='active' AND p.location_sharing))));
CREATE FUNCTION public.crm_report_location_status(_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid();
BEGIN
  IF NOT private.crm_in_work_hours(org,now()) THEN RETURN; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND location_sharing AND status='active') THEN RETURN; END IF;
  INSERT INTO public.crm_tracking_diagnostics(user_id,organization_id,status)
  VALUES(actor,org,_status)
  ON CONFLICT(user_id) DO UPDATE SET status=excluded.status,reported_at=clock_timestamp()
  WHERE crm_tracking_diagnostics.status IS DISTINCT FROM excluded.status
    OR crm_tracking_diagnostics.reported_at<now()-interval '30 minutes';
END $$;

CREATE OR REPLACE FUNCTION public.get_latest_locations()
RETURNS TABLE(user_id uuid,latitude double precision,longitude double precision,accuracy_m double precision,recorded_at timestamptz,is_sharing boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT l.user_id,l.latitude,l.longitude,l.accuracy_m,l.recorded_at,p.location_sharing
 FROM public.crm_latest_locations l JOIN public.profiles p ON p.id=l.user_id
 WHERE p.status='active' AND p.location_sharing AND private.crm_in_work_hours(l.organization_id,now())
   AND l.recorded_at>now()-interval '12 hours'
$$;

CREATE TABLE public.crm_customer_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id),
  location_id uuid REFERENCES public.crm_customer_locations(id),
  employee_id uuid NOT NULL REFERENCES public.profiles(id),
  arrived_at timestamptz NOT NULL,
  departed_at timestamptz,
  purpose text,
  meeting_notes text,
  outcome text,
  follow_up_at timestamptz,
  source text NOT NULL CHECK(source IN ('manual','gps')),
  status text NOT NULL CHECK(status IN ('suggested','confirmed','dismissed')),
  historical_reason text,
  possible_location_count integer,
  CHECK(departed_at IS NULL OR departed_at>=arrived_at),
  CHECK(source='gps' OR status='confirmed')
);
CREATE UNIQUE INDEX crm_unique_visit_stop ON public.crm_customer_visits(employee_id,arrived_at) WHERE source='gps';
CREATE INDEX crm_visits_lead ON public.crm_customer_visits(organization_id,lead_id,arrived_at DESC);
CREATE INDEX crm_visits_employee ON public.crm_customer_visits(organization_id,employee_id,arrived_at DESC);
CREATE INDEX crm_visit_retention ON public.crm_customer_visits(arrived_at) WHERE status<>'confirmed';
ALTER TABLE public.crm_customer_visits ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_customer_visits TO authenticated;
CREATE POLICY crm_visits_read ON public.crm_customer_visits FOR SELECT TO authenticated USING (
  organization_id=(SELECT private.current_org())
  AND (status='confirmed' OR (arrived_at>now()-interval '90 days' AND employee_id=(SELECT auth.uid())))
  AND private.can_view_lead(lead_id)
  AND (employee_id=(SELECT auth.uid()) OR private.is_org_admin() OR private.manages_user(employee_id))
);

CREATE FUNCTION private.crm_distance_m(_lat double precision,_lng double precision,_lat2 double precision,_lng2 double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
 SELECT 12742000*asin(least(1.0,sqrt(power(sin(radians(_lat2-_lat)/2),2)
   +cos(radians(_lat))*cos(radians(_lat2))*power(sin(radians(_lng2-_lng)/2),2))))
$$;

CREATE FUNCTION public.crm_record_location(_lat double precision,_lng double precision,_accuracy double precision,_observed timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); stamp timestamptz:=statement_timestamp();
  previous public.crm_latest_locations; config public.crm_tracking_settings; candidate record;
  moved double precision; elapsed double precision; start_stop timestamptz; anchor_lat double precision;
  anchor_lng double precision; append_history boolean;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=actor AND organization_id=org AND status='active' AND location_sharing FOR UPDATE;
  IF NOT FOUND THEN RETURN 'sharing_disabled'; END IF;
  IF NOT private.crm_in_work_hours(org,stamp) THEN RETURN 'outside_hours'; END IF;
  IF _lat IS NULL OR _lng IS NULL OR _accuracy IS NULL OR _observed IS NULL
    OR _lat NOT BETWEEN -90 AND 90 OR _lng NOT BETWEEN -180 AND 180 OR _accuracy NOT BETWEEN 0 AND 100
    OR _observed<stamp-interval '90 seconds' OR _observed>stamp+interval '15 seconds'
  THEN RETURN 'invalid_position'; END IF;
  config:=private.crm_tracking_settings(org);
  SELECT * INTO previous FROM public.crm_latest_locations WHERE user_id=actor;
  elapsed:=extract(epoch FROM stamp-previous.recorded_at);
  IF previous.user_id IS NOT NULL AND (_observed<=previous.device_observed_at OR elapsed<12) THEN RETURN 'duplicate'; END IF;
  moved:=private.crm_distance_m(previous.latitude,previous.longitude,_lat,_lng);
  IF elapsed<900 AND moved>greatest(250,elapsed*70+coalesce(previous.accuracy_m,0)+_accuracy) THEN RETURN 'invalid_motion'; END IF;
  IF elapsed<=config.idle_seconds*2 AND previous.stop_started_at IS NOT NULL
     AND private.crm_distance_m(previous.stop_latitude,previous.stop_longitude,_lat,_lng)<=greatest(50,(previous.accuracy_m+_accuracy)/2) THEN
    start_stop:=previous.stop_started_at; anchor_lat:=previous.stop_latitude; anchor_lng:=previous.stop_longitude;
  ELSIF previous.user_id IS NULL OR elapsed>config.idle_seconds*2 OR moved<=greatest(50,(previous.accuracy_m+_accuracy)/2) THEN
    start_stop:=stamp; anchor_lat:=_lat; anchor_lng:=_lng;
  END IF;
  IF previous.stop_started_at IS NOT NULL AND start_stop IS DISTINCT FROM previous.stop_started_at AND elapsed<=config.idle_seconds*2 THEN
    UPDATE public.crm_customer_visits SET departed_at=stamp
    WHERE employee_id=actor AND arrived_at=previous.stop_started_at AND source='gps' AND status='suggested';
  END IF;
  append_history:=previous.user_id IS NULL OR start_stop IS DISTINCT FROM previous.stop_started_at
    OR moved>greatest(50,(previous.accuracy_m+_accuracy)/2)
    OR stamp-previous.last_history_at >= interval '15 minutes';
  IF append_history THEN
    INSERT INTO public.employee_locations(organization_id,user_id,latitude,longitude,accuracy_m,recorded_at)
    VALUES(org,actor,_lat,_lng,_accuracy,stamp);
  END IF;
  INSERT INTO public.crm_latest_locations VALUES(actor,org,_lat,_lng,_accuracy,stamp,_observed,
    start_stop,anchor_lat,anchor_lng,CASE WHEN append_history THEN stamp ELSE previous.last_history_at END)
  ON CONFLICT(user_id) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,
    accuracy_m=excluded.accuracy_m,recorded_at=excluded.recorded_at,device_observed_at=excluded.device_observed_at,
    stop_started_at=excluded.stop_started_at,stop_latitude=excluded.stop_latitude,
    stop_longitude=excluded.stop_longitude,last_history_at=excluded.last_history_at;
  IF stamp-start_stop>=make_interval(mins=>config.stop_minutes) AND _accuracy<=config.customer_radius_m/2 THEN
    SELECT l.id,l.lead_id,count(*) OVER()::integer AS matches INTO candidate
    FROM public.crm_customer_locations l
    WHERE l.organization_id=org AND l.active
      AND l.latitude BETWEEN _lat-config.customer_radius_m/110000.0 AND _lat+config.customer_radius_m/110000.0
      AND private.can_contribute_lead(l.lead_id)
      AND private.crm_distance_m(l.latitude,l.longitude,_lat,_lng)+_accuracy<=config.customer_radius_m
    ORDER BY private.crm_distance_m(l.latitude,l.longitude,_lat,_lng),l.id LIMIT 1;
    IF FOUND THEN
      INSERT INTO public.crm_customer_visits(organization_id,lead_id,location_id,employee_id,arrived_at,departed_at,source,status,possible_location_count)
      VALUES(org,candidate.lead_id,candidate.id,actor,start_stop,stamp,'gps','suggested',candidate.matches)
      ON CONFLICT (employee_id,arrived_at) WHERE source='gps' DO UPDATE SET departed_at=excluded.departed_at
      WHERE crm_customer_visits.status='suggested';
    END IF;
  END IF;
  RETURN 'recorded';
END $$;

CREATE FUNCTION public.crm_save_visit(_lead uuid,_location uuid,_suggestion uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); visit public.crm_customer_visits; result uuid;
  arrival timestamptz; departure timestamptz; reason text:=nullif(btrim(_data->>'historical_reason'),'');
BEGIN
  IF NOT private.can_contribute_lead(_lead) THEN RAISE EXCEPTION 'Customer visit access required' USING ERRCODE='42501'; END IF;
  IF _suggestion IS NOT NULL THEN
    SELECT * INTO visit FROM public.crm_customer_visits WHERE id=_suggestion AND organization_id=org AND employee_id=actor
      AND status='suggested' AND arrived_at>now()-interval '90 days' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Suggestion unavailable'; END IF;
    IF _data->>'action'='dismiss' THEN
      UPDATE public.crm_customer_visits SET status='dismissed' WHERE id=visit.id;
      RETURN visit.id;
    END IF;
  END IF;
  IF _location IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.crm_customer_locations
      WHERE id=_location AND lead_id=_lead AND organization_id=org AND active) THEN
    RAISE EXCEPTION 'Select an active location for this customer';
  END IF;
  arrival:=coalesce(nullif(_data->>'arrived_at','')::timestamptz,visit.arrived_at,CASE WHEN NOT coalesce((_data->>'historical')::boolean,false) THEN now() END);
  departure:=coalesce(nullif(_data->>'departed_at','')::timestamptz,visit.departed_at);
  IF arrival IS NULL OR arrival>now() OR departure>now() THEN RAISE EXCEPTION 'Enter valid past visit times'; END IF;
  IF _suggestion IS NULL AND (arrival<now()-interval '1 hour' OR coalesce((_data->>'historical')::boolean,false))
    AND reason IS NULL THEN RAISE EXCEPTION 'Enter a reason for the historical visit'; END IF;
  IF _suggestion IS NULL THEN
    INSERT INTO public.crm_customer_visits(organization_id,lead_id,location_id,employee_id,arrived_at,departed_at,source,status,historical_reason)
    VALUES(org,_lead,_location,actor,arrival,departure,'manual','confirmed',reason) RETURNING id INTO result;
  ELSE
    result:=visit.id;
  END IF;
  UPDATE public.crm_customer_visits SET lead_id=_lead,location_id=_location,arrived_at=arrival,departed_at=departure,
    status='confirmed',purpose=nullif(btrim(_data->>'purpose'),''),meeting_notes=nullif(btrim(_data->>'meeting_notes'),''),
    outcome=nullif(btrim(_data->>'outcome'),''),follow_up_at=nullif(_data->>'follow_up_at','')::timestamptz WHERE id=result;
  PERFORM private.write_audit(org,'lead.customer_visit_confirmed','lead',_lead,NULL,jsonb_build_object('visit_id',result));
  RETURN result;
END $$;

CREATE FUNCTION private.crm_purge_gps() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  DELETE FROM public.employee_locations WHERE recorded_at<=now()-interval '90 days';
  DELETE FROM public.crm_latest_locations WHERE recorded_at<=now()-interval '90 days';
  DELETE FROM public.crm_tracking_diagnostics WHERE reported_at<=now()-interval '1 day';
  DELETE FROM public.crm_customer_visits WHERE status<>'confirmed' AND arrived_at<=now()-interval '90 days';
$$;
REVOKE ALL ON FUNCTION private.crm_purge_gps() FROM PUBLIC, anon, authenticated;

-- Private doorbells carry no location or employee identifier. Reads remain RLS scoped.
CREATE POLICY crm_location_signals ON realtime.messages FOR SELECT TO authenticated
  USING (realtime.topic()='crm-locations:'||(SELECT private.current_org())::text);
CREATE FUNCTION private.crm_location_ring() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='profiles' THEN
    IF NOT NEW.location_sharing THEN
      DELETE FROM public.crm_latest_locations WHERE user_id=NEW.id;
      DELETE FROM public.crm_tracking_diagnostics WHERE user_id=NEW.id;
    END IF;
  END IF;
  PERFORM realtime.send('{}'::jsonb,'changed','crm-locations:'||NEW.organization_id::text,true);
  RETURN NEW;
END $$;
CREATE TRIGGER crm_latest_ring AFTER INSERT OR UPDATE ON public.crm_latest_locations
  FOR EACH ROW EXECUTE FUNCTION private.crm_location_ring();
CREATE TRIGGER crm_consent_ring AFTER UPDATE OF location_sharing ON public.profiles
  FOR EACH ROW WHEN (OLD.location_sharing IS DISTINCT FROM NEW.location_sharing)
  EXECUTE FUNCTION private.crm_location_ring();

CREATE TABLE public.crm_product_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 100),
  specification_keys text[] NOT NULL DEFAULT '{}',
  UNIQUE(organization_id,name)
);
CREATE TABLE public.crm_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  category_id uuid NOT NULL REFERENCES public.crm_product_categories(id),
  code text NOT NULL CHECK(length(code) BETWEEN 1 AND 64),
  name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
  description text, specifications jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(specifications)='object'),
  units text[] NOT NULL CHECK(cardinality(units) BETWEEN 1 AND 20 AND array_position(units,NULL) IS NULL),
  default_unit text NOT NULL CHECK(default_unit=ANY(units)),
  image_url text CHECK(image_url IS NULL OR image_url LIKE 'https://%'),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(organization_id,code)
);
CREATE TABLE public.crm_sales_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
  sales_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  lead_id uuid NOT NULL REFERENCES public.leads(id), project_id uuid REFERENCES public.leads(id),
  created_by uuid NOT NULL REFERENCES public.profiles(id), employee_id uuid NOT NULL REFERENCES public.profiles(id),
  team_id uuid REFERENCES public.teams(id), ordered_on date NOT NULL CHECK(isfinite(ordered_on)),
  reference text, remarks text, import_key text, request_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','confirmed','cancelled')),
  decision_reason text, total numeric(24,2) NOT NULL DEFAULT 0 CHECK(total>=0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,import_key),
  UNIQUE(organization_id,created_by,request_id)
);
CREATE INDEX crm_sales_lead_date ON public.crm_sales_orders(organization_id,lead_id,ordered_on DESC,id);
CREATE INDEX crm_sales_scope ON public.crm_sales_orders(organization_id,team_id,employee_id,created_by);
CREATE INDEX crm_sales_monthly ON public.crm_sales_orders(organization_id,ordered_on) WHERE status='confirmed';
CREATE INDEX crm_sales_project ON public.crm_sales_orders(project_id) WHERE status='confirmed';
CREATE TABLE public.crm_sales_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.crm_sales_orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.crm_products(id),
  product_code text NOT NULL, product_name text NOT NULL, category_name text NOT NULL,
  specifications jsonb NOT NULL CHECK(jsonb_typeof(specifications)='object'),
  unit text NOT NULL, quantity numeric(20,6) NOT NULL CHECK(quantity>0 AND quantity<1e12),
  unit_price numeric(20,4) NOT NULL CHECK(unit_price>=0 AND unit_price<1e12),
  discount numeric(20,2) NOT NULL DEFAULT 0 CHECK(discount>=0 AND discount<=round(quantity*unit_price,2)),
  line_total numeric(24,2) GENERATED ALWAYS AS (round(quantity*unit_price,2)-discount) STORED
);
CREATE INDEX crm_sales_items_order ON public.crm_sales_items(order_id);
CREATE TABLE public.crm_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES public.crm_sales_orders(id),
  delivery_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  delivered_on date NOT NULL CHECK(isfinite(delivered_on)),
  employee_id uuid NOT NULL REFERENCES public.profiles(id),
  reference text, remarks text, import_key text, request_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','submitted','returned','confirmed','cancelled')),
  decision_reason text, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(order_id,import_key),
  UNIQUE(order_id,employee_id,request_id)
);
CREATE UNIQUE INDEX crm_delivery_reference ON public.crm_deliveries(order_id,lower(reference))
  WHERE reference IS NOT NULL AND status<>'cancelled';
CREATE TABLE public.crm_delivery_items (
  delivery_id uuid NOT NULL REFERENCES public.crm_deliveries(id) ON DELETE CASCADE,
  order_item_id uuid NOT NULL REFERENCES public.crm_sales_items(id),
  quantity numeric(20,6) NOT NULL CHECK(quantity>0 AND quantity<1e12),
  PRIMARY KEY(delivery_id,order_item_id)
);
CREATE INDEX crm_delivery_quantity ON public.crm_delivery_items(order_item_id);
CREATE INDEX crm_delivery_order ON public.crm_deliveries(order_id,status);

CREATE FUNCTION private.crm_sales_approver(_employee uuid,_team uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(private.my_role()::text='developer' OR
    (private.my_role()::text='manager' AND (private.manages_team(_team) OR private.manages_user(_employee))),false)
$$;
CREATE FUNCTION private.crm_sales_read(_order uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT EXISTS (SELECT 1 FROM public.crm_sales_orders s WHERE s.id=_order
    AND s.organization_id=private.current_org() AND
    (s.created_by=auth.uid() OR private.crm_sales_approver(s.employee_id,s.team_id)))
$$;
ALTER TABLE public.crm_product_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sales_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_sales_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_delivery_items ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.crm_product_categories,public.crm_products,public.crm_sales_orders,
  public.crm_sales_items,public.crm_deliveries,public.crm_delivery_items TO authenticated;
CREATE POLICY crm_category_read ON public.crm_product_categories FOR SELECT TO authenticated USING (organization_id=(SELECT private.current_org()));
CREATE POLICY crm_product_read ON public.crm_products FOR SELECT TO authenticated USING (organization_id=(SELECT private.current_org()));
CREATE POLICY crm_order_read ON public.crm_sales_orders FOR SELECT TO authenticated USING (private.crm_sales_read(id));
CREATE POLICY crm_items_read ON public.crm_sales_items FOR SELECT TO authenticated USING (private.crm_sales_read(order_id));
CREATE POLICY crm_delivery_read ON public.crm_deliveries FOR SELECT TO authenticated USING (private.crm_sales_read(order_id));
CREATE POLICY crm_delivery_items_read ON public.crm_delivery_items FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.crm_deliveries d WHERE d.id=delivery_id AND private.crm_sales_read(d.order_id))
);

CREATE FUNCTION public.crm_save_product_category(_id uuid,_name text,_keys text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result uuid;
BEGIN
  IF private.my_role()::text IS DISTINCT FROM 'developer' THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE='42501'; END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_product_categories(organization_id,name,specification_keys)
    VALUES(org,btrim(_name),coalesce(_keys,'{}')) RETURNING id INTO result;
  ELSE
    UPDATE public.crm_product_categories SET name=btrim(_name),specification_keys=coalesce(_keys,'{}')
      WHERE id=_id AND organization_id=org RETURNING id INTO result;
  END IF;
  IF result IS NULL THEN RAISE EXCEPTION 'Category unavailable'; END IF;
  PERFORM private.write_audit(org,'sales.category_saved','product_category',result,NULL,NULL);
  RETURN result;
END $$;
CREATE FUNCTION public.crm_save_product(_id uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result uuid; category public.crm_product_categories;
  spec jsonb:=coalesce(_data->'specifications','{}'::jsonb);
  supported text[]:=ARRAY(SELECT DISTINCT btrim(unit) FROM jsonb_array_elements_text(_data->'units') AS u(unit) WHERE btrim(unit)<>'');
BEGIN
  IF private.my_role()::text IS DISTINCT FROM 'developer' THEN RAISE EXCEPTION 'Developer access required' USING ERRCODE='42501'; END IF;
  SELECT * INTO category FROM public.crm_product_categories WHERE id=(_data->>'category_id')::uuid AND organization_id=org;
  IF NOT FOUND THEN RAISE EXCEPTION 'Category unavailable'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_object_keys(spec) k WHERE NOT (k=ANY(category.specification_keys))) THEN
    RAISE EXCEPTION 'A specification is not defined for this category';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_products(organization_id,category_id,code,name,description,specifications,units,default_unit,image_url,active)
    VALUES(org,category.id,upper(btrim(_data->>'code')),btrim(_data->>'name'),nullif(btrim(_data->>'description'),''),
      spec,supported,_data->>'default_unit',nullif(btrim(_data->>'image_url'),''),coalesce((_data->>'active')::boolean,true))
    RETURNING id INTO result;
  ELSE
    UPDATE public.crm_products SET category_id=category.id,code=upper(btrim(_data->>'code')),name=btrim(_data->>'name'),
      description=nullif(btrim(_data->>'description'),''),specifications=spec,units=supported,default_unit=_data->>'default_unit',
      image_url=nullif(btrim(_data->>'image_url'),''),active=coalesce((_data->>'active')::boolean,true)
    WHERE id=_id AND organization_id=org RETURNING id INTO result;
  END IF;
  IF result IS NULL THEN RAISE EXCEPTION 'Product unavailable'; END IF;
  PERFORM private.write_audit(org,'sales.product_saved','product',result,NULL,NULL);
  RETURN result;
END $$;

CREATE FUNCTION public.crm_save_sale(_id uuid,_data jsonb,_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); sale public.crm_sales_orders; customer public.leads;
  item jsonb; product public.crm_products; category public.crm_product_categories; item_spec jsonb; result uuid;
  employee uuid:=coalesce(nullif(_data->>'employee_id','')::uuid,actor);
  project uuid:=nullif(_data->>'project_id','')::uuid; import_key text:=nullif(btrim(_data->>'import_key'),'');
  attributed_team uuid; request uuid:=nullif(_data->>'request_id','')::uuid;
BEGIN
  SELECT * INTO customer FROM public.leads WHERE id=(_data->>'lead_id')::uuid AND organization_id=org AND deleted_at IS NULL;
  IF NOT FOUND OR NOT private.can_contribute_lead(customer.id) THEN RAISE EXCEPTION 'Customer access required' USING ERRCODE='42501'; END IF;
  IF project IS NOT NULL AND NOT private.can_view_lead(project) THEN RAISE EXCEPTION 'Project access required' USING ERRCODE='42501'; END IF;
  SELECT primary_team_id INTO attributed_team FROM public.profiles WHERE id=employee AND organization_id=org AND status='active';
  IF NOT FOUND OR (employee<>actor AND NOT private.crm_sales_approver(employee,attributed_team)) THEN
    RAISE EXCEPTION 'Employee attribution unavailable' USING ERRCODE='42501';
  END IF;
  attributed_team:=coalesce(attributed_team,customer.team_id);
  IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Enter between 1 and 200 order items';
  END IF;
  IF _id IS NOT NULL THEN
    SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_id AND organization_id=org FOR UPDATE;
    IF NOT FOUND OR NOT private.crm_sales_read(_id) OR sale.status NOT IN ('draft','returned')
       OR EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_id) THEN
      RAISE EXCEPTION 'Order cannot be edited' USING ERRCODE='42501';
    END IF;
    IF sale.updated_at IS DISTINCT FROM (_data->>'expected_updated_at')::timestamptz THEN
      RAISE EXCEPTION 'Order changed. Reload before saving.' USING ERRCODE='40001';
    END IF;
    result:=sale.id;
    UPDATE public.crm_sales_orders SET lead_id=customer.id,project_id=project,employee_id=employee,
      team_id=attributed_team,ordered_on=(_data->>'ordered_on')::date,reference=nullif(btrim(_data->>'reference'),''),
      remarks=nullif(btrim(_data->>'remarks'),''),updated_at=clock_timestamp() WHERE id=result;
    DELETE FROM public.crm_sales_items WHERE order_id=result;
  ELSE
    INSERT INTO public.crm_sales_orders(organization_id,lead_id,project_id,created_by,employee_id,team_id,ordered_on,reference,remarks,import_key,request_id)
    VALUES(org,customer.id,project,actor,employee,attributed_team,(_data->>'ordered_on')::date,
      nullif(btrim(_data->>'reference'),''),nullif(btrim(_data->>'remarks'),''),import_key,request)
    ON CONFLICT DO NOTHING RETURNING id INTO result;
    IF result IS NULL THEN
      SELECT id INTO result FROM public.crm_sales_orders WHERE organization_id=org AND created_by=actor AND request_id=request;
      IF result IS NOT NULL THEN RETURN result; END IF;
      RAISE EXCEPTION 'This import order reference already exists' USING ERRCODE='23505';
    END IF;
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    SELECT * INTO product FROM public.crm_products WHERE id=(item->>'product_id')::uuid AND organization_id=org AND active;
    IF NOT FOUND OR NOT coalesce(item->>'unit'=ANY(product.units),false) THEN RAISE EXCEPTION 'Product or unit unavailable'; END IF;
    SELECT * INTO category FROM public.crm_product_categories WHERE id=product.category_id;
    item_spec:=coalesce(item->'specifications','{}'::jsonb);
    IF EXISTS(SELECT 1 FROM jsonb_object_keys(item_spec) k WHERE NOT(k=ANY(category.specification_keys))) THEN
      RAISE EXCEPTION 'A line specification is not defined for this product category';
    END IF;
    INSERT INTO public.crm_sales_items(order_id,product_id,product_code,product_name,category_name,specifications,unit,quantity,unit_price,discount)
    VALUES(result,product.id,product.code,product.name,category.name,product.specifications||item_spec,
      item->>'unit',(item->>'quantity')::numeric,(item->>'unit_price')::numeric,coalesce((item->>'discount')::numeric,0));
  END LOOP;
  UPDATE public.crm_sales_orders SET total=(SELECT sum(line_total) FROM public.crm_sales_items WHERE order_id=result) WHERE id=result;
  PERFORM private.write_audit(org,'sales.order_saved','sales_order',result,NULL,jsonb_build_object('lead_id',customer.id));
  RETURN result;
END $$;

CREATE FUNCTION public.crm_transition_sale(_id uuid,_action text,_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); row public.crm_sales_orders; next_state text; approver boolean;
BEGIN
  SELECT * INTO row FROM public.crm_sales_orders WHERE id=_id AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR NOT private.crm_sales_read(_id) THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='42501'; END IF;
  approver:=private.crm_sales_approver(row.employee_id,row.team_id);
  next_state:=CASE
    WHEN _action='submit' AND row.status IN ('draft','returned') AND (row.created_by=auth.uid() OR approver) THEN 'submitted'
    WHEN _action='confirm' AND row.status IN ('draft','submitted','returned') AND approver THEN 'confirmed'
    WHEN _action='return' AND row.status IN ('submitted','confirmed') AND approver THEN 'returned'
    WHEN _action='cancel' AND row.status<>'cancelled' AND approver THEN 'cancelled'
  END;
  IF next_state IS NULL THEN RAISE EXCEPTION 'Order transition is unavailable' USING ERRCODE='42501'; END IF;
  IF _action IN ('return','cancel') AND nullif(btrim(_reason),'') IS NULL THEN RAISE EXCEPTION 'Provide a decision reason'; END IF;
  IF row.status='confirmed' AND EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_id AND status<>'cancelled') THEN
    RAISE EXCEPTION 'Resolve active deliveries before changing this confirmed order';
  END IF;
  IF _action='return' AND EXISTS(SELECT 1 FROM public.crm_deliveries WHERE order_id=_id) THEN
    RAISE EXCEPTION 'Orders with delivery history cannot be rewritten';
  END IF;
  UPDATE public.crm_sales_orders SET status=next_state,decision_reason=nullif(btrim(_reason),''),updated_at=clock_timestamp() WHERE id=_id;
  PERFORM private.write_audit(org,'sales.order_'||next_state,'sales_order',_id,jsonb_build_object('status',row.status),
    jsonb_build_object('status',next_state,'reason',_reason));
END $$;

CREATE FUNCTION public.crm_save_delivery(_order uuid,_id uuid,_data jsonb,_items jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); sale public.crm_sales_orders; result uuid; item jsonb;
  request uuid:=nullif(_data->>'request_id','')::uuid;
BEGIN
  SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_order AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR NOT private.crm_sales_read(_order) OR sale.status<>'confirmed' THEN
    RAISE EXCEPTION 'Confirmed order unavailable' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(_items) IS DISTINCT FROM 'array' OR jsonb_array_length(_items) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Enter between 1 and 200 delivery items';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.crm_deliveries(order_id,delivered_on,employee_id,reference,remarks,import_key,request_id)
    VALUES(_order,(_data->>'delivered_on')::date,auth.uid(),nullif(btrim(_data->>'reference'),''),nullif(btrim(_data->>'remarks'),''),
      nullif(btrim(_data->>'import_key'),''),request)
    ON CONFLICT DO NOTHING RETURNING id INTO result;
    IF result IS NULL THEN
      SELECT id INTO result FROM public.crm_deliveries WHERE order_id=_order AND employee_id=auth.uid() AND request_id=request;
      IF result IS NOT NULL THEN RETURN result; END IF;
      RAISE EXCEPTION 'This delivery reference already exists' USING ERRCODE='23505';
    END IF;
  ELSE
    UPDATE public.crm_deliveries SET delivered_on=(_data->>'delivered_on')::date,reference=nullif(btrim(_data->>'reference'),''),
      remarks=nullif(btrim(_data->>'remarks'),''),updated_at=clock_timestamp()
    WHERE id=_id AND order_id=_order AND status IN ('draft','returned')
      AND updated_at=(_data->>'expected_updated_at')::timestamptz
      AND (employee_id=auth.uid() OR private.crm_sales_approver(sale.employee_id,sale.team_id)) RETURNING id INTO result;
    IF result IS NULL THEN RAISE EXCEPTION 'Delivery changed or is no longer editable' USING ERRCODE='40001'; END IF;
    DELETE FROM public.crm_delivery_items WHERE delivery_id=result;
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(_items) LOOP
    IF NOT EXISTS(SELECT 1 FROM public.crm_sales_items WHERE id=(item->>'order_item_id')::uuid AND order_id=_order) THEN
      RAISE EXCEPTION 'Invalid delivery item';
    END IF;
    INSERT INTO public.crm_delivery_items VALUES(result,(item->>'order_item_id')::uuid,(item->>'quantity')::numeric);
  END LOOP;
  PERFORM private.write_audit(org,'sales.delivery_saved','delivery',result,NULL,jsonb_build_object('order_id',_order));
  RETURN result;
END $$;

CREATE FUNCTION public.crm_transition_delivery(_order uuid,_id uuid,_action text,_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); sale public.crm_sales_orders; delivery public.crm_deliveries; next_state text; approver boolean;
BEGIN
  -- All approval paths lock the order first, serializing quantity checks and cancellation.
  SELECT * INTO sale FROM public.crm_sales_orders WHERE id=_order AND organization_id=org FOR UPDATE;
  IF NOT FOUND OR NOT private.crm_sales_read(_order) OR sale.status<>'confirmed' THEN
    RAISE EXCEPTION 'Confirmed order unavailable' USING ERRCODE='42501';
  END IF;
  SELECT * INTO delivery FROM public.crm_deliveries WHERE id=_id AND order_id=_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Delivery unavailable'; END IF;
  approver:=private.crm_sales_approver(sale.employee_id,sale.team_id);
  next_state:=CASE
    WHEN _action='submit' AND delivery.status IN ('draft','returned') AND (delivery.employee_id=auth.uid() OR approver) THEN 'submitted'
    WHEN _action='confirm' AND delivery.status='submitted' AND approver THEN 'confirmed'
    WHEN _action='return' AND delivery.status='submitted' AND approver THEN 'returned'
    WHEN _action='cancel' AND delivery.status<>'cancelled' AND approver THEN 'cancelled'
  END;
  IF next_state IS NULL THEN RAISE EXCEPTION 'Delivery transition is unavailable' USING ERRCODE='42501'; END IF;
  IF _action IN ('return','cancel') AND nullif(btrim(_reason),'') IS NULL THEN RAISE EXCEPTION 'Provide a decision reason'; END IF;
  IF next_state='confirmed' AND EXISTS (
    SELECT 1 FROM public.crm_delivery_items i JOIN public.crm_sales_items o ON o.id=i.order_item_id
    WHERE i.delivery_id=_id AND i.quantity+coalesce((
      SELECT sum(other.quantity) FROM public.crm_delivery_items other JOIN public.crm_deliveries d ON d.id=other.delivery_id
      WHERE other.order_item_id=i.order_item_id AND d.status='confirmed'
    ),0)>o.quantity
  ) THEN RAISE EXCEPTION 'Delivered quantity exceeds the remaining order quantity'; END IF;
  UPDATE public.crm_deliveries SET status=next_state,decision_reason=nullif(btrim(_reason),''),updated_at=clock_timestamp() WHERE id=_id;
  PERFORM private.write_audit(org,'sales.delivery_'||next_state,'delivery',_id,jsonb_build_object('status',delivery.status),
    jsonb_build_object('status',next_state,'reason',_reason));
END $$;

CREATE VIEW public.crm_order_fulfillment WITH (security_invoker=true) AS
SELECT o.id AS order_id, CASE WHEN o.status<>'confirmed' THEN 'pending'
  WHEN NOT EXISTS(SELECT 1 FROM public.crm_sales_items i WHERE i.order_id=o.id AND i.quantity>
    coalesce((SELECT sum(di.quantity) FROM public.crm_delivery_items di JOIN public.crm_deliveries d ON d.id=di.delivery_id
      WHERE di.order_item_id=i.id AND d.status='confirmed'),0)) THEN 'delivered'
  WHEN EXISTS(SELECT 1 FROM public.crm_deliveries d WHERE d.order_id=o.id AND d.status='confirmed') THEN 'partial'
  ELSE 'pending' END AS delivery_status
FROM public.crm_sales_orders o;
GRANT SELECT ON public.crm_order_fulfillment TO authenticated;

CREATE FUNCTION public.crm_company_sales()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); month_start date:=
  date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')::date;
BEGIN
  IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Company financial access required' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object(
    'total',(SELECT coalesce(sum(total),0)::text FROM public.crm_sales_orders WHERE organization_id=org AND status='confirmed'),
    'months',(SELECT jsonb_agg(jsonb_build_object('month',m.start_on,'total',coalesce((
      SELECT sum(total) FROM public.crm_sales_orders WHERE organization_id=org AND status='confirmed'
        AND ordered_on>=m.start_on AND ordered_on<m.start_on+interval '1 month'),0)::text) ORDER BY m.start_on DESC)
      FROM (SELECT (month_start-make_interval(months=>n))::date AS start_on FROM generate_series(0,2) n) m)
  );
END $$;

CREATE FUNCTION public.crm_sales_report(_filter jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH orders AS MATERIALIZED (
 SELECT o.* FROM public.crm_sales_orders o
 WHERE o.status='confirmed'
   AND (nullif(_filter->>'from','') IS NULL OR o.ordered_on>=(_filter->>'from')::date)
   AND (nullif(_filter->>'to','') IS NULL OR o.ordered_on<=(_filter->>'to')::date)
   AND (nullif(_filter->>'lead','') IS NULL OR o.lead_id=nullif(_filter->>'lead','')::uuid)
   AND (nullif(_filter->>'employee','') IS NULL OR o.employee_id=nullif(_filter->>'employee','')::uuid)
   AND (nullif(_filter->>'team','') IS NULL OR o.team_id=nullif(_filter->>'team','')::uuid)
   AND (nullif(_filter->>'project','') IS NULL OR o.project_id=nullif(_filter->>'project','')::uuid)
   AND (nullif(_filter->>'delivery_status','') IS NULL OR EXISTS(
     SELECT 1 FROM public.crm_order_fulfillment f WHERE f.order_id=o.id AND f.delivery_status=_filter->>'delivery_status'))
), items AS MATERIALIZED (
 SELECT i.*, o.ordered_on, o.lead_id, o.employee_id,
   coalesce((SELECT sum(di.quantity) FROM public.crm_delivery_items di JOIN public.crm_deliveries d ON d.id=di.delivery_id
    WHERE di.order_item_id=i.id AND d.status='confirmed'),0) AS supplied
 FROM public.crm_sales_items i JOIN orders o ON o.id=i.order_id
 WHERE (nullif(_filter->>'product','') IS NULL OR i.product_id=nullif(_filter->>'product','')::uuid)
   AND (nullif(_filter->>'category','') IS NULL OR i.category_name=_filter->>'category')
), groups AS (
 SELECT product_id,product_code,product_name,unit,sum(quantity)::text ordered,sum(supplied)::text supplied,
   sum(quantity-supplied)::text remaining,sum(line_total)::text sales
 FROM items GROUP BY product_id,product_code,product_name,unit
), monthly AS (
 SELECT date_trunc('month',ordered_on::timestamp)::date AS month,sum(line_total)::text AS total
 FROM items GROUP BY 1
), customers AS (
 SELECT lead_id,sum(line_total)::text AS total FROM items GROUP BY lead_id
), employees AS (
 SELECT employee_id,sum(line_total)::text AS total FROM items GROUP BY employee_id
)
SELECT jsonb_build_object(
 'total',coalesce((SELECT sum(line_total) FROM items),0)::text,
 'orders',(SELECT count(DISTINCT order_id) FROM items),
 'month_total',coalesce((SELECT sum(line_total) FROM items WHERE
   date_trunc('month',ordered_on::timestamp)=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')),0)::text,
 'products',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.product_name,g.unit) FROM groups g),'[]'::jsonb),
 'months',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.month DESC) FROM monthly m),'[]'::jsonb),
 'customers',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM customers c),'[]'::jsonb),
 'employees',coalesce((SELECT jsonb_agg(to_jsonb(e)) FROM employees e),'[]'::jsonb)
)
$$;

-- Each selected historical import is atomic. Approval still uses the ordinary transitions.
CREATE FUNCTION public.crm_import_sales(_rows jsonb,_confirm boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE entry jsonb; result uuid; imported integer:=0;
BEGIN
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 orders';
  END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    IF nullif(btrim(entry->'data'->>'import_key'),'') IS NULL THEN RAISE EXCEPTION 'Historical import key required'; END IF;
    result:=public.crm_save_sale(NULL,entry->'data',entry->'items');
    PERFORM public.crm_transition_sale(result,CASE WHEN _confirm THEN 'confirm' ELSE 'submit' END);
    imported:=imported+1;
  END LOOP;
  RETURN imported;
END $$;
CREATE FUNCTION public.crm_import_deliveries(_rows jsonb,_confirm boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE entry jsonb; result uuid; target uuid; imported integer:=0;
BEGIN
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 deliveries';
  END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    IF nullif(btrim(entry->'data'->>'import_key'),'') IS NULL THEN RAISE EXCEPTION 'Historical import key required'; END IF;
    target:=(entry->>'order')::uuid;
    result:=public.crm_save_delivery(target,NULL,entry->'data',entry->'items');
    PERFORM public.crm_transition_delivery(target,result,'submit');
    IF _confirm THEN PERFORM public.crm_transition_delivery(target,result,'confirm'); END IF;
    imported:=imported+1;
  END LOOP;
  RETURN imported;
END $$;
CREATE FUNCTION public.crm_import_products(_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE entry jsonb; imported integer:=0;
BEGIN
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 products';
  END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    PERFORM public.crm_save_product(NULL,entry);
    imported:=imported+1;
  END LOOP;
  RETURN imported;
END $$;

CREATE FUNCTION public.crm_sales_history(_order uuid)
RETURNS TABLE(action text,actor_id uuid,created_at timestamptz,details jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
  IF NOT private.crm_sales_read(_order) THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT a.action,a.actor_id,a.created_at,a.new_values FROM public.audit_logs a
    WHERE a.organization_id=org AND
      ((a.entity_type='sales_order' AND a.entity_id=_order) OR
       (a.entity_type='delivery' AND EXISTS(SELECT 1 FROM public.crm_deliveries d WHERE d.order_id=_order AND d.id=a.entity_id)))
    ORDER BY a.created_at DESC LIMIT 100;
END $$;

CREATE FUNCTION public.crm_employee_location_today(_employee uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH latest AS (
 SELECT * FROM public.crm_latest_locations WHERE user_id=_employee
), points AS (
 SELECT recorded_at,latitude,longitude,accuracy_m,
   lag(recorded_at) OVER w AS before_recorded,lag(latitude) OVER w AS before_lat,
   lag(longitude) OVER w AS before_lng,lag(accuracy_m) OVER w AS before_accuracy
 FROM public.employee_locations WHERE user_id=_employee
   AND recorded_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka'
 WINDOW w AS (ORDER BY recorded_at,id)
), steps AS (
 SELECT *,private.crm_distance_m(before_lat,before_lng,latitude,longitude) AS meters
 FROM points
)
SELECT jsonb_build_object(
 'motion',(SELECT CASE WHEN recorded_at<now()-interval '10 minutes' THEN 'stale'
    WHEN stop_started_at IS NULL THEN 'possibly_moving'
    WHEN recorded_at-stop_started_at>=interval '2 minutes' THEN 'stationary' ELSE 'unknown' END FROM latest),
 'stop_started_at',(SELECT stop_started_at FROM latest),
 'diagnostic',(SELECT status FROM public.crm_tracking_diagnostics WHERE user_id=_employee),
 'meters',(SELECT coalesce(sum(meters),0) FROM steps
   WHERE recorded_at-before_recorded<=interval '20 minutes'
   AND meters>greatest(35,(coalesce(accuracy_m,0)+coalesce(before_accuracy,0))/2)
   AND meters<=extract(epoch FROM recorded_at-before_recorded)*70+200),
 'confirmed_visits',(SELECT count(*) FROM public.crm_customer_visits
    WHERE employee_id=_employee AND status='confirmed'
    AND arrived_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka')
)
$$;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('crm-sales-documents','crm-sales-documents',false,20971520,
 ARRAY['application/pdf','image/jpeg','image/png','image/webp','text/plain','text/csv',
   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
   'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT(id) DO NOTHING;
CREATE FUNCTION private.crm_sales_document_access(_path text,_write boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.current_org(); sale public.crm_sales_orders;
  order_id text:=split_part(_path,'/',2); target text:=split_part(_path,'/',3);
  delivery public.crm_deliveries;
BEGIN
  IF org IS NULL OR split_part(_path,'/',1)<>org::text
    OR order_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  SELECT * INTO sale FROM public.crm_sales_orders WHERE id=order_id::uuid AND organization_id=org;
  IF NOT FOUND OR NOT private.crm_sales_read(sale.id) THEN RETURN false; END IF;
  IF target='order' THEN
    RETURN NOT _write OR (sale.status<>'cancelled'
      AND (private.crm_sales_approver(sale.employee_id,sale.team_id)
        OR (sale.created_by=auth.uid() AND sale.status IN ('draft','returned'))));
  END IF;
  IF target !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
  SELECT * INTO delivery FROM public.crm_deliveries WHERE id=target::uuid AND order_id=sale.id;
  RETURN FOUND AND (NOT _write OR (sale.status='confirmed' AND delivery.status<>'cancelled'
    AND (private.crm_sales_approver(sale.employee_id,sale.team_id)
      OR (delivery.employee_id=auth.uid() AND delivery.status IN ('draft','returned')))));
END $$;
CREATE POLICY crm_sales_documents_read ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='crm-sales-documents' AND private.crm_sales_document_access(name,false));
CREATE POLICY crm_sales_documents_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='crm-sales-documents' AND private.crm_sales_document_access(name,true)
  AND split_part(name,'/',4)<>'' AND split_part(name,'/',5)='');

DO $grants$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN SELECT oid::regprocedure FROM pg_proc
    WHERE pronamespace='public'::regnamespace AND proname IN (
      'crm_save_customer_location','crm_set_tracking_settings','crm_record_location','crm_report_location_status','crm_save_visit',
      'crm_save_product_category','crm_save_product','crm_save_sale','crm_transition_sale','crm_save_delivery',
      'crm_transition_delivery','crm_sales_history','crm_employee_location_today','crm_company_sales','crm_sales_report','crm_import_sales','crm_import_deliveries','crm_import_products'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated',fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',fn);
  END LOOP;
END $grants$;
REVOKE ALL ON FUNCTION private.crm_tracking_settings(uuid),private.crm_sync_primary_location(),
  private.crm_location_ring() FROM PUBLIC, anon, authenticated;
