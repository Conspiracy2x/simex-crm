-- A cross-instance lease protects scheduled invocations while preserving the previous heartbeat.
CREATE TABLE private.comm_scheduler_lease (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  token uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE private.comm_scheduler_lease ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.comm_scheduler_lease FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.comm_begin_scheduled_sync() RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO private.comm_scheduler_lease AS lease (token, expires_at)
  VALUES (pg_catalog.gen_random_uuid(), pg_catalog.clock_timestamp() + interval '15 minutes')
  ON CONFLICT (singleton) DO UPDATE SET token = EXCLUDED.token, expires_at = EXCLUDED.expires_at
    WHERE lease.expires_at <= pg_catalog.clock_timestamp()
  RETURNING token
$$;

CREATE FUNCTION public.comm_finish_scheduled_sync(_token uuid, _failures integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM private.comm_scheduler_lease
  WHERE singleton AND token = _token;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM public.comm_record_sync_run(_failures);
  RETURN true;
END
$$;
REVOKE ALL ON FUNCTION public.comm_begin_scheduled_sync(), public.comm_finish_scheduled_sync(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comm_begin_scheduled_sync(), public.comm_finish_scheduled_sync(uuid, integer)
  TO service_role;
