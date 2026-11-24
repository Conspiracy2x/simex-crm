
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

-- ============ ENUMS ============
CREATE TYPE public.account_status AS ENUM ('pending_verification','pending_approval','active','rejected','suspended','deactivated');
CREATE TYPE public.app_role AS ENUM ('owner','admin','manager','employee');
CREATE TYPE public.team_member_role AS ENUM ('manager','member');
CREATE TYPE public.lead_status AS ENUM ('new','contacted','qualified','site_visit_scheduled','site_visit_completed','proposal_sent','negotiation','on_hold','won','lost');
CREATE TYPE public.lead_priority AS ENUM ('low','normal','high','urgent');
CREATE TYPE public.lost_reason AS ENUM ('price','competitor','timing','budget','not_qualified','other');
CREATE TYPE public.transfer_reason AS ENUM ('workload','territory_reassignment','employee_unavailable','employee_departure','management_decision','other');
CREATE TYPE public.transfer_request_status AS ENUM ('pending','approved','rejected','cancelled');
CREATE TYPE public.collaborator_role AS ENUM ('viewer','contributor','editor');
CREATE TYPE public.activity_type AS ENUM ('call','meeting','visit','note','email','check_in','lead_created','lead_assignment','lead_transfer','status_change','collaborator_change');
CREATE TYPE public.task_status AS ENUM ('pending','in_progress','completed','cancelled');
CREATE TYPE public.task_kind AS ENUM ('manual','site_visit','on_hold_reminder');
CREATE TYPE public.territory_status AS ENUM ('active','inactive');
CREATE TYPE public.assignment_kind AS ENUM ('assignment','transfer','cross_team_transfer','offboarding');

-- ============ TABLES ============
CREATE TABLE public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.organization_settings (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  location_stale_minutes integer NOT NULL DEFAULT 15 CHECK (location_stale_minutes BETWEEN 1 AND 1440),
  location_update_seconds integer NOT NULL DEFAULT 60 CHECK (location_update_seconds BETWEEN 15 AND 3600),
  map_tile_url text NOT NULL DEFAULT 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  map_tile_attribution text NOT NULL DEFAULT '&copy; OpenStreetMap contributors',
  map_center_lat double precision NOT NULL DEFAULT 23.8103,
  map_center_lng double precision NOT NULL DEFAULT 90.4125,
  map_default_zoom integer NOT NULL DEFAULT 11 CHECK (map_default_zoom BETWEEN 1 AND 19),
  admins_can_grant_owner boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  full_name text NOT NULL DEFAULT '',
  email text NOT NULL,
  phone text,
  avatar_url text,
  status public.account_status NOT NULL DEFAULT 'pending_verification',
  primary_team_id uuid,
  email_verified_at timestamptz,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  rejection_reason text,
  location_sharing boolean NOT NULL DEFAULT false,
  last_active_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX profiles_org_status_idx ON public.profiles(organization_id, status);
CREATE INDEX profiles_primary_team_idx ON public.profiles(primary_team_id);

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  role public.app_role NOT NULL DEFAULT 'employee',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  description text,
  color text NOT NULL DEFAULT '#2563eb',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, name)
);

ALTER TABLE public.profiles ADD CONSTRAINT profiles_primary_team_fk FOREIGN KEY (primary_team_id) REFERENCES public.teams(id) ON DELETE SET NULL;

CREATE TABLE public.team_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  team_id uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.team_member_role NOT NULL DEFAULT 'member',
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, user_id)
);
CREATE UNIQUE INDEX team_memberships_one_primary ON public.team_memberships(user_id) WHERE is_primary;
CREATE INDEX team_memberships_user_idx ON public.team_memberships(user_id);

CREATE TABLE public.territories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  description text,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  boundary extensions.geometry(Polygon, 4326) NOT NULL,
  boundary_geojson jsonb NOT NULL,
  area_sq_km double precision,
  color text NOT NULL DEFAULT '#2563eb',
  status public.territory_status NOT NULL DEFAULT 'active',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX territories_boundary_gix ON public.territories USING gist (boundary);
CREATE INDEX territories_org_idx ON public.territories(organization_id, status);
CREATE INDEX territories_team_idx ON public.territories(team_id);
CREATE INDEX territories_assigned_idx ON public.territories(assigned_to);

