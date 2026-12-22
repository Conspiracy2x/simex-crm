-- Follow-up to the published CRM customer workflows migration.
ALTER TABLE public.employee_locations
  ADD COLUMN tracking_gap_before boolean NOT NULL DEFAULT false;
ALTER TABLE public.crm_customer_visits ADD COLUMN request_id uuid;
ALTER TABLE public.crm_customer_visits
  ADD CONSTRAINT crm_visit_request_key UNIQUE (organization_id,employee_id,request_id);

-- A location alone must not prevent legacy hard deletion of an otherwise unused lead.
-- Sales and confirmed visits keep their existing restrictive foreign keys.
ALTER TABLE public.crm_customer_locations DROP CONSTRAINT crm_customer_locations_lead_id_fkey,
  ADD CONSTRAINT crm_customer_locations_lead_id_fkey FOREIGN KEY(lead_id) REFERENCES public.leads(id) ON DELETE CASCADE;

-- Keep remote activity signals scoped to management. Employee self-status uses their own
-- successful RPC response and the existing authorized polling path.
ALTER POLICY crm_location_signals ON realtime.messages USING (
  realtime.topic()='crm-locations:'||(SELECT private.current_org())::text
  AND ((SELECT private.is_org_admin()) OR (SELECT private.my_role())::text='manager')
);

ALTER POLICY crm_latest_read ON public.crm_latest_locations USING (
  organization_id=(SELECT private.current_org()) AND recorded_at>now()-interval '90 days'
  AND (user_id=(SELECT auth.uid()) OR (
    private.crm_in_work_hours(organization_id,now()) AND (private.is_org_admin() OR private.manages_user(user_id))
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=crm_latest_locations.user_id
      AND p.organization_id=crm_latest_locations.organization_id AND p.location_sharing AND p.status='active')
  ))
);
ALTER POLICY "Scoped location access" ON public.employee_locations USING (
  recorded_at>now()-interval '90 days' AND organization_id=(SELECT private.current_org())
  AND (user_id=(SELECT auth.uid()) OR (
    (private.is_org_admin() OR private.manages_user(user_id))
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=employee_locations.user_id
      AND p.organization_id=employee_locations.organization_id AND p.location_sharing AND p.status='active')
  ))
);
ALTER POLICY crm_diagnostics_read ON public.crm_tracking_diagnostics USING (
  organization_id=(SELECT private.current_org()) AND reported_at>now()-interval '1 day' AND
  (user_id=(SELECT auth.uid()) OR ((private.is_org_admin() OR private.manages_user(user_id))
    AND private.crm_in_work_hours(organization_id,now())
    AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=crm_tracking_diagnostics.user_id
      AND p.organization_id=crm_tracking_diagnostics.organization_id AND p.status='active' AND p.location_sharing)
  ))
);

CREATE OR REPLACE FUNCTION public.crm_record_location(_lat double precision,_lng double precision,_accuracy double precision,_observed timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); stamp timestamptz:=statement_timestamp();
  previous public.crm_latest_locations; config public.crm_tracking_settings; candidate record;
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
      AND source='gps' AND status='suggested';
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
  IF stamp-start_stop>=make_interval(mins=>config.stop_minutes) AND _accuracy<=config.customer_radius_m/2 THEN
    SELECT l.id,l.lead_id,count(*) OVER()::integer AS matches INTO candidate
    FROM public.crm_customer_locations l
    WHERE l.organization_id=org AND l.active
      AND l.latitude BETWEEN _lat-config.customer_radius_m/110000.0 AND _lat+config.customer_radius_m/110000.0
      AND private.can_contribute_lead(l.lead_id)
      AND private.crm_distance_m(l.latitude,l.longitude,_lat,_lng)+_accuracy<=config.customer_radius_m
      AND private.crm_distance_m(l.latitude,l.longitude,anchor_lat,anchor_lng)+_accuracy<=config.customer_radius_m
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

