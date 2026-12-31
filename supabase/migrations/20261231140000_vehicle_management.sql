-- All fleet writes serialize on the organization row. No browser direct table grants.
-- Existing CRM records and permission helpers remain unchanged.
CREATE TABLE public.crm_vehicle_settings (
 organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
 buffer_minutes integer NOT NULL DEFAULT 15 CHECK(buffer_minutes BETWEEN 0 AND 720),
 grace_minutes integer NOT NULL DEFAULT 30 CHECK(grace_minutes BETWEEN 1 AND 720)
);
CREATE TABLE public.crm_vehicle_drivers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160), phone text NOT NULL DEFAULT '',
 licence text, licence_expiry date, remarks text, photo_path text,
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','unavailable','archived')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.crm_vehicles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 registration text NOT NULL CHECK(length(btrim(registration)) BETWEEN 1 AND 80),
 manufacturer text NOT NULL DEFAULT '', model text NOT NULL DEFAULT '', vehicle_type text NOT NULL DEFAULT 'Other',
 year integer CHECK(year BETWEEN 1900 AND 2100), colour text, capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 100),
 photo_path text, remarks text, buffer_minutes integer CHECK(buffer_minutes BETWEEN 0 AND 720),
 grace_minutes integer CHECK(grace_minutes BETWEEN 1 AND 720),
 status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','unavailable','archived')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX crm_vehicle_registration_unique ON public.crm_vehicles(organization_id,lower(btrim(registration)));
CREATE TABLE public.crm_vehicle_driver_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 vehicle_id uuid NOT NULL REFERENCES public.crm_vehicles(id), driver_id uuid NOT NULL REFERENCES public.crm_vehicle_drivers(id),
 assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(), ended_at timestamptz
);
CREATE UNIQUE INDEX crm_vehicle_current_assignment ON public.crm_vehicle_driver_assignments(vehicle_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX crm_driver_current_assignment ON public.crm_vehicle_driver_assignments(driver_id) WHERE ended_at IS NULL;
CREATE TABLE public.crm_vehicle_bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 vehicle_id uuid NOT NULL REFERENCES public.crm_vehicles(id), driver_id uuid NOT NULL REFERENCES public.crm_vehicle_drivers(id),
 vehicle_name text NOT NULL, driver_name text NOT NULL, holder_id uuid NOT NULL, holder_name text NOT NULL,
 created_by uuid NOT NULL, request_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 booking_type text NOT NULL CHECK(booking_type IN ('hourly','full_day','multi_day')),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, original_end timestamptz NOT NULL,
 buffer_minutes integer NOT NULL CHECK(buffer_minutes BETWEEN 0 AND 720), grace_minutes integer NOT NULL CHECK(grace_minutes BETWEEN 1 AND 720),
 purpose text NOT NULL CHECK(length(btrim(purpose)) BETWEEN 1 AND 200), passengers integer NOT NULL CHECK(passengers BETWEEN 1 AND 100),
 remarks text, status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','in_use','completed','cancelled','no_show')),
 actual_start timestamptz, actual_end timestamptz, started_by uuid, completed_by uuid, cancellation_reason text, completion_remarks text,
 CHECK(isfinite(starts_at) AND isfinite(ends_at) AND starts_at<ends_at), UNIQUE(organization_id,created_by,request_id)
);
CREATE UNIQUE INDEX crm_vehicle_one_active_trip ON public.crm_vehicle_bookings(vehicle_id) WHERE status='in_use';
CREATE UNIQUE INDEX crm_driver_one_active_trip ON public.crm_vehicle_bookings(driver_id) WHERE status='in_use';
CREATE INDEX crm_vehicle_reservations_idx ON public.crm_vehicle_bookings(organization_id,vehicle_id,starts_at,ends_at);
CREATE INDEX crm_driver_reservations_idx ON public.crm_vehicle_bookings(organization_id,driver_id,starts_at,ends_at);
CREATE INDEX crm_vehicle_holder_idx ON public.crm_vehicle_bookings(organization_id,holder_id,starts_at DESC);
CREATE TABLE public.crm_vehicle_destinations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 booking_id uuid NOT NULL REFERENCES public.crm_vehicle_bookings(id), position integer NOT NULL,
 lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL, location_id uuid REFERENCES public.crm_customer_locations(id) ON DELETE SET NULL,
 customer_linked boolean NOT NULL DEFAULT false, destination text NOT NULL CHECK(length(btrim(destination)) BETWEEN 1 AND 500),
 UNIQUE(booking_id,position)
);
CREATE TABLE public.crm_vehicle_task_links (
 organization_id uuid NOT NULL REFERENCES public.organizations(id),
 booking_id uuid NOT NULL REFERENCES public.crm_vehicle_bookings(id), task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
 PRIMARY KEY(booking_id,task_id), UNIQUE(task_id)
);
CREATE TABLE public.crm_vehicle_blocks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 vehicle_id uuid REFERENCES public.crm_vehicles(id), driver_id uuid REFERENCES public.crm_vehicle_drivers(id),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, kind text NOT NULL, reason text NOT NULL, remarks text,
 cancelled_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((vehicle_id IS NULL)<>(driver_id IS NULL)), CHECK(isfinite(starts_at) AND isfinite(ends_at) AND starts_at<ends_at)
);
CREATE INDEX crm_vehicle_blocks_idx ON public.crm_vehicle_blocks(organization_id,starts_at,ends_at);
CREATE TABLE public.crm_vehicle_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL REFERENCES public.organizations(id),
 booking_id uuid REFERENCES public.crm_vehicle_bookings(id), actor_id uuid, holder_id uuid,
 action text NOT NULL, request_id uuid, details jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,actor_id,request_id)
);
CREATE TABLE public.crm_vehicle_notification_keys (
 organization_id uuid NOT NULL REFERENCES public.organizations(id), booking_id uuid NOT NULL REFERENCES public.crm_vehicle_bookings(id),
 user_id uuid NOT NULL, event text NOT NULL, PRIMARY KEY(booking_id,user_id,event)
);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crm_vehicle_settings','crm_vehicle_drivers','crm_vehicles','crm_vehicle_driver_assignments','crm_vehicle_bookings','crm_vehicle_destinations','crm_vehicle_task_links','crm_vehicle_blocks','crm_vehicle_events','crm_vehicle_notification_keys'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
 END LOOP;
END $$;

