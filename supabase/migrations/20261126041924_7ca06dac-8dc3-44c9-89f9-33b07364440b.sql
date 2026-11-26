CREATE OR REPLACE FUNCTION private.org_audit()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE _org uuid;
BEGIN
  _org := CASE WHEN TG_TABLE_NAME = 'organizations' THEN (to_jsonb(NEW)->>'id')::uuid ELSE (to_jsonb(NEW)->>'organization_id')::uuid END;
  PERFORM private.write_audit(_org, TG_TABLE_NAME || '.updated', TG_TABLE_NAME, _org, to_jsonb(OLD), to_jsonb(NEW));
  RETURN NULL;
END $function$;