CREATE TABLE public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  company_name text,
  contact_person text,
  phone text,
  phone_normalized text,
  email text,
  address text,
  latitude double precision CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
  location extensions.geometry(Point, 4326),
  source text,
  status public.lead_status NOT NULL DEFAULT 'new',
  priority public.lead_priority NOT NULL DEFAULT 'normal',
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_at timestamptz,
  territory_id uuid REFERENCES public.territories(id) ON DELETE SET NULL,
  next_follow_up_at timestamptz,
  follow_up_notified_for timestamptz,
  description text,
  project_type text,
  estimated_value numeric(16,2) CHECK (estimated_value IS NULL OR estimated_value >= 0),
  boq_status text,
  boq_notes text,
  lost_reason public.lost_reason,
  lost_notes text,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leads_coords_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT leads_lost_reason_required CHECK (status <> 'lost' OR lost_reason IS NOT NULL)
);
CREATE INDEX leads_org_status_idx ON public.leads(organization_id, status) WHERE deleted_at IS NULL;
CREATE INDEX leads_team_idx ON public.leads(team_id) WHERE deleted_at IS NULL;
CREATE INDEX leads_owner_idx ON public.leads(owner_id) WHERE deleted_at IS NULL;
CREATE INDEX leads_created_by_idx ON public.leads(created_by);
CREATE INDEX leads_territory_idx ON public.leads(territory_id);
CREATE INDEX leads_created_at_idx ON public.leads(created_at DESC);
CREATE INDEX leads_phone_norm_idx ON public.leads(organization_id, phone_normalized) WHERE deleted_at IS NULL;
CREATE INDEX leads_email_idx ON public.leads(organization_id, lower(email)) WHERE deleted_at IS NULL;
CREATE INDEX leads_location_gix ON public.leads USING gist (location);
CREATE INDEX leads_follow_up_idx ON public.leads(next_follow_up_at) WHERE deleted_at IS NULL;

CREATE TABLE public.lead_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  previous_owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  new_owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  previous_team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  new_team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  kind public.assignment_kind NOT NULL,
  reason public.transfer_reason,
  notes text,
  transfer_request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_assignments_lead_idx ON public.lead_assignments(lead_id, created_at DESC);

CREATE TABLE public.lead_transfer_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  from_owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  to_owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  from_team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  to_team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  is_cross_team boolean NOT NULL DEFAULT false,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason public.transfer_reason NOT NULL,
  notes text,
  status public.transfer_request_status NOT NULL DEFAULT 'pending',
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX lead_transfer_one_pending ON public.lead_transfer_requests(lead_id) WHERE status = 'pending';
CREATE INDEX lead_transfer_status_idx ON public.lead_transfer_requests(organization_id, status);

CREATE TABLE public.lead_collaborators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.collaborator_role NOT NULL DEFAULT 'viewer',
  added_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lead_id, user_id)
);
CREATE INDEX lead_collaborators_user_idx ON public.lead_collaborators(user_id);

CREATE TABLE public.lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  type public.activity_type NOT NULL,
  description text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL DEFAULT now(),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_activities_lead_idx ON public.lead_activities(lead_id, occurred_at DESC);
CREATE INDEX lead_activities_org_idx ON public.lead_activities(organization_id, occurred_at DESC);
CREATE INDEX lead_activities_user_idx ON public.lead_activities(user_id, occurred_at DESC);

CREATE TABLE public.lead_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  from_status public.lead_status,
  to_status public.lead_status NOT NULL,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  lost_reason public.lost_reason,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_status_history_lead_idx ON public.lead_status_history(lead_id, created_at DESC);

