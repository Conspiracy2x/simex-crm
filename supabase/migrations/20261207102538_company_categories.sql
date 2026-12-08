CREATE TABLE public.company_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK (name = btrim(name) AND length(name) BETWEEN 1 AND 80 AND lower(name) <> 'uncategorized'),
  icon text NOT NULL CHECK (icon IN ('factory','anvil','hard_hat','buildings','machinery','ship','truck',
    'landmark','lightning','bricks','warehouse','drafting','fuel','bridge','shirt','flask','sprout','antenna','building')),
  display_order integer NOT NULL DEFAULT 1000 CHECK (display_order BETWEEN 0 AND 9999),
  active boolean NOT NULL DEFAULT true,
  UNIQUE (organization_id, id)
);
CREATE UNIQUE INDEX company_categories_org_name ON public.company_categories (organization_id, lower(name));

ALTER TABLE public.company_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.company_categories TO authenticated;
GRANT UPDATE (name, icon, display_order, active) ON public.company_categories TO authenticated;
CREATE POLICY company_categories_read ON public.company_categories FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()));
CREATE POLICY company_categories_create ON public.company_categories FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()));
CREATE POLICY company_categories_manage ON public.company_categories FOR UPDATE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()))
  WITH CHECK (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()));

ALTER TABLE public.leads ADD COLUMN company_category_id uuid;
ALTER TABLE public.leads ADD CONSTRAINT leads_company_category_fk
  FOREIGN KEY (organization_id, company_category_id) REFERENCES public.company_categories (organization_id, id);

CREATE FUNCTION private.seed_company_categories(_organization uuid) RETURNS void
LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.company_categories (organization_id, name, icon, display_order)
  SELECT _organization, v.name, v.icon, v.position
  FROM (VALUES
    ('Steel Factory','factory',10), ('Iron & Metal','anvil',20), ('Construction','hard_hat',30),
    ('Real Estate','buildings',40), ('Manufacturing','machinery',50), ('Marine & Shipping','ship',60),
    ('Logistics & Transportation','truck',70), ('Government','landmark',80), ('Power & Energy','lightning',90),
    ('Cement & Building Materials','bricks',100), ('Trading & Suppliers','warehouse',110),
    ('Engineering & Consultancy','drafting',120), ('Oil & Gas','fuel',130), ('Infrastructure','bridge',140),
    ('Textile & Garments','shirt',150), ('Chemical & Industrial','flask',160), ('Agriculture','sprout',170),
    ('Telecommunications','antenna',180), ('Others','building',190)
  ) AS v(name, icon, position);
$$;

SELECT private.seed_company_categories(id) FROM public.organizations;

CREATE FUNCTION private.seed_new_org_company_categories() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.seed_company_categories(NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER seed_org_company_categories AFTER INSERT ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION private.seed_new_org_company_categories();

CREATE FUNCTION private.check_lead_company_category() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND ROW(OLD.organization_id, OLD.company_category_id)
    IS NOT DISTINCT FROM ROW(NEW.organization_id, NEW.company_category_id) THEN RETURN NEW; END IF;
  IF NEW.company_category_id IS NOT NULL THEN
    PERFORM FROM public.company_categories
      WHERE id = NEW.company_category_id AND organization_id = NEW.organization_id AND active
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Select an active company category in your organization' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leads_check_company_category BEFORE INSERT OR UPDATE OF company_category_id, organization_id
  ON public.leads FOR EACH ROW EXECUTE FUNCTION private.check_lead_company_category();

-- Reuse the committed lead audit event and snapshot category names so old entries survive renames.
DO $migration$
DECLARE
  audit_definition text := pg_get_functiondef('private.lead_after_write()'::regprocedure);
  log_definition text := pg_get_functiondef(
    'public.get_leads_log(text,date,date,uuid,text,uuid,text,text,text,boolean,integer,boolean)'::regprocedure
  );
  audit_anchor text := '  FOR _k IN SELECT jsonb_object_keys(_new) LOOP';
  audit_write text := $$    PERFORM private.write_audit(NEW.organization_id, 'lead.updated', 'lead', NEW.id, _o, _n);
  END IF;$$;
  category_only text := $$  ELSIF _n ? 'company_category' THEN
    PERFORM private.write_audit(NEW.organization_id, 'lead.updated', 'lead', NEW.id,
      jsonb_build_object('company_category', _o->'company_category'),
      jsonb_build_object('company_category', _n->'company_category'));
  END IF;$$;
  log_anchor text := $$'name','company_name','contact_person'$$;
BEGIN
  IF strpos(audit_definition, audit_anchor) = 0 OR strpos(audit_definition, audit_write) = 0 OR strpos(log_definition, log_anchor) = 0 THEN
    RAISE EXCEPTION 'Unexpected lead audit or Leads Log definition';
  END IF;
  audit_definition := replace(audit_definition, audit_anchor, $audit$
  _old := _old - 'company_category_id';
  _new := _new - 'company_category_id';
  IF NEW.company_category_id IS DISTINCT FROM OLD.company_category_id THEN
    _o := jsonb_build_object('company_category', coalesce(
      (SELECT c.name FROM public.company_categories c WHERE c.id = OLD.company_category_id), 'Uncategorized'));
    _n := jsonb_build_object('company_category', coalesce(
      (SELECT c.name FROM public.company_categories c WHERE c.id = NEW.company_category_id), 'Uncategorized'));
  END IF;
$audit$ || audit_anchor);
  EXECUTE replace(audit_definition, audit_write, left(audit_write, -length('  END IF;')) || category_only);
  EXECUTE replace(log_definition, log_anchor, $$'name','company_name','company_category','contact_person'$$);
END
$migration$;

-- Reuse the authenticated organization channel. Signals carry no lead, task or category data.
CREATE OR REPLACE FUNCTION private.ring_secured_projects() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous_org uuid;
  next_org uuid;
  topic_event text := 'access_changed';
BEGIN
  IF TG_TABLE_NAME IN ('company_categories', 'tasks') THEN
    topic_event := CASE WHEN TG_TABLE_NAME = 'tasks' THEN 'map_tasks_changed' ELSE 'categories_changed' END;
  ELSIF TG_TABLE_NAME = 'leads' AND TG_OP <> 'DELETE' THEN
    IF TG_OP = 'INSERT' THEN
      topic_event := 'changed';
    ELSIF ROW(OLD.owner_id, OLD.team_id, OLD.deleted_at, OLD.organization_id) IS NOT DISTINCT FROM
          ROW(NEW.owner_id, NEW.team_id, NEW.deleted_at, NEW.organization_id) THEN
      topic_event := 'changed';
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN previous_org := OLD.organization_id; END IF;
  IF TG_OP <> 'DELETE' THEN next_org := NEW.organization_id; END IF;
  IF next_org IS NOT NULL THEN
    PERFORM realtime.send('{}'::jsonb, topic_event, 'secured-projects:' || next_org::text, true);
  END IF;
  IF previous_org IS NOT NULL AND previous_org IS DISTINCT FROM next_org THEN
    PERFORM realtime.send('{}'::jsonb, topic_event, 'secured-projects:' || previous_org::text, true);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER leads_map_insert_refresh AFTER INSERT ON public.leads
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER categories_map_refresh AFTER INSERT OR UPDATE ON public.company_categories
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();
CREATE TRIGGER tasks_map_refresh AFTER INSERT OR UPDATE OR DELETE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();

REVOKE ALL ON FUNCTION private.seed_company_categories(uuid), private.seed_new_org_company_categories(),
  private.check_lead_company_category() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