CREATE FUNCTION private.fleet_lock(_org uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM id FROM public.organizations WHERE id=_org FOR UPDATE;
 INSERT INTO public.crm_vehicle_settings(organization_id) VALUES(_org) ON CONFLICT DO NOTHING;
 UPDATE public.crm_vehicle_settings SET buffer_minutes=buffer_minutes WHERE organization_id=_org;
END $$;
CREATE FUNCTION private.fleet_admin(_org uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF _org IS DISTINCT FROM private.require_active() OR NOT private.is_org_admin() THEN RAISE EXCEPTION 'Vehicle management requires Developer or Admin' USING ERRCODE='42501'; END IF;
 PERFORM private.fleet_lock(_org);
END $$;
CREATE FUNCTION private.fleet_status(b public.crm_vehicle_bookings) RETURNS text LANGUAGE sql VOLATILE SET search_path='' AS $$
 SELECT CASE WHEN b.status='reserved' AND clock_timestamp()>=least(b.ends_at,b.starts_at+make_interval(mins=>b.grace_minutes)) THEN 'no_show'
 WHEN b.status='in_use' AND clock_timestamp()>=b.ends_at THEN 'overdue' ELSE b.status END
$$;
CREATE FUNCTION private.fleet_notice(b public.crm_vehicle_bookings,_event text,_title text,_recipient uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=_recipient AND organization_id=b.organization_id AND status='active') THEN RETURN; END IF;
 INSERT INTO public.crm_vehicle_notification_keys VALUES(b.organization_id,b.id,_recipient,_event) ON CONFLICT DO NOTHING;
 IF FOUND THEN
  INSERT INTO public.notifications(organization_id,user_id,type,title,body,link,entity_type,entity_id)
  VALUES(b.organization_id,_recipient,'vehicle',_title,b.vehicle_name,'/vehicles','vehicle_booking',b.id);
 END IF;
END $$;
CREATE FUNCTION private.fleet_event(b public.crm_vehicle_bookings,_action text,_request uuid,_details jsonb DEFAULT '{}') RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.crm_vehicle_events(organization_id,booking_id,actor_id,holder_id,action,request_id,details)
 VALUES(b.organization_id,b.id,auth.uid(),b.holder_id,_action,_request,_details);
 -- Existing org audit receives operational metadata only; restricted destinations stay separate.
 PERFORM private.write_audit(b.organization_id,'vehicle.'||_action,'vehicle_booking',b.id,NULL,jsonb_build_object('holder_id',b.holder_id,'vehicle_id',b.vehicle_id,'status',b.status,'start',b.starts_at,'end',b.ends_at));
END $$;
CREATE FUNCTION private.fleet_sweep(_org uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE b public.crm_vehicle_bookings; affected public.crm_vehicle_bookings; r record;
BEGIN
 PERFORM private.fleet_lock(_org);
 FOR b IN UPDATE public.crm_vehicle_bookings SET status='no_show'
 WHERE organization_id=_org AND status='reserved' AND clock_timestamp()>=least(ends_at,starts_at+make_interval(mins=>grace_minutes)) RETURNING * LOOP
  PERFORM private.fleet_event(b,'no_show',NULL);
  PERFORM private.fleet_notice(b,'no_show','Vehicle reservation released (missed booking)',b.holder_id);
 END LOOP;
 FOR b IN SELECT * FROM public.crm_vehicle_bookings WHERE organization_id=_org AND status IN ('reserved','in_use') LOOP
  IF b.status='reserved' AND b.starts_at<=clock_timestamp()+interval '30 minutes' THEN
   PERFORM private.fleet_notice(b,'departure','Upcoming vehicle departure',b.holder_id);
  ELSIF b.status='in_use' AND b.ends_at<=clock_timestamp() THEN
   PERFORM private.fleet_notice(b,'overdue','Vehicle return overdue',b.holder_id);
   FOR r IN SELECT p.id FROM public.profiles p JOIN public.user_roles u ON u.user_id=p.id AND u.organization_id=p.organization_id WHERE p.organization_id=_org AND p.status='active' AND u.role::text IN ('developer','admin') LOOP
    PERFORM private.fleet_notice(b,'overdue','Vehicle return overdue',r.id);
   END LOOP;
   FOR affected IN SELECT x.* FROM public.crm_vehicle_bookings x WHERE x.organization_id=_org AND x.id<>b.id AND x.status='reserved' AND (x.vehicle_id=b.vehicle_id OR x.driver_id=b.driver_id) AND x.starts_at<=clock_timestamp()+interval '30 minutes' LOOP
    PERFORM private.fleet_notice(affected,'affected','Earlier trip may delay your reservation',affected.holder_id);
   END LOOP;
  ELSIF b.status='in_use' AND b.ends_at<=clock_timestamp()+interval '30 minutes' THEN
   PERFORM private.fleet_notice(b,'return','Upcoming vehicle return',b.holder_id);
  END IF;
 END LOOP;
END $$;

-- Occupancy is half-open; completed trips release at actual return + snapshotted buffer.
-- An overdue trip has no known return and remains occupied. No-show/cancelled never block.
CREATE FUNCTION private.fleet_conflict(_org uuid,_vehicle uuid,_driver uuid,_start timestamptz,_end timestamptz,_buffer integer,_ignore uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(
 (SELECT jsonb_build_object('kind','reservation','start',b.starts_at,'end',CASE WHEN private.fleet_status(b)='overdue' THEN NULL ELSE coalesce(b.actual_end,b.ends_at)+make_interval(mins=>b.buffer_minutes) END)
 FROM public.crm_vehicle_bookings b WHERE b.organization_id=_org AND b.id IS DISTINCT FROM _ignore
 AND (b.vehicle_id=_vehicle OR b.driver_id=_driver) AND private.fleet_status(b) IN ('reserved','in_use','overdue','completed')
 AND tstzrange(coalesce(b.actual_start,b.starts_at),CASE WHEN private.fleet_status(b)='overdue' THEN NULL ELSE coalesce(b.actual_end,b.ends_at)+make_interval(mins=>b.buffer_minutes) END,'[)')
 && tstzrange(_start,_end+make_interval(mins=>_buffer),'[)') ORDER BY b.starts_at LIMIT 1),
 (SELECT jsonb_build_object('kind','unavailability','start',x.starts_at,'end',x.ends_at)
 FROM public.crm_vehicle_blocks x WHERE x.organization_id=_org AND x.cancelled_at IS NULL AND (x.vehicle_id=_vehicle OR x.driver_id=_driver)
 AND tstzrange(x.starts_at,x.ends_at,'[)') && tstzrange(_start,_end+make_interval(mins=>_buffer),'[)') ORDER BY x.starts_at LIMIT 1))
$$;
CREATE FUNCTION public.crm_vehicle_book(_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); v public.crm_vehicles; d public.crm_vehicle_drivers; b public.crm_vehicle_bookings; p public.profiles;
 start_at timestamptz:=(_data->>'starts_at')::timestamptz; end_at timestamptz:=(_data->>'ends_at')::timestamptz;
 kind text:=_data->>'booking_type'; req uuid:=(_data->>'request_id')::uuid; buf integer; grace integer; conflict jsonb; stop jsonb; n integer:=0;
 lid uuid; loc uuid; dest text; holder uuid:=coalesce(nullif(_data->>'holder_id','')::uuid,auth.uid());
BEGIN
 PERFORM private.fleet_lock(org);
 IF req IS NULL OR NOT coalesce(private.crm_task_assignee_access(holder),false) THEN RAISE EXCEPTION 'Booking holder not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM public.profiles WHERE id=holder AND organization_id=org AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Booking holder unavailable'; END IF;
 SELECT * INTO b FROM public.crm_vehicle_bookings WHERE organization_id=org AND created_by=auth.uid() AND request_id=req;
 IF FOUND THEN
  IF b.holder_id<>holder OR b.vehicle_id<>nullif(_data->>'vehicle_id','')::uuid OR b.starts_at<>start_at OR b.original_end<>end_at THEN RAISE EXCEPTION 'Request already used for a different reservation'; END IF;
  RETURN b.id;
 END IF;
 PERFORM private.fleet_sweep(org);
 IF start_at IS NULL OR end_at IS NULL OR NOT isfinite(start_at) OR NOT isfinite(end_at) OR start_at>=end_at OR end_at<=clock_timestamp()
 OR start_at<clock_timestamp()-interval '1 minute' AND kind<>'full_day' OR kind NOT IN ('hourly','full_day','multi_day')
 OR (kind='hourly' AND (start_at AT TIME ZONE 'Asia/Dhaka')::date<>(end_at AT TIME ZONE 'Asia/Dhaka')::date)
 OR (kind='full_day' AND ((start_at AT TIME ZONE 'Asia/Dhaka')::time<>time '00:00' OR end_at<>start_at+interval '24 hours' OR (start_at AT TIME ZONE 'Asia/Dhaka')::date<(clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date))
 OR (kind='multi_day' AND (start_at AT TIME ZONE 'Asia/Dhaka')::date>=(end_at AT TIME ZONE 'Asia/Dhaka')::date) THEN RAISE EXCEPTION 'Enter a valid reservation period'; END IF;
 SELECT * INTO v FROM public.crm_vehicles WHERE id=(_data->>'vehicle_id')::uuid AND organization_id=org AND status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle unavailable'; END IF;
 SELECT dr.* INTO d FROM public.crm_vehicle_driver_assignments a JOIN public.crm_vehicle_drivers dr ON dr.id=a.driver_id
 WHERE a.organization_id=org AND a.vehicle_id=v.id AND a.ended_at IS NULL AND dr.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Assigned driver unavailable'; END IF;
 buf:=coalesce(v.buffer_minutes,(SELECT buffer_minutes FROM public.crm_vehicle_settings WHERE organization_id=org),15);
 grace:=coalesce(v.grace_minutes,(SELECT grace_minutes FROM public.crm_vehicle_settings WHERE organization_id=org),30);
 IF clock_timestamp()>=least(end_at,start_at+make_interval(mins=>grace)) THEN RAISE EXCEPTION 'Reservation start has passed its grace period'; END IF;
 IF coalesce((_data->>'passengers')::int,0) NOT BETWEEN 1 AND v.capacity THEN RAISE EXCEPTION 'Passenger count exceeds vehicle capacity'; END IF;
 conflict:=private.fleet_conflict(org,v.id,d.id,start_at,end_at,buf);
 IF conflict IS NOT NULL THEN RAISE EXCEPTION 'Vehicle or driver unavailable for requested time (% – % Dhaka time). Choose another vehicle or later period.', to_char((conflict->>'start')::timestamptz AT TIME ZONE 'Asia/Dhaka','DD Mon HH12:MI AM'),coalesce(to_char((conflict->>'end')::timestamptz AT TIME ZONE 'Asia/Dhaka','DD Mon HH12:MI AM'),'return not known') USING DETAIL=conflict::text; END IF;
 INSERT INTO public.crm_vehicle_bookings(organization_id,vehicle_id,driver_id,vehicle_name,driver_name,holder_id,holder_name,created_by,request_id,booking_type,starts_at,ends_at,original_end,buffer_minutes,grace_minutes,purpose,passengers,remarks)
 VALUES(org,v.id,d.id,v.name,d.name,holder,p.full_name,auth.uid(),req,kind,start_at,end_at,end_at,buf,grace,btrim(_data->>'purpose'),(_data->>'passengers')::int,left(_data->>'remarks',2000)) RETURNING * INTO b;
 FOR stop IN SELECT value FROM jsonb_array_elements(coalesce(_data->'destinations','[]')) LOOP
  n:=n+1; IF n>30 THEN RAISE EXCEPTION 'Maximum 30 destinations'; END IF;
  lid:=nullif(stop->>'lead_id','')::uuid; loc:=nullif(stop->>'location_id','')::uuid; dest:=btrim(stop->>'destination');
  IF lid IS NOT NULL AND (NOT private.can_view_lead(lid) OR NOT EXISTS(SELECT 1 FROM public.leads WHERE id=lid AND organization_id=org AND deleted_at IS NULL)) THEN RAISE EXCEPTION 'Customer not accessible' USING ERRCODE='42501'; END IF;
  IF loc IS NOT NULL THEN SELECT coalesce(nullif(address,''),name) INTO dest FROM public.crm_customer_locations WHERE id=loc AND lead_id=lid AND organization_id=org AND active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer location unavailable'; END IF;
  END IF;
  IF coalesce(dest,'')='' AND lid IS NOT NULL THEN SELECT coalesce(nullif(company_name,''),name) INTO dest FROM public.leads WHERE id=lid; END IF;
  INSERT INTO public.crm_vehicle_destinations(organization_id,booking_id,position,lead_id,location_id,customer_linked,destination) VALUES(org,b.id,n,lid,loc,lid IS NOT NULL,dest);
 END LOOP;
 PERFORM private.fleet_event(b,'booked',NULL);
 PERFORM private.fleet_notice(b,'booked','Vehicle reservation confirmed',holder);
 RETURN b.id;
END $$;

CREATE FUNCTION public.crm_vehicle_transition(_id uuid,_action text,_request uuid,_data jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); b public.crm_vehicle_bookings; oldb public.crm_vehicle_bookings; x jsonb; new_end timestamptz; r record;
BEGIN
 PERFORM private.fleet_lock(org);
 SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id AND organization_id=org;
 IF NOT FOUND OR NOT coalesce(private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id),false) THEN RAISE EXCEPTION 'Reservation not accessible' USING ERRCODE='42501'; END IF;
 IF _request IS NULL THEN RAISE EXCEPTION 'Request identifier required'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_vehicle_events WHERE organization_id=org AND actor_id=auth.uid() AND request_id=_request AND booking_id=_id AND action=_action) THEN RETURN _id; END IF;
 PERFORM private.fleet_sweep(org); SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id; oldb:=b;
 IF _action='start' THEN
  IF b.status<>'reserved' OR clock_timestamp()<b.starts_at OR clock_timestamp()>=least(b.ends_at,b.starts_at+make_interval(mins=>b.grace_minutes)) THEN RAISE EXCEPTION 'Reservation cannot be started at this time'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.crm_vehicles WHERE id=b.vehicle_id AND status='active') OR NOT EXISTS(SELECT 1 FROM public.crm_vehicle_drivers WHERE id=b.driver_id AND status='active') THEN RAISE EXCEPTION 'Vehicle or driver unavailable'; END IF;
  x:=private.fleet_conflict(org,b.vehicle_id,b.driver_id,clock_timestamp(),b.ends_at,b.buffer_minutes,b.id);
  IF x IS NOT NULL THEN RAISE EXCEPTION 'Another trip or maintenance prevents departure' USING DETAIL=x::text; END IF;
  UPDATE public.crm_vehicle_bookings SET status='in_use',actual_start=clock_timestamp(),started_by=auth.uid() WHERE id=b.id RETURNING * INTO b;
 ELSIF _action='complete' THEN
  IF b.status<>'in_use' THEN RAISE EXCEPTION 'Only an active trip may be completed'; END IF;
  UPDATE public.crm_vehicle_bookings SET status='completed',actual_end=clock_timestamp(),completed_by=auth.uid(),completion_remarks=left(_data->>'remarks',2000) WHERE id=b.id RETURNING * INTO b;
 ELSIF _action='cancel' THEN
  IF b.status<>'reserved' OR coalesce(length(btrim(_data->>'reason')),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Only a reservation may be cancelled; provide a reason'; END IF;
  UPDATE public.crm_vehicle_bookings SET status='cancelled',cancellation_reason=btrim(_data->>'reason') WHERE id=b.id RETURNING * INTO b;
 ELSIF _action='extend' THEN
  new_end:=(_data->>'ends_at')::timestamptz;
  IF NOT EXISTS(SELECT 1 FROM public.crm_vehicles WHERE id=b.vehicle_id AND status='active') OR NOT EXISTS(SELECT 1 FROM public.crm_vehicle_drivers WHERE id=b.driver_id AND status='active') THEN RAISE EXCEPTION 'Vehicle or driver unavailable'; END IF;
  IF b.status<>'in_use' OR new_end IS NULL OR NOT isfinite(new_end) OR new_end<=greatest(b.ends_at,clock_timestamp()) THEN RAISE EXCEPTION 'Enter a later return time for an active trip'; END IF;
  x:=private.fleet_conflict(org,b.vehicle_id,b.driver_id,clock_timestamp(),new_end,b.buffer_minutes,b.id);
  IF x IS NOT NULL THEN RAISE EXCEPTION 'Extension conflicts with another reservation or maintenance' USING DETAIL=x::text; END IF;
  UPDATE public.crm_vehicle_bookings SET ends_at=new_end WHERE id=b.id RETURNING * INTO b;
 ELSE RAISE EXCEPTION 'Invalid trip action';
 END IF;
 PERFORM private.fleet_event(b,_action,_request,jsonb_build_object('before',to_jsonb(oldb),'after',to_jsonb(b),'reason',left(_data->>'reason',500)));
 PERFORM private.fleet_notice(b,_request::text,'Vehicle reservation '||CASE _action WHEN 'start' THEN 'started' WHEN 'complete' THEN 'completed' WHEN 'extend' THEN 'extended' ELSE 'cancelled' END,b.holder_id);
 RETURN b.id;
END $$;

-- Fleet purposes reuse the existing administrator-managed workflow options.
ALTER TABLE public.crm_dropdown_options DROP CONSTRAINT crm_dropdown_options_kind_check;
ALTER TABLE public.crm_dropdown_options ADD CONSTRAINT crm_dropdown_options_kind_check CHECK(kind IN ('visit_purpose','visit_outcome','follow_up_action','task_type','lead_source','meeting_purpose','meeting_outcome','vehicle_purpose'));
CREATE FUNCTION private.fleet_seed_purposes(_org uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO public.crm_dropdown_options(organization_id,kind,label,position)
 SELECT _org,'vehicle_purpose',label,(ordinal*10)::integer FROM unnest(ARRAY['Customer visit','Sales discussion','Business meeting','Site inspection','Site measurement','Project inspection','Project discussion','Material inspection','Supplier visit','Factory visit','Warehouse visit','Delivery coordination','Tender submission','Document submission','Bank visit','Government office visit','Airport pickup','Airport drop-off','Employee transportation','Official company work','Other']) WITH ORDINALITY AS d(label,ordinal)
 ON CONFLICT DO NOTHING
$$;
SELECT private.fleet_seed_purposes(id) FROM public.organizations;
CREATE FUNCTION private.fleet_seed_purposes_on_org() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM private.fleet_seed_purposes(NEW.id); RETURN NEW; END $$;
CREATE TRIGGER fleet_seed_purposes_after_org AFTER INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION private.fleet_seed_purposes_on_org();

-- The calendar deliberately omits customer, purpose, remarks and task information.
CREATE FUNCTION private.fleet_basic(b public.crm_vehicle_bookings) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('id',b.id,'vehicle_id',b.vehicle_id,'vehicle_name',b.vehicle_name,'holder_id',CASE WHEN private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id) THEN b.holder_id END,'holder_name',b.holder_name,
 'starts_at',b.starts_at,'ends_at',b.ends_at,'status',private.fleet_status(b),'can_manage',coalesce(private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id),false))
$$;
CREATE FUNCTION public.crm_vehicle_availability() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'name',v.name,'registration',v.registration,'manufacturer',v.manufacturer,'model',v.model,'vehicle_type',v.vehicle_type,'capacity',v.capacity,
 'driver_id',d.id,'driver_name',d.name,'driver_phone',d.phone,'buffer_minutes',coalesce(v.buffer_minutes,s.buffer_minutes,15),'grace_minutes',coalesce(v.grace_minutes,s.grace_minutes,30),
 'status',CASE WHEN current_trip.status='overdue' THEN 'overdue' WHEN current_trip.status='in_use' THEN 'in_use'
 WHEN v.status<>'active' OR d.status IS DISTINCT FROM 'active' OR block.id IS NOT NULL OR buffer.id IS NOT NULL THEN 'unavailable'
 WHEN current_trip.status='reserved' THEN 'reserved' ELSE 'available' END,
 'current_booking',current_trip.info,'next_booking',upcoming.info,'next_available',CASE WHEN current_trip.status='overdue' OR v.status<>'active' OR d.status IS DISTINCT FROM 'active' THEN NULL ELSE greatest(current_trip.until_at,block.ends_at,buffer.until_at) END)
 ORDER BY v.name,v.id) FROM public.crm_vehicles v
 LEFT JOIN public.crm_vehicle_settings s ON s.organization_id=org
 LEFT JOIN public.crm_vehicle_driver_assignments a ON a.vehicle_id=v.id AND a.ended_at IS NULL
 LEFT JOIN public.crm_vehicle_drivers d ON d.id=a.driver_id AND d.organization_id=org
 LEFT JOIN LATERAL (SELECT private.fleet_status(b) status,private.fleet_basic(b) info,b.ends_at+make_interval(mins=>b.buffer_minutes) until_at
 FROM public.crm_vehicle_bookings b WHERE b.organization_id=org AND (b.vehicle_id=v.id OR b.driver_id=d.id)
 AND (b.status='in_use' OR (private.fleet_status(b)='reserved' AND b.starts_at<=clock_timestamp())) ORDER BY (b.status='in_use') DESC,b.starts_at LIMIT 1) current_trip ON true
 LEFT JOIN LATERAL (SELECT x.id,x.ends_at FROM public.crm_vehicle_blocks x WHERE x.organization_id=org AND (x.vehicle_id=v.id OR x.driver_id=d.id) AND x.cancelled_at IS NULL AND clock_timestamp()>=x.starts_at AND clock_timestamp()<x.ends_at ORDER BY x.ends_at DESC LIMIT 1) block ON true
 LEFT JOIN LATERAL (SELECT b.id,b.actual_end+make_interval(mins=>b.buffer_minutes) until_at FROM public.crm_vehicle_bookings b WHERE b.organization_id=org AND (b.vehicle_id=v.id OR b.driver_id=d.id) AND b.status='completed' AND b.actual_end+make_interval(mins=>b.buffer_minutes)>clock_timestamp() ORDER BY b.actual_end DESC LIMIT 1) buffer ON true
 LEFT JOIN LATERAL (SELECT private.fleet_basic(b) info FROM public.crm_vehicle_bookings b WHERE b.organization_id=org AND (b.vehicle_id=v.id OR b.driver_id=d.id) AND private.fleet_status(b)='reserved' AND b.starts_at>clock_timestamp() ORDER BY b.starts_at LIMIT 1) upcoming ON true
 WHERE v.organization_id=org AND v.status<>'archived'),'[]');