CREATE TABLE public.tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  lead_id uuid REFERENCES public.leads(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  priority public.lead_priority NOT NULL DEFAULT 'normal',
  due_at timestamptz,
  status public.task_status NOT NULL DEFAULT 'pending',
  kind public.task_kind NOT NULL DEFAULT 'manual',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at timestamptz,
  overdue_notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tasks_one_open_hold_reminder ON public.tasks(lead_id) WHERE kind = 'on_hold_reminder' AND status IN ('pending','in_progress');
CREATE INDEX tasks_assigned_idx ON public.tasks(assigned_to, status);
CREATE INDEX tasks_lead_idx ON public.tasks(lead_id);
CREATE INDEX tasks_org_due_idx ON public.tasks(organization_id, due_at) WHERE status IN ('pending','in_progress');

CREATE TABLE public.territory_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  territory_id uuid NOT NULL REFERENCES public.territories(id) ON DELETE CASCADE,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX territory_assignments_territory_idx ON public.territory_assignments(territory_id, created_at DESC);

CREATE TABLE public.employee_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_m double precision,
  is_sharing boolean NOT NULL DEFAULT true,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX employee_locations_user_idx ON public.employee_locations(user_id, recorded_at DESC);

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  entity_type text,
  entity_id uuid,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON public.notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON public.notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  old_values jsonb,
  new_values jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_org_idx ON public.audit_logs(organization_id, created_at DESC);
CREATE INDEX audit_logs_entity_idx ON public.audit_logs(entity_type, entity_id);

-- ============ GRANTS ============
GRANT SELECT, UPDATE ON public.organizations TO authenticated;
GRANT SELECT, UPDATE ON public.organization_settings TO authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT ON public.user_roles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.teams TO authenticated;
GRANT SELECT ON public.team_memberships TO authenticated;
GRANT SELECT ON public.territories TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.leads TO authenticated;
GRANT SELECT ON public.lead_assignments TO authenticated;
GRANT SELECT ON public.lead_transfer_requests TO authenticated;
GRANT SELECT ON public.lead_collaborators TO authenticated;
GRANT SELECT, INSERT ON public.lead_activities TO authenticated;
GRANT SELECT ON public.lead_status_history TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;
GRANT SELECT ON public.territory_assignments TO authenticated;
GRANT SELECT, INSERT ON public.employee_locations TO authenticated;
GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT SELECT ON public.audit_logs TO authenticated;
GRANT ALL ON public.organizations, public.organization_settings, public.profiles, public.user_roles, public.teams,
  public.team_memberships, public.territories, public.leads, public.lead_assignments, public.lead_transfer_requests,
  public.lead_collaborators, public.lead_activities, public.lead_status_history, public.tasks, public.territory_assignments,
  public.employee_locations, public.notifications, public.audit_logs TO service_role;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.territories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_transfer_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.territory_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============ PERMISSION HELPERS (private schema, not exposed) ============
CREATE FUNCTION private.current_org() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.organization_id FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active'
$$;

CREATE FUNCTION private.my_role() RETURNS public.app_role LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.role FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
  WHERE r.user_id = auth.uid() AND p.status = 'active'
$$;

CREATE FUNCTION private.is_org_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(private.my_role() IN ('owner','admin'), false)
$$;

CREATE FUNCTION private.is_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(private.my_role() = 'owner', false)
$$;

CREATE FUNCTION private.managed_team_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT tm.team_id FROM public.team_memberships tm
  JOIN public.user_roles r ON r.user_id = tm.user_id
  JOIN public.profiles p ON p.id = tm.user_id
  WHERE tm.user_id = auth.uid() AND tm.role = 'manager' AND r.role = 'manager' AND p.status = 'active'
$$;

CREATE FUNCTION private.manages_team(_team uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT _team IS NOT NULL AND EXISTS (SELECT 1 FROM private.managed_team_ids() t WHERE t = _team)
$$;

CREATE FUNCTION private.can_manage_team(_team uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.is_org_admin() OR private.manages_team(_team)
$$;

CREATE FUNCTION private.manages_user(_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles t
    WHERE t.id = _user AND t.primary_team_id IS NOT NULL
      AND t.primary_team_id IN (SELECT private.managed_team_ids())
  )
$$;

CREATE FUNCTION private.my_collaborations() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.lead_id FROM public.lead_collaborators c WHERE c.user_id = auth.uid()
$$;

-- Returns the caller's access level to a lead: admin, manager, owner, creator, editor, contributor, viewer or NULL
CREATE FUNCTION private.lead_access(_lead uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN private.is_org_admin() THEN 'admin'
    WHEN private.manages_team(l.team_id) THEN 'manager'
    WHEN l.owner_id = auth.uid() THEN 'owner'
    WHEN l.owner_id IS NULL AND l.created_by = auth.uid() THEN 'creator'
    ELSE (SELECT c.role::text FROM public.lead_collaborators c WHERE c.lead_id = l.id AND c.user_id = auth.uid())
  END
  FROM public.leads l
  WHERE l.id = _lead AND l.deleted_at IS NULL AND l.organization_id = private.current_org()
$$;

CREATE FUNCTION private.can_view_lead(_lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT private.lead_access(_lead) IS NOT NULL
$$;

CREATE FUNCTION private.can_edit_lead(_lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(private.lead_access(_lead) IN ('admin','manager','owner','creator','editor'), false)
$$;

CREATE FUNCTION private.can_contribute_lead(_lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(private.lead_access(_lead) IN ('admin','manager','owner','creator','editor','contributor'), false)
$$;

CREATE FUNCTION private.is_sharing_location() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.status = 'active' AND p.location_sharing)
$$;

CREATE FUNCTION private.territory_for_point(_org uuid, _pt extensions.geometry) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id FROM public.territories t
  WHERE _pt IS NOT NULL AND t.organization_id = _org AND t.status = 'active'
    AND extensions.ST_Contains(t.boundary, _pt)
  ORDER BY t.created_at
  LIMIT 1
$$;

-- ============ AUDIT & NOTIFY HELPERS ============
CREATE FUNCTION private.write_audit(_org uuid, _action text, _entity_type text, _entity_id uuid, _old jsonb, _new jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, old_values, new_values)
  VALUES (_org, auth.uid(), _action, _entity_type, _entity_id, _old, _new)
$$;

CREATE FUNCTION private.notify(_user uuid, _org uuid, _type text, _title text, _body text, _link text, _entity_type text, _entity_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _user IS NULL OR _user IS NOT DISTINCT FROM auth.uid() THEN RETURN; END IF;
  INSERT INTO public.notifications (organization_id, user_id, type, title, body, link, entity_type, entity_id)
  VALUES (_org, _user, _type, _title, _body, _link, _entity_type, _entity_id);
END $$;

CREATE FUNCTION private.notify_admins(_org uuid, _type text, _title text, _body text, _link text, _entity_type text, _entity_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _u uuid;
BEGIN
  FOR _u IN SELECT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
            WHERE r.organization_id = _org AND r.role IN ('owner','admin') AND p.status = 'active' LOOP
    PERFORM private.notify(_u, _org, _type, _title, _body, _link, _entity_type, _entity_id);
  END LOOP;
END $$;

CREATE FUNCTION private.notify_team_managers(_team uuid, _org uuid, _type text, _title text, _body text, _link text, _entity_type text, _entity_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _u uuid;
BEGIN
  FOR _u IN SELECT tm.user_id FROM public.team_memberships tm
            JOIN public.user_roles r ON r.user_id = tm.user_id
            JOIN public.profiles p ON p.id = tm.user_id
            WHERE tm.team_id = _team AND tm.role = 'manager' AND r.role = 'manager' AND p.status = 'active' LOOP
    PERFORM private.notify(_u, _org, _type, _title, _body, _link, _entity_type, _entity_id);
  END LOOP;
END $$;

-- ============ GENERIC TRIGGERS ============
CREATE FUNCTION private.set_updated_at() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE TRIGGER organizations_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER organization_settings_updated_at BEFORE UPDATE ON public.organization_settings FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER user_roles_updated_at BEFORE UPDATE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER teams_updated_at BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER territories_updated_at BEFORE UPDATE ON public.territories FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER lead_transfer_requests_updated_at BEFORE UPDATE ON public.lead_transfer_requests FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TRIGGER tasks_updated_at BEFORE UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

-- Keep profiles.primary_team_id in sync with the primary team membership
CREATE FUNCTION private.sync_primary_team() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP IN ('UPDATE','DELETE') AND OLD.is_primary THEN
    UPDATE public.profiles SET primary_team_id = NULL WHERE id = OLD.user_id AND primary_team_id = OLD.team_id;
  END IF;
  IF TG_OP IN ('INSERT','UPDATE') AND NEW.is_primary THEN
    UPDATE public.profiles SET primary_team_id = NEW.team_id WHERE id = NEW.user_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER team_memberships_sync_primary AFTER INSERT OR UPDATE OR DELETE ON public.team_memberships
  FOR EACH ROW EXECUTE FUNCTION private.sync_primary_team();

-- Profiles: users may only change their own name, phone, avatar, sharing flag and activity time
CREATE FUNCTION private.protect_profile() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.email IS DISTINCT FROM OLD.email OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.primary_team_id IS DISTINCT FROM OLD.primary_team_id OR NEW.email_verified_at IS DISTINCT FROM OLD.email_verified_at
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'These profile fields can only be changed by an administrator action' USING ERRCODE = '42501';
    END IF;
    IF (NEW.location_sharing IS DISTINCT FROM OLD.location_sharing OR NEW.last_active_at IS DISTINCT FROM OLD.last_active_at)
       AND NEW.id <> auth.uid() THEN
      RAISE EXCEPTION 'Only the employee can change their own location sharing' USING ERRCODE = '42501';
    END IF;
    IF NEW.location_sharing AND OLD.status <> 'active' THEN
      RAISE EXCEPTION 'Only active accounts can share location' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER profiles_protect BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.protect_profile();

-- Leads: normalise, compute map point and territory, enforce defaults for direct inserts
CREATE FUNCTION private.lead_before_write() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE _primary uuid;
BEGIN
  IF TG_OP = 'INSERT' AND current_user IN ('authenticated','anon') THEN
    NEW.organization_id := private.current_org();
    IF NEW.organization_id IS NULL THEN
      RAISE EXCEPTION 'Your account is not active' USING ERRCODE = '42501';
    END IF;
    NEW.created_by := auth.uid();
    NEW.status := 'new';
    NEW.owner_id := NULL;
    NEW.assigned_by := NULL;
    NEW.assigned_at := NULL;
    NEW.lost_reason := NULL;
    NEW.lost_notes := NULL;
    NEW.deleted_at := NULL;
    NEW.deleted_by := NULL;
    NEW.follow_up_notified_for := NULL;
    SELECT p.primary_team_id INTO _primary FROM public.profiles p WHERE p.id = auth.uid();
    IF NEW.team_id IS NULL OR NOT private.can_manage_team(NEW.team_id) THEN
      NEW.team_id := _primary;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND current_user IN ('authenticated','anon') THEN
    IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
       OR NEW.team_id IS DISTINCT FROM OLD.team_id OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
       OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at OR NEW.lost_reason IS DISTINCT FROM OLD.lost_reason
       OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.deleted_by IS DISTINCT FROM OLD.deleted_by
       OR NEW.territory_id IS DISTINCT FROM OLD.territory_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.follow_up_notified_for IS DISTINCT FROM OLD.follow_up_notified_for THEN
      RAISE EXCEPTION 'Ownership, team and status can only be changed through the dedicated lead actions' USING ERRCODE = '42501';
    END IF;
  END IF;

  NEW.name := trim(NEW.name);
  NEW.email := NULLIF(lower(trim(COALESCE(NEW.email, ''))), '');
  NEW.phone := NULLIF(trim(COALESCE(NEW.phone, '')), '');
  NEW.phone_normalized := NULLIF(regexp_replace(COALESCE(NEW.phone, ''), '[^0-9]', '', 'g'), '');

  IF TG_OP = 'INSERT' OR NEW.latitude IS DISTINCT FROM OLD.latitude OR NEW.longitude IS DISTINCT FROM OLD.longitude THEN
    IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN
      NEW.location := NULL;
    ELSE
      NEW.location := extensions.ST_SetSRID(extensions.ST_MakePoint(NEW.longitude, NEW.latitude), 4326);
    END IF;
    NEW.territory_id := private.territory_for_point(NEW.organization_id, NEW.location);
  END IF;

  IF NEW.status = 'on_hold' AND NEW.next_follow_up_at IS NULL THEN
    RAISE EXCEPTION 'A follow-up date is required while a lead is On Hold' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN NEW.updated_at := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER leads_before_write BEFORE INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.lead_before_write();

CREATE FUNCTION private.lead_after_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _old jsonb; _new jsonb; _k text; _ignored text[] := ARRAY['updated_at','territory_id','location','phone_normalized','follow_up_notified_for'];
  _o jsonb := '{}'::jsonb; _n jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.lead_activities (organization_id, lead_id, user_id, type, description)
    VALUES (NEW.organization_id, NEW.id, NEW.created_by, 'lead_created', 'Lead created');
    INSERT INTO public.lead_status_history (organization_id, lead_id, from_status, to_status, changed_by)
    VALUES (NEW.organization_id, NEW.id, NULL, NEW.status, NEW.created_by);
    PERFORM private.write_audit(NEW.organization_id, 'lead.created', 'lead', NEW.id, NULL,
      jsonb_build_object('name', NEW.name, 'team_id', NEW.team_id, 'latitude', NEW.latitude, 'longitude', NEW.longitude));
    RETURN NULL;
  END IF;

  _old := to_jsonb(OLD) - _ignored;
  _new := to_jsonb(NEW) - _ignored;
  FOR _k IN SELECT jsonb_object_keys(_new) LOOP
    IF _new -> _k IS DISTINCT FROM _old -> _k THEN
      _o := _o || jsonb_build_object(_k, _old -> _k);
      _n := _n || jsonb_build_object(_k, _new -> _k);
    END IF;
  END LOOP;
  IF _n <> '{}'::jsonb AND NOT (_n ? 'owner_id') AND NOT (_n ? 'status') AND NOT (_n ? 'deleted_at') THEN
    PERFORM private.write_audit(NEW.organization_id, 'lead.updated', 'lead', NEW.id, _o, _n);
  END IF;

  -- Keep the single On Hold reminder task aligned with the follow-up date
  IF NEW.status = 'on_hold' AND OLD.status = 'on_hold' AND NEW.next_follow_up_at IS DISTINCT FROM OLD.next_follow_up_at THEN
    UPDATE public.tasks SET due_at = NEW.next_follow_up_at, overdue_notified_at = NULL
    WHERE lead_id = NEW.id AND kind = 'on_hold_reminder' AND status IN ('pending','in_progress');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER leads_after_write AFTER INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.lead_after_write();

-- Activities: direct inserts are always attributed to the caller
CREATE FUNCTION private.activity_before_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    NEW.organization_id := private.current_org();
    NEW.user_id := auth.uid();
    NEW.created_at := now();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER lead_activities_before_insert BEFORE INSERT ON public.lead_activities FOR EACH ROW EXECUTE FUNCTION private.activity_before_insert();

-- Tasks: defaults, protection and notifications
CREATE FUNCTION private.task_before_write() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.organization_id := private.current_org();
      NEW.created_by := auth.uid();
      NEW.kind := 'manual';
      NEW.overdue_notified_at := NULL;
      IF NEW.assigned_to IS NULL THEN NEW.assigned_to := auth.uid(); END IF;
    ELSE
      IF NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.created_by IS DISTINCT FROM OLD.created_by
         OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.created_at IS DISTINCT FROM OLD.created_at
         OR NEW.overdue_notified_at IS DISTINCT FROM OLD.overdue_notified_at THEN
        RAISE EXCEPTION 'These task fields cannot be changed' USING ERRCODE = '42501';
      END IF;
      IF OLD.kind <> 'manual' AND NEW.lead_id IS DISTINCT FROM OLD.lead_id THEN
        RAISE EXCEPTION 'Workflow tasks cannot be moved to another lead' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  IF NEW.status = 'completed' AND (TG_OP = 'INSERT' OR OLD.status <> 'completed') THEN
    NEW.completed_at := now();
  ELSIF NEW.status <> 'completed' THEN
    NEW.completed_at := NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    NEW.overdue_notified_at := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tasks_before_write BEFORE INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION private.task_before_write();

CREATE FUNCTION private.task_after_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.assigned_to IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to) THEN
    PERFORM private.notify(NEW.assigned_to, NEW.organization_id, 'task_assigned', 'New task assigned: ' || NEW.title,
      CASE WHEN NEW.due_at IS NOT NULL THEN 'Due ' || to_char(NEW.due_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC' END,
      '/tasks', 'task', NEW.id);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER tasks_after_write AFTER INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION private.task_after_write();

-- Teams: defaults and audit
CREATE FUNCTION private.team_before_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    NEW.organization_id := private.current_org();
    NEW.created_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER teams_before_insert BEFORE INSERT ON public.teams FOR EACH ROW EXECUTE FUNCTION private.team_before_insert();

CREATE FUNCTION private.team_protect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND (NEW.organization_id IS DISTINCT FROM OLD.organization_id OR NEW.created_by IS DISTINCT FROM OLD.created_by) THEN
    RAISE EXCEPTION 'These team fields cannot be changed' USING ERRCODE = '42501';
  END IF;
  IF current_user IN ('authenticated','anon') AND NEW.is_active IS DISTINCT FROM OLD.is_active AND NOT private.is_org_admin() THEN
    RAISE EXCEPTION 'Only administrators can activate or deactivate teams' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER teams_protect BEFORE UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION private.team_protect();

CREATE FUNCTION private.team_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM private.write_audit(NEW.organization_id, 'team.created', 'team', NEW.id, NULL, to_jsonb(NEW));
  ELSE
    PERFORM private.write_audit(NEW.organization_id,
      CASE WHEN NEW.is_active IS DISTINCT FROM OLD.is_active AND NOT NEW.is_active THEN 'team.deactivated' ELSE 'team.updated' END,
      'team', NEW.id, to_jsonb(OLD), to_jsonb(NEW));
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER teams_audit AFTER INSERT OR UPDATE ON public.teams FOR EACH ROW EXECUTE FUNCTION private.team_audit();

-- Organization & settings audit
CREATE FUNCTION private.org_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.write_audit(
    CASE WHEN TG_TABLE_NAME = 'organizations' THEN NEW.id ELSE NEW.organization_id END,
    TG_TABLE_NAME || '.updated', TG_TABLE_NAME,
    CASE WHEN TG_TABLE_NAME = 'organizations' THEN NEW.id ELSE NEW.organization_id END,
    to_jsonb(OLD), to_jsonb(NEW));
  RETURN NULL;
END $$;
CREATE TRIGGER organizations_audit AFTER UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION private.org_audit();
CREATE TRIGGER organization_settings_audit AFTER UPDATE ON public.organization_settings FOR EACH ROW EXECUTE FUNCTION private.org_audit();

CREATE FUNCTION private.org_settings_protect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND NEW.admins_can_grant_owner IS DISTINCT FROM OLD.admins_can_grant_owner AND NOT private.is_owner() THEN
    RAISE EXCEPTION 'Only the Owner can change who may grant the Owner role' USING ERRCODE = '42501';
  END IF;
  IF NEW.organization_id IS DISTINCT FROM OLD.organization_id THEN
    RAISE EXCEPTION 'Organization cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER organization_settings_protect BEFORE UPDATE ON public.organization_settings FOR EACH ROW EXECUTE FUNCTION private.org_settings_protect();

-- Notifications: users may only mark as read
CREATE FUNCTION private.notification_protect() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') AND (
     NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.type IS DISTINCT FROM OLD.type OR NEW.title IS DISTINCT FROM OLD.title OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.link IS DISTINCT FROM OLD.link OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'Notifications can only be marked as read' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER notifications_protect BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION private.notification_protect();

-- Employee locations: always attributed to the caller
CREATE FUNCTION private.location_before_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    NEW.user_id := auth.uid();
    NEW.organization_id := private.current_org();
    NEW.recorded_at := now();
    NEW.is_sharing := true;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER employee_locations_before_insert BEFORE INSERT ON public.employee_locations FOR EACH ROW EXECUTE FUNCTION private.location_before_insert();

-- ============ AUTH LIFECYCLE ============
CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _org uuid; _status public.account_status; _name text;
BEGIN
  SELECT o.id INTO _org FROM public.organizations o ORDER BY o.created_at LIMIT 1;
  _status := CASE WHEN NEW.email_confirmed_at IS NOT NULL THEN 'pending_approval' ELSE 'pending_verification' END;
  _name := left(trim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), 120);
  INSERT INTO public.profiles (id, organization_id, full_name, email, status, email_verified_at)
  VALUES (NEW.id, _org, _name, lower(COALESCE(NEW.email, '')), _status, NEW.email_confirmed_at);
  INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, new_values)
  VALUES (_org, NEW.id, 'user.registered', 'profile', NEW.id, jsonb_build_object('email', NEW.email, 'full_name', _name));
  IF _status = 'pending_approval' THEN
    PERFORM private.notify_admins(_org, 'registration_pending', 'New registration awaiting approval',
      COALESCE(NULLIF(_name, ''), NEW.email), '/approvals', 'profile', NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE FUNCTION public.handle_user_email_confirmed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _p public.profiles;
BEGIN
  UPDATE public.profiles SET status = 'pending_approval', email_verified_at = NEW.email_confirmed_at
  WHERE id = NEW.id AND status = 'pending_verification'
  RETURNING * INTO _p;
  IF _p.id IS NOT NULL THEN
    INSERT INTO public.audit_logs (organization_id, actor_id, action, entity_type, entity_id, new_values)
    VALUES (_p.organization_id, NEW.id, 'user.email_verified', 'profile', NEW.id, jsonb_build_object('email', NEW.email));
    PERFORM private.notify_admins(_p.organization_id, 'registration_pending', 'New registration awaiting approval',
      COALESCE(NULLIF(_p.full_name, ''), _p.email), '/approvals', 'profile', NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_email_confirmed AFTER UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.handle_user_email_confirmed();

-- ============ RLS POLICIES ============
CREATE POLICY "Members read their organization" ON public.organizations FOR SELECT TO authenticated
  USING (id = (SELECT private.current_org()));
CREATE POLICY "Admins update their organization" ON public.organizations FOR UPDATE TO authenticated
  USING (id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()))
  WITH CHECK (id = (SELECT private.current_org()));

CREATE POLICY "Members read organization settings" ON public.organization_settings FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()));
CREATE POLICY "Admins update organization settings" ON public.organization_settings FOR UPDATE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()))
  WITH CHECK (organization_id = (SELECT private.current_org()));

CREATE POLICY "Users read own profile" ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));
CREATE POLICY "Active members read organization profiles" ON public.profiles FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org())
         AND (status IN ('active','suspended','deactivated') OR (SELECT private.is_org_admin())));
