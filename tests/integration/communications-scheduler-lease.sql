BEGIN;
DO $$
DECLARE
  first_token uuid;
  replacement uuid;
BEGIN
  IF has_function_privilege('anon', 'public.comm_begin_scheduled_sync()', 'execute') OR
    has_function_privilege('authenticated', 'public.comm_begin_scheduled_sync()', 'execute') OR
    has_function_privilege('authenticated', 'public.comm_finish_scheduled_sync(uuid,integer)', 'execute') OR
    NOT has_function_privilege('service_role', 'public.comm_begin_scheduled_sync()', 'execute') OR
    NOT has_function_privilege('service_role', 'public.comm_finish_scheduled_sync(uuid,integer)', 'execute')
  THEN RAISE EXCEPTION 'Unexpected scheduler RPC permissions'; END IF;

  first_token := public.comm_begin_scheduled_sync();
  IF first_token IS NULL OR public.comm_begin_scheduled_sync() IS NOT NULL THEN
    RAISE EXCEPTION 'Concurrent scheduler claim was not rejected';
  END IF;
  UPDATE private.comm_scheduler_lease SET expires_at = clock_timestamp() - interval '1 second';
  replacement := public.comm_begin_scheduled_sync();
  IF replacement IS NULL OR replacement = first_token THEN
    RAISE EXCEPTION 'Expired lease did not recover';
  END IF;
  IF public.comm_finish_scheduled_sync(first_token, 0) OR public.comm_begin_scheduled_sync() IS NOT NULL THEN
    RAISE EXCEPTION 'Older worker cleared a replacement lease';
  END IF;
  IF NOT public.comm_finish_scheduled_sync(replacement, 2) THEN
    RAISE EXCEPTION 'Current worker failed to finish';
  END IF;
  IF (SELECT failures FROM private.comm_sync_runs) IS DISTINCT FROM 2 OR
    public.comm_begin_scheduled_sync() IS NULL THEN
    RAISE EXCEPTION 'Heartbeat or lease release missing';
  END IF;
END
$$;
ROLLBACK;