END $$;
CREATE FUNCTION public.crm_vehicle_calendar(_from timestamptz,_to timestamptz) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 IF _from IS NULL OR _to IS NULL OR NOT isfinite(_from) OR NOT isfinite(_to) OR _to<=_from OR _to-_from>interval '62 days' THEN RAISE EXCEPTION 'Invalid calendar range'; END IF;
 RETURN coalesce((SELECT jsonb_agg(info ORDER BY start_at) FROM (
 SELECT private.fleet_basic(b) info,b.starts_at start_at FROM public.crm_vehicle_bookings b WHERE b.organization_id=org AND b.starts_at<_to AND (b.ends_at>_from OR b.status='in_use')
 UNION ALL
 SELECT jsonb_build_object('id',x.id,'vehicle_id',v.id,'vehicle_name',v.name,'holder_name','Maintenance / unavailable','starts_at',x.starts_at,'ends_at',x.ends_at,'status','unavailable','can_manage',false),x.starts_at
 FROM public.crm_vehicle_blocks x JOIN public.crm_vehicles v ON v.organization_id=org AND (v.id=x.vehicle_id OR EXISTS(SELECT 1 FROM public.crm_vehicle_driver_assignments a WHERE a.vehicle_id=v.id AND a.driver_id=x.driver_id AND a.ended_at IS NULL))
 WHERE x.organization_id=org AND x.cancelled_at IS NULL AND x.starts_at<_to AND x.ends_at>_from
 ) q),'[]');
