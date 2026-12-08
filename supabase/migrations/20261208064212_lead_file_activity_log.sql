SET LOCAL lock_timeout = '5s';
-- Reuse previously recorded file edits through the existing scoped Leads Log.
-- CREATE OR REPLACE retains the existing function owner and execution grants.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.get_leads_log(text,date,date,uuid,text,uuid,text,text,text,boolean,integer,boolean)'::regprocedure
  );
  previous text := $actions$'lead.transfer_approved','lead.transfer_rejected','file.uploaded','file.deleted',$actions$;
  updated text := $actions$'lead.transfer_approved','lead.transfer_rejected','file.uploaded','file.updated','file.deleted',$actions$;
BEGIN
  IF length(definition) - length(replace(definition, previous, '')) <> length(previous) THEN
    RAISE EXCEPTION 'Unexpected Leads Log action list. Review file activity before applying.';
  END IF;
  EXECUTE replace(definition, previous, updated);
END
$migration$;
