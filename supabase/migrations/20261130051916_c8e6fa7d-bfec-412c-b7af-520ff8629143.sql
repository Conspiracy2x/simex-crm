DO $$ DECLARE d text; BEGIN SELECT pg_get_functiondef('private.lead_before_write()'::regprocedure) INTO d; d:=replace(d,'NEW.territory_id := private.territory_for_point(NEW.organization_id, NEW.location);','-- Territory is computed by a restricted trigger after these guards.'); EXECUTE d; END $$;
CREATE FUNCTION private.label_lead_territory() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF auth.uid() IS NOT NULL AND NEW.organization_id IS DISTINCT FROM private.current_org() THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 IF TG_OP='INSERT' OR NEW.latitude IS DISTINCT FROM OLD.latitude OR NEW.longitude IS DISTINCT FROM OLD.longitude THEN NEW.territory_id:=private.territory_for_point(NEW.organization_id,NEW.location); END IF; RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.label_lead_territory() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER leads_location_after_guard BEFORE INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.label_lead_territory();
CREATE OR REPLACE FUNCTION private.protect_progress() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF current_user IN ('authenticated','anon') THEN
 IF TG_OP='INSERT' THEN NEW.progress:=0; NEW.progress_updated_by:=NULL; NEW.progress_updated_at:=NULL;
 ELSIF NEW.progress IS DISTINCT FROM OLD.progress OR NEW.progress_updated_by IS DISTINCT FROM OLD.progress_updated_by OR NEW.progress_updated_at IS DISTINCT FROM OLD.progress_updated_at THEN RAISE EXCEPTION 'Use progress action' USING ERRCODE='42501'; END IF;
 END IF; RETURN NEW; END $$;
DROP TRIGGER leads_protect_progress ON public.leads;
CREATE TRIGGER leads_protect_progress BEFORE INSERT OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.protect_progress();
CREATE FUNCTION private.protect_attendance_settings() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF current_user IN ('authenticated','anon') AND (NEW.timezone IS DISTINCT FROM OLD.timezone OR NEW.attendance_geofence_enabled IS DISTINCT FROM OLD.attendance_geofence_enabled OR NEW.office_latitude IS DISTINCT FROM OLD.office_latitude OR NEW.office_longitude IS DISTINCT FROM OLD.office_longitude OR NEW.office_radius_m IS DISTINCT FROM OLD.office_radius_m) THEN RAISE EXCEPTION 'Use attendance settings action' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE TRIGGER settings_protect_attendance BEFORE UPDATE ON public.organization_settings FOR EACH ROW EXECUTE FUNCTION private.protect_attendance_settings();
CREATE INDEX leads_progress_updater_idx ON public.leads(progress_updated_by);
CREATE INDEX personal_notes_org_idx ON public.personal_notes(organization_id);
CREATE INDEX lead_assets_org_idx ON public.lead_assets(organization_id);
COMMENT ON FUNCTION public.set_lead_progress(uuid,integer) IS 'Authenticated API entrypoint: requires active organization and edit permission; audited progress only.';
COMMENT ON FUNCTION public.reserve_lead_asset(uuid,text,text,bigint,text,text) IS 'Authenticated API entrypoint: active organization and lead edit permission; schema validates type and size.';
COMMENT ON FUNCTION public.complete_lead_asset(uuid) IS 'Authenticated API entrypoint: uploader and lead edit permission; verifies stored upload.';
COMMENT ON FUNCTION public.delete_lead_asset(uuid) IS 'Authenticated API entrypoint: lead edit permission and scoped organization; audit preserved.';
COMMENT ON FUNCTION public.record_attendance(text,double precision,double precision) IS 'Authenticated API entrypoint: own active membership only; row lock, server timestamps, optional geofence.';
COMMENT ON FUNCTION public.save_my_profile(text,text,text,text,text) IS 'Authenticated API entrypoint: own active profile only; no role or team fields.';
COMMENT ON FUNCTION public.reset_member_onboarding(uuid) IS 'Authenticated API entrypoint: active organization administrator only.';
COMMENT ON FUNCTION public.save_attendance_settings(text,boolean,double precision,double precision,integer) IS 'Authenticated API entrypoint: active organization administrator only.';