END $$;
CREATE FUNCTION public.crm_vehicle_booking_detail(_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); b public.crm_vehicle_bookings;
BEGIN
 SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id AND organization_id=org;
 IF NOT FOUND OR NOT coalesce(private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id),false) THEN RAISE EXCEPTION 'Reservation not accessible' USING ERRCODE='42501'; END IF;
 RETURN private.fleet_basic(b)||jsonb_build_object('actual_start',b.actual_start,'actual_end',b.actual_end,'driver_id',b.driver_id,'driver_name',b.driver_name,'purpose',b.purpose,'passengers',b.passengers,'remarks',b.remarks,'booking_type',b.booking_type,'original_end',b.original_end,'buffer_minutes',b.buffer_minutes,'grace_minutes',b.grace_minutes,'cancellation_reason',b.cancellation_reason,'completion_remarks',b.completion_remarks,
 'destinations',coalesce((SELECT jsonb_agg(CASE WHEN NOT d.customer_linked OR (d.lead_id IS NOT NULL AND private.can_view_lead(d.lead_id)) THEN jsonb_build_object('destination',d.destination,'lead_id',d.lead_id,'location_id',d.location_id) ELSE jsonb_build_object('destination','Restricted customer') END ORDER BY d.position) FROM public.crm_vehicle_destinations d WHERE d.booking_id=b.id),'[]'),
 'tasks',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'title',t.title,'due_at',t.due_at)) FROM public.crm_vehicle_task_links l JOIN public.tasks t ON t.id=l.task_id WHERE l.booking_id=b.id AND private.crm_task_assignee_access(t.assigned_to) AND private.can_view_lead(t.lead_id)),'[]'));