CREATE POLICY "Users update own profile" ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid())) WITH CHECK (id = (SELECT auth.uid()));
CREATE POLICY "Admins and managers edit member details" ON public.profiles FOR UPDATE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND ((SELECT private.is_org_admin()) OR private.manages_user(id)))
  WITH CHECK (organization_id = (SELECT private.current_org()));

CREATE POLICY "Users read own role" ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Active members read organization roles" ON public.user_roles FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()));

CREATE POLICY "Members read teams" ON public.teams FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()));
CREATE POLICY "Admins create teams" ON public.teams FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()));
CREATE POLICY "Admins and team managers update teams" ON public.teams FOR UPDATE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND private.can_manage_team(id))
  WITH CHECK (organization_id = (SELECT private.current_org()));

CREATE POLICY "Members read team memberships" ON public.team_memberships FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()));

CREATE POLICY "Scoped territory access" ON public.territories FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin())
    OR team_id IN (SELECT private.managed_team_ids())
    OR assigned_to = (SELECT auth.uid())
    OR (team_id IS NOT NULL AND team_id = (SELECT p.primary_team_id FROM public.profiles p WHERE p.id = (SELECT auth.uid())))
  ));

CREATE POLICY "Scoped lead access" ON public.leads FOR SELECT TO authenticated
  USING (deleted_at IS NULL AND organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin())
    OR team_id IN (SELECT private.managed_team_ids())
    OR owner_id = (SELECT auth.uid())
    OR (owner_id IS NULL AND created_by = (SELECT auth.uid()))
    OR id IN (SELECT private.my_collaborations())
  ));
