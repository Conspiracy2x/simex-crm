-- Add missing default visit purposes without updating, unarchiving or deleting any existing option.
-- Existing workflow-option RLS, admin RPC, unique index and historical saved labels remain unchanged.
CREATE FUNCTION private.crm_seed_expanded_visit_purposes(_org uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO public.crm_dropdown_options (organization_id,kind,label,position)
  SELECT _org,'visit_purpose',label,position FROM (VALUES
    ('Client introduction',200),
    ('New business opportunity',210),
    ('Relationship building',220),
    ('Project inquiry',230),
    ('Market research',240),
    ('Sales discussion',250),
    ('Product presentation',260),
    ('Product demonstration',270),
    ('Quotation discussion',280),
    ('Price negotiation',290),
    ('Order confirmation',300),
    ('Project discussion',310),
    ('Site inspection',320),
    ('Site measurement',330),
    ('Technical discussion',340),
    ('Project feasibility',350),
    ('Project progress review',360),
    ('Tender discussion',370),
    ('BOQ collection',380),
    ('BOQ clarification',390),
    ('Bid submission',400),
    ('Tender follow-up',410),
    ('Material requirement discussion',420),
    ('Delivery coordination',430),
    ('Material inspection',440),
    ('Sample submission',450),
    ('Stock availability discussion',460),
    ('General follow-up',470),
    ('Quotation follow-up',480),
    ('Order follow-up',490),
    ('Project follow-up',500),
    ('Decision follow-up',510),
    ('Customer feedback',520),
    ('Complaint resolution',530),
    ('Technical support',540),
    ('Quality inspection',550),
    ('After-sales service',560),
    ('Document collection',570),
    ('Document submission',580),
    ('Contract discussion',590),
    ('Contract signing',600),
    ('Client meeting',610),
    ('Courtesy visit',620),
    ('Management meeting',630),
    ('Other',640)
  ) AS defaults(label,position)
  ON CONFLICT DO NOTHING
$$;
REVOKE ALL ON FUNCTION private.crm_seed_expanded_visit_purposes(uuid) FROM PUBLIC,anon,authenticated;
SELECT private.crm_seed_expanded_visit_purposes(id) FROM public.organizations;

-- Extend the already-installed organization seed trigger, retaining its signature and privileges.
CREATE OR REPLACE FUNCTION private.crm_seed_dropdown_options_after_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM private.crm_seed_dropdown_options(NEW.id);
  PERFORM private.crm_seed_expanded_visit_purposes(NEW.id);
  RETURN NEW;
END $$;