END $$;
CREATE FUNCTION public.crm_vehicle_history(_filters jsonb DEFAULT '{}',_offset integer DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result jsonb;
BEGIN
 WITH filtered AS MATERIALIZED (
 SELECT b.*,private.fleet_status(b) effective FROM public.crm_vehicle_bookings b WHERE b.organization_id=org AND (private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id))
 AND (nullif(_filters->>'vehicle','') IS NULL OR b.vehicle_id::text=_filters->>'vehicle')
 AND (nullif(_filters->>'driver','') IS NULL OR b.driver_id::text=_filters->>'driver')
 AND (nullif(_filters->>'employee','') IS NULL OR b.holder_id::text=_filters->>'employee')
 AND (nullif(_filters->>'status','') IS NULL OR private.fleet_status(b)=_filters->>'status')
 AND (nullif(_filters->>'purpose','') IS NULL OR b.purpose ILIKE '%'||(_filters->>'purpose')||'%')
 AND (nullif(_filters->>'from','') IS NULL OR b.ends_at>=(_filters->>'from')::timestamptz)
 AND (nullif(_filters->>'to','') IS NULL OR b.starts_at<(_filters->>'to')::timestamptz)
 AND (nullif(_filters->>'team','') IS NULL OR EXISTS(SELECT 1 FROM public.team_memberships tm WHERE tm.user_id=b.holder_id AND tm.team_id::text=_filters->>'team'))
 ), page AS (SELECT * FROM filtered ORDER BY starts_at DESC,id OFFSET greatest(_offset,0) LIMIT 50)
 SELECT jsonb_build_object('count',(SELECT count(*) FROM filtered),
 'summary',(SELECT jsonb_build_object('completed',count(*) FILTER(WHERE effective='completed'),'cancelled',count(*) FILTER(WHERE effective='cancelled'),'no_show',count(*) FILTER(WHERE effective='no_show'),'overdue',count(*) FILTER(WHERE effective='overdue'),'booked_hours',coalesce(sum(extract(epoch FROM ends_at-starts_at)/3600),0),'actual_hours',coalesce(sum(extract(epoch FROM actual_end-actual_start)/3600),0)) FROM filtered),
 'vehicle_usage',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY bookings DESC,name) FROM (SELECT vehicle_name name,count(*) bookings,coalesce(sum(extract(epoch FROM actual_end-actual_start)/3600),0) actual_hours FROM filtered GROUP BY vehicle_id,vehicle_name) x),'[]'),
 'employee_usage',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY bookings DESC,name) FROM (SELECT holder_name name,count(*) bookings,coalesce(sum(extract(epoch FROM actual_end-actual_start)/3600),0) actual_hours FROM filtered GROUP BY holder_id,holder_name) x),'[]'),
 'driver_usage',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY bookings DESC,name) FROM (SELECT driver_name name,count(*) bookings,coalesce(sum(extract(epoch FROM actual_end-actual_start)/3600),0) actual_hours FROM filtered GROUP BY driver_id,driver_name) x),'[]'),
 'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'vehicle_id',vehicle_id,'vehicle_name',vehicle_name,'holder_id',holder_id,'holder_name',holder_name,'driver_id',driver_id,'driver_name',driver_name,'purpose',purpose,'starts_at',starts_at,'ends_at',ends_at,'actual_start',actual_start,'actual_end',actual_end,'status',effective,'can_manage',true) ORDER BY starts_at DESC,id) FROM page),'[]')) INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.crm_vehicle_manage() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Vehicle management access required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('vehicles',coalesce((SELECT jsonb_agg(to_jsonb(v)||jsonb_build_object('driver_id',a.driver_id) ORDER BY v.name) FROM public.crm_vehicles v LEFT JOIN public.crm_vehicle_driver_assignments a ON a.vehicle_id=v.id AND a.ended_at IS NULL WHERE v.organization_id=org),'[]'),
 'drivers',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.name) FROM public.crm_vehicle_drivers d WHERE d.organization_id=org),'[]'),
 'blocks',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.starts_at DESC) FROM public.crm_vehicle_blocks x WHERE x.organization_id=org AND x.cancelled_at IS NULL),'[]'),
 'settings',coalesce((SELECT to_jsonb(s) FROM public.crm_vehicle_settings s WHERE s.organization_id=org),'{"buffer_minutes":15,"grace_minutes":30}'));
