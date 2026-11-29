REVOKE EXECUTE ON FUNCTION private.territory_for_point(uuid, extensions.geometry) FROM authenticated, anon, PUBLIC;

CREATE OR REPLACE FUNCTION public.find_lead_duplicates(_phone text, _email text, _exclude_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, name text, company_name text, accessible boolean, match text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid := private.require_active(); _p text := NULLIF(regexp_replace(COALESCE(_phone, ''), '[^0-9]', '', 'g'), ''); _e text := NULLIF(lower(trim(COALESCE(_email, ''))), '');
BEGIN
  RETURN QUERY
  SELECT CASE WHEN v.ok THEN v.lid ELSE gen_random_uuid() END,
    CASE WHEN v.ok THEN v.lname ELSE 'A lead you cannot access' END,
    CASE WHEN v.ok THEN v.lcompany END,
    v.ok,
    CASE WHEN v.ok THEN v.m ELSE 'contact' END
  FROM (
    SELECT l.id AS lid, l.name AS lname, l.company_name AS lcompany, private.can_view_lead(l.id) AS ok,
      CASE WHEN _p IS NOT NULL AND l.phone_normalized = _p THEN 'phone' ELSE 'email' END AS m
    FROM public.leads l
    WHERE l.organization_id = _org AND l.deleted_at IS NULL AND (_exclude_id IS NULL OR l.id <> _exclude_id)
      AND ((_p IS NOT NULL AND length(_p) >= 6 AND l.phone_normalized = _p) OR (_e IS NOT NULL AND lower(l.email) = _e))
    LIMIT 10
  ) v;
END $function$;