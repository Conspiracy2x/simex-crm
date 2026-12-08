SET LOCAL lock_timeout = '5s';
ALTER TABLE public.lead_assets
  ADD COLUMN description text CHECK (length(description) <= 1000),
  ADD COLUMN upload_request_id uuid,
  ADD CONSTRAINT lead_assets_upload_request_key UNIQUE (lead_id, uploaded_by, upload_request_id),
  DROP CONSTRAINT lead_assets_direction_check,
  ADD CONSTRAINT lead_assets_direction_check CHECK (direction IN ('incoming', 'outgoing', 'internal')),
  DROP CONSTRAINT lead_assets_mime_type_check,
  ADD CONSTRAINT lead_assets_mime_type_check CHECK (mime_type IN (
    'image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'text/csv',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip'
  ));

UPDATE storage.buckets
SET allowed_mime_types = ARRAY(
  SELECT DISTINCT mime FROM unnest(allowed_mime_types || ARRAY[
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip'
  ]) AS items(mime) ORDER BY mime
)
WHERE id = 'lead-assets' AND allowed_mime_types IS NOT NULL;

CREATE FUNCTION public.reserve_lead_document(
  _lead_id uuid, _request_id uuid, _name text, _mime_type text, _size bigint,
  _direction text, _description text
) RETURNS public.lead_assets LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid := private.require_active();
  asset public.lead_assets;
  asset_id uuid := gen_random_uuid();
BEGIN
  IF NOT EXISTS (SELECT FROM public.leads WHERE id = _lead_id AND organization_id = org)
     OR NOT private.can_edit_lead(_lead_id) THEN
    RAISE EXCEPTION 'Not permitted' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NULL OR _name IS NULL OR length(btrim(_name)) NOT BETWEEN 1 AND 240 THEN
    RAISE EXCEPTION 'A valid upload request and filename are required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_assets (
    id, organization_id, lead_id, name, mime_type, size_bytes, direction, category,
    storage_path, uploaded_by, description, upload_request_id
  ) VALUES (
    asset_id, org, _lead_id, btrim(_name), _mime_type, _size, _direction, 'file',
    org::text || '/' || _lead_id::text || '/' || asset_id::text, auth.uid(),
    nullif(btrim(_description), ''), _request_id
  )
  ON CONFLICT ON CONSTRAINT lead_assets_upload_request_key DO NOTHING
  RETURNING * INTO asset;

  IF asset.id IS NULL THEN
    SELECT * INTO STRICT asset FROM public.lead_assets
    WHERE organization_id = org AND lead_id = _lead_id AND uploaded_by = auth.uid()
      AND upload_request_id = _request_id;
    IF asset.mime_type IS DISTINCT FROM _mime_type OR asset.size_bytes IS DISTINCT FROM _size THEN
      RAISE EXCEPTION 'Upload request already belongs to another file' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN asset;
END $$;
REVOKE ALL ON FUNCTION public.reserve_lead_document(uuid,uuid,text,text,bigint,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_lead_document(uuid,uuid,text,text,bigint,text,text)
  TO authenticated, service_role;

-- Keep legacy callers compatible. A retry after a lost response must not duplicate the audit.
CREATE OR REPLACE FUNCTION public.complete_lead_asset(_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid := private.require_active();
  asset public.lead_assets;
BEGIN
  SELECT * INTO asset FROM public.lead_assets WHERE id = _id AND organization_id = org FOR UPDATE;
  IF asset.id IS NULL OR asset.uploaded_by <> auth.uid() OR NOT private.can_edit_lead(asset.lead_id) THEN
    RAISE EXCEPTION 'Not permitted' USING ERRCODE = '42501';
  END IF;
  IF asset.ready THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT FROM storage.objects WHERE bucket_id = 'lead-assets' AND name = asset.storage_path
      AND (metadata->>'size')::bigint = asset.size_bytes AND metadata->>'mimetype' = asset.mime_type
  ) THEN
    RAISE EXCEPTION 'Upload missing or invalid';
  END IF;
  UPDATE public.lead_assets SET ready = true WHERE id = _id;
  PERFORM private.write_audit(org, 'file.uploaded', 'lead', asset.lead_id, NULL,
    jsonb_build_object('file_id', asset.id, 'name', asset.name, 'direction', asset.direction,
      'category', asset.category));
END $$;

CREATE FUNCTION public.update_lead_documents(_ids uuid[], _name text DEFAULT NULL, _direction text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  org uuid := private.require_active();
  asset_id uuid;
  asset public.lead_assets;
  next_name text;
  next_direction text;
BEGIN
  IF coalesce(cardinality(_ids), 0) = 0 OR (_name IS NULL AND _direction IS NULL)
     OR (_name IS NOT NULL AND (cardinality(_ids) <> 1 OR length(btrim(_name)) NOT BETWEEN 1 AND 240))
     OR (_direction IS NOT NULL AND _direction NOT IN ('incoming', 'outgoing', 'internal')) THEN
    RAISE EXCEPTION 'Invalid file changes' USING ERRCODE = '22023';
  END IF;
  FOR asset_id IN SELECT DISTINCT id FROM unnest(_ids) AS ids(id) ORDER BY id LOOP
    SELECT * INTO asset FROM public.lead_assets
      WHERE id = asset_id AND organization_id = org AND category = 'file' AND ready FOR UPDATE;
    IF asset.id IS NULL OR NOT private.can_edit_lead(asset.lead_id) THEN
      RAISE EXCEPTION 'Not permitted' USING ERRCODE = '42501';
    END IF;
    next_name := coalesce(btrim(_name), asset.name);
    next_direction := coalesce(_direction, asset.direction);
    IF next_name = asset.name AND next_direction = asset.direction THEN CONTINUE; END IF;
    UPDATE public.lead_assets SET name = next_name, direction = next_direction WHERE id = asset.id;
    PERFORM private.write_audit(org, 'file.updated', 'lead', asset.lead_id,
      jsonb_build_object('file_id', asset.id, 'name', asset.name, 'direction', asset.direction),
      jsonb_build_object('file_id', asset.id, 'name', next_name, 'direction', next_direction));
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.update_lead_documents(uuid[],text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_lead_documents(uuid[],text,text)
  TO authenticated, service_role;