END $$;
CREATE FUNCTION public.crm_vehicle_save_driver(_id uuid,_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result uuid; old_status text; new_status text:=coalesce(_data->>'status','active'); b public.crm_vehicle_bookings;
BEGIN
 PERFORM private.fleet_admin(org); PERFORM private.fleet_sweep(org);
 IF _id IS NULL THEN INSERT INTO public.crm_vehicle_drivers(organization_id,name,phone,licence,licence_expiry,remarks,status) VALUES(org,btrim(_data->>'name'),coalesce(_data->>'phone',''),nullif(_data->>'licence',''),nullif(_data->>'licence_expiry','')::date,left(_data->>'remarks',2000),new_status) RETURNING id INTO result;
 ELSE
 SELECT status INTO old_status FROM public.crm_vehicle_drivers WHERE id=_id AND organization_id=org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Driver not found'; END IF;
 IF new_status='archived' AND EXISTS(SELECT 1 FROM public.crm_vehicle_bookings WHERE driver_id=_id AND status IN ('reserved','in_use')) THEN RAISE EXCEPTION 'Resolve active and upcoming reservations before archiving'; END IF;
 UPDATE public.crm_vehicle_drivers SET name=btrim(_data->>'name'),phone=coalesce(_data->>'phone',''),licence=nullif(_data->>'licence',''),licence_expiry=nullif(_data->>'licence_expiry','')::date,remarks=left(_data->>'remarks',2000),status=new_status WHERE id=_id RETURNING id INTO result;
 IF old_status<>new_status AND new_status='unavailable' THEN FOR b IN SELECT * FROM public.crm_vehicle_bookings WHERE driver_id=_id AND status IN ('reserved','in_use') LOOP PERFORM private.fleet_notice(b,'driver-unavailable-'||gen_random_uuid(),'Assigned driver unavailable',b.holder_id); END LOOP; END IF;
 END IF;
 PERFORM private.write_audit(org,'vehicle.driver_save','vehicle_driver',result,NULL,jsonb_build_object('status',new_status));
 RETURN result;
END $$;
CREATE FUNCTION public.crm_vehicle_save(_id uuid,_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); result uuid; driver uuid:=nullif(_data->>'driver_id','')::uuid; old_driver uuid; old_status text; new_status text:=coalesce(_data->>'status','active'); b public.crm_vehicle_bookings;
BEGIN
 PERFORM private.fleet_admin(org); PERFORM private.fleet_sweep(org);
 IF driver IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.crm_vehicle_drivers WHERE id=driver AND organization_id=org AND status<>'archived') THEN RAISE EXCEPTION 'Driver not accessible'; END IF;
 IF _id IS NULL THEN
 INSERT INTO public.crm_vehicles(organization_id,name,registration,manufacturer,model,vehicle_type,year,colour,capacity,buffer_minutes,grace_minutes,remarks,status)
 VALUES(org,btrim(_data->>'name'),btrim(_data->>'registration'),coalesce(_data->>'manufacturer',''),coalesce(_data->>'model',''),coalesce(_data->>'vehicle_type','Other'),nullif(_data->>'year','')::int,nullif(_data->>'colour',''),(_data->>'capacity')::int,nullif(_data->>'buffer_minutes','')::int,nullif(_data->>'grace_minutes','')::int,left(_data->>'remarks',2000),new_status) RETURNING id INTO result;
 ELSE
 SELECT status INTO old_status FROM public.crm_vehicles WHERE id=_id AND organization_id=org;
 IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle not found'; END IF;
 SELECT driver_id INTO old_driver FROM public.crm_vehicle_driver_assignments WHERE vehicle_id=_id AND ended_at IS NULL;
 IF (driver IS DISTINCT FROM old_driver OR new_status='archived') AND EXISTS(SELECT 1 FROM public.crm_vehicle_bookings WHERE vehicle_id=_id AND status IN ('reserved','in_use')) THEN RAISE EXCEPTION 'Resolve active and upcoming reservations before changing the driver or archiving'; END IF;
 UPDATE public.crm_vehicles SET name=btrim(_data->>'name'),registration=btrim(_data->>'registration'),manufacturer=coalesce(_data->>'manufacturer',''),model=coalesce(_data->>'model',''),vehicle_type=coalesce(_data->>'vehicle_type','Other'),year=nullif(_data->>'year','')::int,colour=nullif(_data->>'colour',''),capacity=(_data->>'capacity')::int,buffer_minutes=nullif(_data->>'buffer_minutes','')::int,grace_minutes=nullif(_data->>'grace_minutes','')::int,remarks=left(_data->>'remarks',2000),status=new_status WHERE id=_id RETURNING id INTO result;
 IF old_status<>new_status AND new_status='unavailable' THEN FOR b IN SELECT * FROM public.crm_vehicle_bookings WHERE vehicle_id=_id AND status IN ('reserved','in_use') LOOP PERFORM private.fleet_notice(b,'vehicle-unavailable-'||gen_random_uuid(),'Vehicle unavailable',b.holder_id); END LOOP; END IF;
 END IF;
 IF driver IS DISTINCT FROM old_driver THEN
  IF EXISTS(SELECT 1 FROM public.crm_vehicle_driver_assignments WHERE driver_id=driver AND ended_at IS NULL AND vehicle_id<>result) THEN RAISE EXCEPTION 'Driver is already assigned to another vehicle'; END IF;
  UPDATE public.crm_vehicle_driver_assignments SET ended_at=clock_timestamp() WHERE vehicle_id=result AND ended_at IS NULL;
  IF driver IS NOT NULL THEN INSERT INTO public.crm_vehicle_driver_assignments(organization_id,vehicle_id,driver_id) VALUES(org,result,driver); END IF;
 END IF;
 PERFORM private.write_audit(org,'vehicle.save','vehicle',result,NULL,jsonb_build_object('status',new_status,'previous_status',old_status,'previous_driver_id',old_driver,'driver_id',driver));
 RETURN result;