CREATE OR REPLACE FUNCTION public.crm_save_visit(_lead uuid,_location uuid,_suggestion uuid,_data jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); actor uuid:=auth.uid(); visit public.crm_customer_visits; result uuid;
  request uuid:=nullif(_data->>'request_id','')::uuid; arrival timestamptz; departure timestamptz; reason text:=nullif(btrim(_data->>'historical_reason'),'');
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
    IF _lead IS DISTINCT FROM visit.lead_id OR _location IS DISTINCT FROM visit.location_id
      OR nullif(_data->>'arrived_at','') IS NOT NULL OR nullif(_data->>'departed_at','') IS NOT NULL THEN
      RAISE EXCEPTION 'Review the recorded GPS suggestion or create a manual visit';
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
    INSERT INTO public.crm_customer_visits(organization_id,lead_id,location_id,employee_id,arrived_at,departed_at,source,status,historical_reason,request_id)
    VALUES(org,_lead,_location,actor,arrival,departure,'manual','confirmed',reason,request)
    ON CONFLICT (organization_id,employee_id,request_id) DO NOTHING RETURNING id INTO result;
    IF result IS NULL THEN
      SELECT id INTO result FROM public.crm_customer_visits
        WHERE organization_id=org AND employee_id=actor AND request_id=request AND lead_id=_lead;
      IF result IS NULL THEN RAISE EXCEPTION 'Visit request already used'; END IF;
      RETURN result;
    END IF;
  ELSE
    result:=visit.id;
  END IF;
  UPDATE public.crm_customer_visits SET lead_id=_lead,location_id=_location,arrived_at=arrival,departed_at=departure,
    status='confirmed',purpose=nullif(btrim(_data->>'purpose'),''),meeting_notes=nullif(btrim(_data->>'meeting_notes'),''),
    outcome=nullif(btrim(_data->>'outcome'),''),follow_up_at=nullif(_data->>'follow_up_at','')::timestamptz WHERE id=result;
  PERFORM private.write_audit(org,'lead.customer_visit_confirmed','lead',_lead,NULL,jsonb_build_object('visit_id',result));
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.crm_employee_location_today(_employee uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
WITH latest AS (
 SELECT * FROM public.crm_latest_locations WHERE user_id=_employee
), points AS (
 SELECT recorded_at,latitude,longitude,accuracy_m,tracking_gap_before,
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
   WHERE NOT tracking_gap_before AND recorded_at-before_recorded<=interval '20 minutes'
   AND meters>greatest(35,(coalesce(accuracy_m,0)+coalesce(before_accuracy,0))/2)
   AND meters<=extract(epoch FROM recorded_at-before_recorded)*70+200),
 'confirmed_visits',(SELECT count(*) FROM public.crm_customer_visits
    WHERE employee_id=_employee AND status='confirmed'
    AND arrived_at>=date_trunc('day',now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka')
)
$$;

CREATE POLICY crm_location_self_consent ON realtime.messages FOR SELECT TO authenticated
USING (realtime.topic()='crm-location-consent:'||(SELECT auth.uid())::text
  AND (SELECT private.current_org()) IS NOT NULL);

CREATE OR REPLACE FUNCTION private.crm_location_ring() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_TABLE_NAME='profiles' THEN
    IF NOT NEW.location_sharing THEN
      DELETE FROM public.crm_latest_locations WHERE user_id=NEW.id;
      DELETE FROM public.crm_tracking_diagnostics WHERE user_id=NEW.id;
    END IF;
    PERFORM realtime.send('{}'::jsonb,'consent_changed','crm-location-consent:'||NEW.id::text,true);
    PERFORM realtime.send('{}'::jsonb,'consent_changed','crm-locations:'||NEW.organization_id::text,true);
  ELSE
    PERFORM realtime.send('{}'::jsonb,'changed','crm-locations:'||NEW.organization_id::text,true);
  END IF;
  RETURN NEW;
END $$;


CREATE OR REPLACE FUNCTION public.crm_transition_delivery(_order uuid,_id uuid,_action text,_reason text DEFAULT NULL)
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
  -- Bump the locked parent row whenever supplied quantities change. Under snapshot
  -- isolation, a competing transaction must retry against the new version.
  IF next_state='confirmed' OR delivery.status='confirmed' THEN
    UPDATE public.crm_sales_orders SET updated_at=clock_timestamp() WHERE id=_order;
  END IF;
  PERFORM private.write_audit(org,'sales.delivery_'||next_state,'delivery',_id,jsonb_build_object('status',delivery.status),
    jsonb_build_object('status',next_state,'reason',_reason));
END $$;

CREATE OR REPLACE FUNCTION public.crm_import_sales(_rows jsonb,_confirm boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); entry jsonb; result uuid; imported integer:=0;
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
  PERFORM private.write_audit(org,'sales.import_sales','sales_import',auth.uid(),NULL,
    jsonb_build_object('rows',imported, 'confirmed', _confirm));
  RETURN imported;
END $$;

CREATE OR REPLACE FUNCTION public.crm_import_deliveries(_rows jsonb,_confirm boolean DEFAULT false)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); entry jsonb; result uuid; target uuid; imported integer:=0;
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
  PERFORM private.write_audit(org,'sales.import_deliveries','sales_import',auth.uid(),NULL,
    jsonb_build_object('rows',imported, 'confirmed', _confirm));
  RETURN imported;
END $$;

CREATE OR REPLACE FUNCTION public.crm_import_products(_rows jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE org uuid:=private.require_active(); entry jsonb; imported integer:=0;
BEGIN
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Select between 1 and 200 products';
  END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(_rows) LOOP
    PERFORM public.crm_save_product(NULL,entry);
    imported:=imported+1;
  END LOOP;
  PERFORM private.write_audit(org,'sales.import_products','sales_import',auth.uid(),NULL,
    jsonb_build_object('rows',imported));
  RETURN imported;
END $$;

CREATE FUNCTION public.crm_import_history()
RETURNS TABLE(action text,created_at timestamptz,rows integer,confirmed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT a.action,a.created_at,(a.new_values->>'rows')::integer,
   coalesce((a.new_values->>'confirmed')::boolean,false)
 FROM public.audit_logs a
 WHERE a.organization_id=private.current_org() AND a.actor_id=auth.uid()
   AND a.entity_type='sales_import'
 ORDER BY a.created_at DESC LIMIT 50
$$;
REVOKE ALL ON FUNCTION public.crm_import_history() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_import_history() TO authenticated;