CREATE POLICY "Active members create leads" ON public.leads FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND created_by = (SELECT auth.uid()));
CREATE POLICY "Authorized users edit leads" ON public.leads FOR UPDATE TO authenticated
  USING (deleted_at IS NULL AND organization_id = (SELECT private.current_org()) AND private.can_edit_lead(id))
  WITH CHECK (organization_id = (SELECT private.current_org()));

CREATE POLICY "Lead viewers read assignment history" ON public.lead_assignments FOR SELECT TO authenticated
  USING (private.can_view_lead(lead_id));
CREATE POLICY "Lead viewers read status history" ON public.lead_status_history FOR SELECT TO authenticated
  USING (private.can_view_lead(lead_id));
CREATE POLICY "Lead viewers read collaborators" ON public.lead_collaborators FOR SELECT TO authenticated
  USING (private.can_view_lead(lead_id));
CREATE POLICY "Lead viewers read activities" ON public.lead_activities FOR SELECT TO authenticated
  USING (private.can_view_lead(lead_id));
CREATE POLICY "Lead contributors add activities" ON public.lead_activities FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND user_id = (SELECT auth.uid())
    AND type IN ('call','meeting','visit','note','email','check_in')
    AND private.can_contribute_lead(lead_id));

CREATE POLICY "Involved users read transfer requests" ON public.lead_transfer_requests FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR requested_by = (SELECT auth.uid()) OR to_owner_id = (SELECT auth.uid())
    OR from_owner_id = (SELECT auth.uid()) OR private.manages_team(from_team_id) OR private.manages_team(to_team_id)
  ));