END $$;
CREATE FUNCTION public.crm_vehicle_settings_save(_data jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 PERFORM private.fleet_admin(org);
 UPDATE public.crm_vehicle_settings SET buffer_minutes=(_data->>'buffer_minutes')::int,grace_minutes=(_data->>'grace_minutes')::int WHERE organization_id=org;
END $$;
CREATE FUNCTION public.crm_vehicle_block(_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); v uuid:=nullif(_data->>'vehicle_id','')::uuid; d uuid:=nullif(_data->>'driver_id','')::uuid; s timestamptz:=(_data->>'starts_at')::timestamptz; e timestamptz:=(_data->>'ends_at')::timestamptz; result uuid; conflict jsonb;
BEGIN
 PERFORM private.fleet_admin(org); PERFORM private.fleet_sweep(org);
 IF (v IS NULL)=(d IS NULL) OR (v IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.crm_vehicles WHERE id=v AND organization_id=org)) OR (d IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.crm_vehicle_drivers WHERE id=d AND organization_id=org)) THEN RAISE EXCEPTION 'Choose an authorized vehicle or driver'; END IF;
 IF s IS NULL OR e IS NULL OR NOT isfinite(s) OR NOT isfinite(e) OR s>=e OR e<=clock_timestamp() OR coalesce(length(btrim(_data->>'reason')),0)=0 THEN RAISE EXCEPTION 'Enter a valid maintenance period and reason'; END IF;
 conflict:=private.fleet_conflict(org,v,d,s,e,0); IF conflict IS NOT NULL THEN RAISE EXCEPTION 'Resolve conflicting reservations before scheduling maintenance' USING DETAIL=conflict::text; END IF;
 INSERT INTO public.crm_vehicle_blocks(organization_id,vehicle_id,driver_id,starts_at,ends_at,kind,reason,remarks) VALUES(org,v,d,s,e,coalesce(_data->>'kind','Other'),left(_data->>'reason',500),left(_data->>'remarks',2000)) RETURNING id INTO result;
 PERFORM private.write_audit(org,'vehicle.block','vehicle_block',result,NULL,jsonb_build_object('start',s,'end',e));
 RETURN result;
