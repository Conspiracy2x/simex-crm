-- Keep historical events in the timeline, but count only leads with a current secured value.
DO $migration$
DECLARE
  definition text := pg_get_functiondef(
    'public.get_leads_log(text,date,date,uuid,text,uuid,text,text,text,boolean,integer,boolean)'::regprocedure
  );
  previous text := $previous$WHERE actions && ARRAY['lead.project_locked','lead.project_relocked','lead.project_automatically_locked']$previous$;
  updated text := $updated$WHERE actions && ARRAY['lead.project_locked','lead.project_relocked','lead.project_automatically_locked']
      AND EXISTS (
        SELECT 1 FROM public.leads current_lead
        WHERE current_lead.id = filtered.lead_id AND current_lead.organization_id = org
          AND current_lead.deleted_at IS NULL AND current_lead.locked_in_value IS NOT NULL
      )$updated$;
BEGIN
  IF length(definition) - length(replace(definition, previous, '')) <> length(previous) THEN
    RAISE EXCEPTION 'Unexpected Leads Log definition. Review the active lock-in counter before applying.';
  END IF;
  EXECUTE replace(definition, previous, updated);
END
$migration$;