CREATE POLICY "Scoped task access" ON public.tasks FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR assigned_to = (SELECT auth.uid()) OR created_by = (SELECT auth.uid())
    OR private.manages_user(assigned_to) OR (lead_id IS NOT NULL AND private.can_view_lead(lead_id))
  ));
CREATE POLICY "Members create permitted tasks" ON public.tasks FOR INSERT TO authenticated
  WITH CHECK (organization_id = (SELECT private.current_org()) AND created_by = (SELECT auth.uid())
    AND (assigned_to = (SELECT auth.uid()) OR (SELECT private.is_org_admin()) OR private.manages_user(assigned_to))
    AND (lead_id IS NULL OR private.can_contribute_lead(lead_id)));
CREATE POLICY "Members update permitted tasks" ON public.tasks FOR UPDATE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR assigned_to = (SELECT auth.uid()) OR created_by = (SELECT auth.uid()) OR private.manages_user(assigned_to)))
  WITH CHECK (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR assigned_to = (SELECT auth.uid()) OR private.manages_user(assigned_to)));
CREATE POLICY "Creators and admins delete manual tasks" ON public.tasks FOR DELETE TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND kind = 'manual'
    AND ((SELECT private.is_org_admin()) OR created_by = (SELECT auth.uid())));

CREATE POLICY "Scoped territory assignment history" ON public.territory_assignments FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    (SELECT private.is_org_admin()) OR private.manages_team(team_id) OR assigned_to = (SELECT auth.uid())));

CREATE POLICY "Scoped location access" ON public.employee_locations FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (
    user_id = (SELECT auth.uid()) OR (SELECT private.is_org_admin()) OR private.manages_user(user_id)));
CREATE POLICY "Employees record own location while sharing" ON public.employee_locations FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND organization_id = (SELECT private.current_org()) AND (SELECT private.is_sharing_location()));

CREATE POLICY "Users read own notifications" ON public.notifications FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Users mark own notifications" ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "Admins read audit logs" ON public.audit_logs FOR SELECT TO authenticated
  USING (organization_id = (SELECT private.current_org()) AND (SELECT private.is_org_admin()));

-- ============ SEED ORGANIZATION ============
WITH o AS (INSERT INTO public.organizations (name) VALUES ('SIMEX') RETURNING id),
     s AS (INSERT INTO public.organization_settings (organization_id) SELECT id FROM o RETURNING organization_id)
INSERT INTO public.teams (organization_id, name, description)
SELECT organization_id, 'Head Office', 'Default team' FROM s;
