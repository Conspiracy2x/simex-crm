ALTER POLICY "Scoped location access" ON public.employee_locations USING (
 organization_id = (SELECT private.current_org()) AND (
 user_id = (SELECT auth.uid()) OR (
 EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = employee_locations.user_id AND p.location_sharing AND p.status = 'active')
 AND ((SELECT private.is_org_admin()) OR private.manages_user(user_id))
 )
 )
);
CREATE OR REPLACE FUNCTION public.get_latest_locations()
RETURNS TABLE(user_id uuid, latitude double precision, longitude double precision, accuracy_m double precision, recorded_at timestamptz, is_sharing boolean)
LANGUAGE sql STABLE SET search_path = '' AS $function$
 SELECT DISTINCT ON (e.user_id) e.user_id, e.latitude, e.longitude, e.accuracy_m, e.recorded_at, p.location_sharing
 FROM public.employee_locations e JOIN public.profiles p ON p.id = e.user_id
 WHERE e.recorded_at > now() - interval '7 days' AND (p.location_sharing OR e.user_id = (SELECT auth.uid()))
 ORDER BY e.user_id, e.recorded_at DESC
$function$;
CREATE OR REPLACE FUNCTION public.check_territory_overlaps(_geojson jsonb, _exclude_id uuid DEFAULT NULL::uuid)
RETURNS TABLE(id uuid, name text, overlap_sq_km double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $function$
DECLARE _org uuid := private.require_active(); _g extensions.geometry;
BEGIN
 IF NOT (private.is_org_admin() OR EXISTS (SELECT 1 FROM private.managed_team_ids())) THEN
  RAISE EXCEPTION 'Only managers and administrators can manage territories' USING ERRCODE = '42501';
 END IF;
 _g := private.geom_from_geojson(_geojson);
 RETURN QUERY
 SELECT t.id, t.name, extensions.ST_Area(extensions.ST_Intersection(t.boundary, _g)::extensions.geography) / 1000000.0
 FROM public.territories t
 WHERE t.organization_id = _org AND t.status = 'active' AND (_exclude_id IS NULL OR t.id <> _exclude_id)
 AND (private.is_org_admin() OR private.manages_team(t.team_id))
 AND extensions.ST_Intersects(t.boundary, _g) AND NOT extensions.ST_Touches(t.boundary, _g);
END $function$;