END $$;
CREATE FUNCTION public.crm_vehicle_cancel_block(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 PERFORM private.fleet_admin(org);
 UPDATE public.crm_vehicle_blocks SET cancelled_at=clock_timestamp() WHERE id=_id AND organization_id=org AND cancelled_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Maintenance period not found'; END IF;
 PERFORM private.write_audit(org,'vehicle.block_cancel','vehicle_block',_id,NULL,NULL);
END $$;
CREATE FUNCTION public.crm_vehicle_link_task(_id uuid,_task uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); b public.crm_vehicle_bookings; t public.tasks;
BEGIN
 PERFORM private.fleet_lock(org);
 SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id AND organization_id=org;
 IF NOT FOUND OR NOT coalesce(private.is_org_admin() OR private.crm_task_assignee_access(b.holder_id),false) OR private.fleet_status(b) NOT IN ('reserved','in_use') THEN RAISE EXCEPTION 'Reservation not accessible or active' USING ERRCODE='42501'; END IF;
 SELECT * INTO t FROM public.tasks WHERE id=_task AND organization_id=org;
 IF NOT FOUND OR t.kind<>'site_visit' OR t.assigned_to IS DISTINCT FROM b.holder_id OR NOT coalesce(private.can_contribute_lead(t.lead_id),false) OR t.due_at IS NULL OR t.due_at<b.starts_at OR t.due_at>=b.ends_at THEN RAISE EXCEPTION 'Visit must be authorized, belong to the booking holder and occur during the reservation'; END IF;
 INSERT INTO public.crm_vehicle_task_links VALUES(org,_id,_task) ON CONFLICT(booking_id,task_id) DO NOTHING;
END $$;
CREATE FUNCTION public.crm_schedule_visit_with_vehicle(_lead uuid,_visit jsonb,_booking jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE task uuid; booking uuid;
BEGIN
 task:=public.crm_schedule_customer_visit(_lead,_visit);
 booking:=public.crm_vehicle_book(_booking||jsonb_build_object('holder_id',_visit->>'employee_id','destinations',jsonb_build_array(jsonb_build_object('lead_id',_lead,'location_id',_visit->>'location_id'))));
 PERFORM public.crm_vehicle_link_task(booking,task);
 RETURN task;
END $$;
CREATE FUNCTION public.crm_vehicle_task_booking(_task uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active();
BEGIN
 RETURN (SELECT private.fleet_basic(b) FROM public.crm_vehicle_task_links l JOIN public.tasks t ON t.id=l.task_id JOIN public.crm_vehicle_bookings b ON b.id=l.booking_id
 WHERE l.organization_id=org AND l.task_id=_task AND private.crm_task_assignee_access(t.assigned_to) AND private.can_view_lead(t.lead_id) AND private.crm_task_assignee_access(b.holder_id));
END $$;
-- Explicit administrative resolution of future reservations, preserving the original ID and history.
CREATE FUNCTION public.crm_vehicle_reschedule(_id uuid,_request uuid,_data jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); b public.crm_vehicle_bookings; oldb public.crm_vehicle_bookings; v public.crm_vehicles; d public.crm_vehicle_drivers; s timestamptz:=(_data->>'starts_at')::timestamptz; e timestamptz:=(_data->>'ends_at')::timestamptz; x jsonb; kind text;
BEGIN
 PERFORM private.fleet_admin(org);
 SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id AND organization_id=org;
 IF NOT FOUND OR _request IS NULL THEN RAISE EXCEPTION 'Reservation not found or request missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_vehicle_events WHERE organization_id=org AND actor_id=auth.uid() AND request_id=_request AND booking_id=_id AND action='reschedule') THEN RETURN _id; END IF;
 PERFORM private.fleet_sweep(org); SELECT * INTO b FROM public.crm_vehicle_bookings WHERE id=_id; oldb:=b;
 IF b.status<>'reserved' OR b.starts_at<=clock_timestamp() THEN RAISE EXCEPTION 'Only upcoming reservations may be rescheduled'; END IF;
 IF coalesce(length(btrim(_data->>'reason')),0) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Provide a reason for rescheduling'; END IF;
 kind:=b.booking_type;
 IF s IS NULL OR e IS NULL OR NOT isfinite(s) OR NOT isfinite(e) OR s>=e OR s<=clock_timestamp()
 OR (kind='hourly' AND (s AT TIME ZONE 'Asia/Dhaka')::date<>(e AT TIME ZONE 'Asia/Dhaka')::date)
 OR (kind='full_day' AND ((s AT TIME ZONE 'Asia/Dhaka')::time<>time '00:00' OR e<>s+interval '24 hours'))
 OR (kind='multi_day' AND (s AT TIME ZONE 'Asia/Dhaka')::date>=(e AT TIME ZONE 'Asia/Dhaka')::date) THEN RAISE EXCEPTION 'Invalid reservation period'; END IF;
 SELECT * INTO v FROM public.crm_vehicles WHERE id=(_data->>'vehicle_id')::uuid AND organization_id=org AND status='active';
 IF NOT FOUND OR v.capacity<b.passengers THEN RAISE EXCEPTION 'Choose an active vehicle with sufficient capacity'; END IF;
 SELECT dr.* INTO d FROM public.crm_vehicle_driver_assignments a JOIN public.crm_vehicle_drivers dr ON dr.id=a.driver_id WHERE a.organization_id=org AND a.vehicle_id=v.id AND a.ended_at IS NULL AND dr.status='active';
 IF NOT FOUND THEN RAISE EXCEPTION 'Assigned driver unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.crm_vehicle_task_links l JOIN public.tasks t ON t.id=l.task_id WHERE l.booking_id=b.id AND (t.due_at IS NULL OR t.due_at<s OR t.due_at>=e OR t.assigned_to IS DISTINCT FROM b.holder_id)) THEN RAISE EXCEPTION 'Proposed period conflicts with linked visit tasks; resolve their schedules first'; END IF;
 x:=private.fleet_conflict(org,v.id,d.id,s,e,b.buffer_minutes,b.id);
 IF x IS NOT NULL THEN RAISE EXCEPTION 'Proposed reservation conflicts with another booking or maintenance' USING DETAIL=x::text; END IF;
 UPDATE public.crm_vehicle_bookings SET vehicle_id=v.id,vehicle_name=v.name,driver_id=d.id,driver_name=d.name,starts_at=s,ends_at=e WHERE id=b.id RETURNING * INTO b;
 PERFORM private.fleet_event(b,'reschedule',_request,jsonb_build_object('before',to_jsonb(oldb),'after',to_jsonb(b),'reason',btrim(_data->>'reason')));
 PERFORM private.fleet_notice(b,_request::text,'Vehicle reservation changed',b.holder_id);
 RETURN b.id;
END $$;
CREATE FUNCTION public.crm_vehicle_check(_data jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); v public.crm_vehicles; d public.crm_vehicle_drivers; s timestamptz:=(_data->>'starts_at')::timestamptz; e timestamptz:=(_data->>'ends_at')::timestamptz; buf integer; x jsonb;
BEGIN
 IF s IS NULL OR e IS NULL OR NOT isfinite(s) OR NOT isfinite(e) OR s>=e THEN RAISE EXCEPTION 'Enter a valid reservation period'; END IF;
 SELECT * INTO v FROM public.crm_vehicles WHERE id=(_data->>'vehicle_id')::uuid AND organization_id=org AND status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('available',false,'reason','Vehicle unavailable'); END IF;
 SELECT dr.* INTO d FROM public.crm_vehicle_driver_assignments a JOIN public.crm_vehicle_drivers dr ON dr.id=a.driver_id WHERE a.vehicle_id=v.id AND a.organization_id=org AND a.ended_at IS NULL AND dr.status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('available',false,'reason','Driver unavailable'); END IF;
 buf:=coalesce(v.buffer_minutes,(SELECT buffer_minutes FROM public.crm_vehicle_settings WHERE organization_id=org),15);
 x:=private.fleet_conflict(org,v.id,d.id,s,e,buf);
 RETURN jsonb_build_object('available',x IS NULL,'conflict',x);
END $$;

-- Send only an empty invalidation signal over the existing organization-private topic.
CREATE FUNCTION private.fleet_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND to_jsonb(NEW)=to_jsonb(OLD) THEN RETURN NEW; END IF;
 PERFORM realtime.send('{}'::jsonb,'fleet_changed','secured-projects:'||NEW.organization_id::text,true);
 RETURN NEW;
END $$;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['crm_vehicle_settings','crm_vehicle_drivers','crm_vehicles','crm_vehicle_driver_assignments','crm_vehicle_bookings','crm_vehicle_blocks','crm_vehicle_task_links'] LOOP
 EXECUTE format('CREATE TRIGGER fleet_changed AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.fleet_changed()',t);
 END LOOP;
END $$;
-- Optional background job; no scheduler is created or modified by this migration.
CREATE FUNCTION private.fleet_sweep_all() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid;
BEGIN
 FOR org IN SELECT DISTINCT organization_id FROM public.crm_vehicle_bookings WHERE status IN ('reserved','in_use') ORDER BY organization_id LOOP
  PERFORM private.fleet_sweep(org);
 END LOOP;
END $$;
DO $$
DECLARE f record;
BEGIN
 FOR f IN SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE (n.nspname='private' AND p.proname LIKE 'fleet\_%' ESCAPE '\') OR (n.nspname='public' AND (p.proname LIKE 'crm\_vehicle\_%' ESCAPE '\' OR p.proname='crm_schedule_visit_with_vehicle')) LOOP
 EXECUTE format('REVOKE ALL ON FUNCTION %I.%I(%s) FROM PUBLIC,anon,authenticated',f.nspname,f.proname,f.args);
 IF f.nspname='public' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %I.%I(%s) TO authenticated',f.nspname,f.proname,f.args); END IF;
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION private.fleet_sweep_all() TO service_role;
NOTIFY pgrst,'reload schema';
