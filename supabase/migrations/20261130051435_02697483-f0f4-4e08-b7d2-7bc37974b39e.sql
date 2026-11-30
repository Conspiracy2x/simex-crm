ALTER TYPE public.app_role RENAME VALUE 'owner' TO 'developer';
DO $migration$ DECLARE r record; d text; BEGIN
 FOR r IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='private' AND p.proname IN ('is_org_admin','is_owner','notify_admins','bootstrap_owner')) OR (n.nspname='public' AND p.proname IN ('approve_member','set_member_role','set_member_status')) LOOP
 d := pg_get_functiondef(r.oid); d := replace(d, '''owner''', '''developer'''); d := replace(replace(d,'Owner','Developer'),'owners and admins','developers and admins'); EXECUTE d;
 END LOOP;
END $migration$;
ALTER TABLE public.profiles ADD COLUMN gender text CHECK (gender IN ('female','male','other','prefer_not_to_say')), ADD COLUMN job_title text CHECK (length(job_title)<=120), ADD COLUMN avatar_path text, ADD COLUMN onboarding_completed_at timestamptz;
UPDATE public.profiles SET onboarding_completed_at=now() WHERE status='active';
ALTER TABLE public.organization_settings ADD COLUMN timezone text NOT NULL DEFAULT 'Asia/Dhaka', ADD COLUMN attendance_geofence_enabled boolean NOT NULL DEFAULT false, ADD COLUMN office_latitude double precision CHECK (office_latitude BETWEEN -90 AND 90), ADD COLUMN office_longitude double precision CHECK (office_longitude BETWEEN -180 AND 180), ADD COLUMN office_radius_m integer NOT NULL DEFAULT 200 CHECK (office_radius_m BETWEEN 10 AND 10000);
ALTER TABLE public.leads ADD COLUMN progress integer NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), ADD COLUMN progress_updated_by uuid REFERENCES public.profiles(id), ADD COLUMN progress_updated_at timestamptz;
CREATE FUNCTION public.set_lead_progress(_lead_id uuid,_progress integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); oldp integer; BEGIN
 IF _progress IS NULL OR _progress NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'Progress must be between 0 and 100'; END IF;
 IF NOT private.can_edit_lead(_lead_id) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 SELECT progress INTO oldp FROM public.leads WHERE id=_lead_id AND organization_id=o FOR UPDATE;
 UPDATE public.leads SET progress=_progress,progress_updated_by=auth.uid(),progress_updated_at=now() WHERE id=_lead_id AND organization_id=o;
 PERFORM private.write_audit(o,'lead.progress_updated','lead',_lead_id,jsonb_build_object('progress',oldp),jsonb_build_object('progress',_progress));
END $$;
CREATE FUNCTION private.protect_progress() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN IF current_user IN ('authenticated','anon') AND (NEW.progress IS DISTINCT FROM OLD.progress OR NEW.progress_updated_by IS DISTINCT FROM OLD.progress_updated_by OR NEW.progress_updated_at IS DISTINCT FROM OLD.progress_updated_at) THEN RAISE EXCEPTION 'Use progress action' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE TRIGGER leads_protect_progress BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION private.protect_progress();
CREATE TABLE public.personal_notes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),content text NOT NULL DEFAULT '' CHECK(length(content)<=50000),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT,INSERT,UPDATE,DELETE ON public.personal_notes TO authenticated; GRANT ALL ON public.personal_notes TO service_role;
ALTER TABLE public.personal_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_notes ON public.personal_notes FOR ALL TO authenticated USING(user_id=auth.uid() AND organization_id=private.current_org()) WITH CHECK(user_id=auth.uid() AND organization_id=private.current_org());
CREATE INDEX personal_notes_user_idx ON public.personal_notes(user_id,updated_at);
CREATE TRIGGER notes_updated BEFORE UPDATE ON public.personal_notes FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
CREATE TABLE public.lead_assets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id),lead_id uuid NOT NULL REFERENCES public.leads(id),name text NOT NULL CHECK(length(name) BETWEEN 1 AND 240),mime_type text NOT NULL CHECK(mime_type IN ('image/jpeg','image/png','image/webp','application/pdf','text/plain','text/csv','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 20971520),direction text NOT NULL CHECK(direction IN ('incoming','outgoing')),category text NOT NULL CHECK(category IN ('file','picture')),storage_path text NOT NULL UNIQUE,uploaded_by uuid NOT NULL REFERENCES public.profiles(id),ready boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(), CHECK(category<>'picture' OR mime_type IN ('image/jpeg','image/png','image/webp')));
GRANT SELECT ON public.lead_assets TO authenticated; GRANT ALL ON public.lead_assets TO service_role;
ALTER TABLE public.lead_assets ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_assets ON public.lead_assets FOR SELECT TO authenticated USING(organization_id=private.current_org() AND private.can_view_lead(lead_id));
CREATE INDEX lead_assets_lead_idx ON public.lead_assets(lead_id,created_at);
CREATE INDEX lead_assets_uploader_idx ON public.lead_assets(uploaded_by);
CREATE FUNCTION public.reserve_lead_asset(_lead_id uuid,_name text,_mime_type text,_size bigint,_direction text,_category text) RETURNS public.lead_assets LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); a public.lead_assets; i uuid:=gen_random_uuid(); BEGIN
 IF NOT private.can_edit_lead(_lead_id) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 INSERT INTO public.lead_assets(id,organization_id,lead_id,name,mime_type,size_bytes,direction,category,storage_path,uploaded_by) VALUES(i,o,_lead_id,_name,_mime_type,_size,_direction,_category,o::text||'/'||_lead_id::text||'/'||i::text,auth.uid()) RETURNING * INTO a; RETURN a;
END $$;
CREATE FUNCTION public.complete_lead_asset(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); a public.lead_assets; BEGIN
 SELECT * INTO a FROM public.lead_assets WHERE id=_id AND organization_id=o FOR UPDATE;
 IF a.id IS NULL OR a.uploaded_by<>auth.uid() OR NOT private.can_edit_lead(a.lead_id) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects s WHERE s.bucket_id='lead-assets' AND s.name=a.storage_path AND (s.metadata->>'size')::bigint=a.size_bytes AND s.metadata->>'mimetype'=a.mime_type) THEN RAISE EXCEPTION 'Upload missing or invalid'; END IF;
 UPDATE public.lead_assets SET ready=true WHERE id=_id;
 PERFORM private.write_audit(o,'file.uploaded','lead',a.lead_id,NULL,jsonb_build_object('file_id',a.id,'name',a.name,'direction',a.direction,'category',a.category));
END $$;
CREATE FUNCTION public.delete_lead_asset(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); a public.lead_assets; BEGIN
 SELECT * INTO a FROM public.lead_assets WHERE id=_id AND organization_id=o FOR UPDATE;
 IF a.id IS NULL OR NOT private.can_edit_lead(a.lead_id) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='lead-assets' AND name=a.storage_path) THEN RAISE EXCEPTION 'Remove stored file first'; END IF;
 DELETE FROM public.lead_assets WHERE id=_id;
 PERFORM private.write_audit(o,'file.deleted','lead',a.lead_id,jsonb_build_object('file_id',a.id,'name',a.name),NULL);
END $$;
CREATE POLICY assets_storage_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='lead-assets' AND EXISTS(SELECT 1 FROM public.lead_assets a WHERE a.storage_path=name AND a.organization_id=private.current_org() AND private.can_view_lead(a.lead_id)));
CREATE POLICY assets_storage_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='lead-assets' AND EXISTS(SELECT 1 FROM public.lead_assets a WHERE a.storage_path=name AND a.uploaded_by=auth.uid() AND NOT a.ready AND a.organization_id=private.current_org() AND private.can_edit_lead(a.lead_id)));
CREATE POLICY assets_storage_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='lead-assets' AND EXISTS(SELECT 1 FROM public.lead_assets a WHERE a.storage_path=name AND a.organization_id=private.current_org() AND private.can_edit_lead(a.lead_id)));
CREATE POLICY profile_picture_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='profile-pictures' AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id::text=(storage.foldername(name))[1] AND p.organization_id=private.current_org()));
CREATE POLICY profile_picture_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='profile-pictures' AND (storage.foldername(name))[1]=auth.uid()::text AND private.current_org() IS NOT NULL);
CREATE POLICY profile_picture_delete ON storage.objects FOR DELETE TO authenticated USING(bucket_id='profile-pictures' AND (storage.foldername(name))[1]=auth.uid()::text AND private.current_org() IS NOT NULL);
CREATE FUNCTION public.save_my_profile(_name text,_phone text DEFAULT NULL,_gender text DEFAULT NULL,_job_title text DEFAULT NULL,_avatar_path text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); BEGIN
 IF length(trim(_name)) NOT BETWEEN 2 AND 200 THEN RAISE EXCEPTION 'Enter your full name'; END IF;
 IF length(_phone)>50 THEN RAISE EXCEPTION 'Phone number too long'; END IF;
 IF _avatar_path IS NOT NULL AND (_avatar_path NOT LIKE auth.uid()::text||'/%' OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='profile-pictures' AND name=_avatar_path)) THEN RAISE EXCEPTION 'Invalid profile picture'; END IF;
 UPDATE public.profiles SET full_name=trim(_name),phone=nullif(trim(_phone),''),gender=nullif(_gender,''),job_title=nullif(trim(_job_title),''),avatar_path=_avatar_path,avatar_url=NULL,onboarding_completed_at=COALESCE(onboarding_completed_at,now()) WHERE id=auth.uid() AND organization_id=o;
END $$;
CREATE FUNCTION private.protect_setup() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN IF current_user IN ('authenticated','anon') AND (NEW.onboarding_completed_at IS DISTINCT FROM OLD.onboarding_completed_at OR NEW.avatar_path IS DISTINCT FROM OLD.avatar_path) THEN RAISE EXCEPTION 'Use profile save action' USING ERRCODE='42501'; END IF; RETURN NEW; END $$;
CREATE TRIGGER protect_profile_setup BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION private.protect_setup();
CREATE FUNCTION public.reset_member_onboarding(_user_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 UPDATE public.profiles SET onboarding_completed_at=NULL WHERE id=_user_id AND organization_id=o;
 PERFORM private.write_audit(o,'member.setup_reset','profile',_user_id,NULL,NULL);
END $$;
CREATE TABLE public.attendance_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL REFERENCES public.organizations(id),user_id uuid NOT NULL REFERENCES public.profiles(id),team_id uuid REFERENCES public.teams(id),checked_in_at timestamptz NOT NULL DEFAULT now(),checked_out_at timestamptz,check_in_latitude double precision,check_in_longitude double precision,check_out_latitude double precision,check_out_longitude double precision,created_at timestamptz NOT NULL DEFAULT now(), CHECK(checked_out_at IS NULL OR checked_out_at>=checked_in_at));
GRANT SELECT ON public.attendance_sessions TO authenticated; GRANT ALL ON public.attendance_sessions TO service_role;
ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_attendance ON public.attendance_sessions FOR SELECT TO authenticated USING(organization_id=private.current_org() AND (user_id=auth.uid() OR private.is_org_admin() OR private.manages_team(team_id)));
CREATE UNIQUE INDEX one_active_attendance ON public.attendance_sessions(user_id) WHERE checked_out_at IS NULL;
CREATE INDEX attendance_org_date_idx ON public.attendance_sessions(organization_id,checked_in_at);
CREATE INDEX attendance_team_idx ON public.attendance_sessions(team_id);
CREATE FUNCTION public.record_attendance(_action text,_latitude double precision DEFAULT NULL,_longitude double precision DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); s public.organization_settings; i uuid; t uuid; BEGIN
 IF _action NOT IN ('in','out') OR _action IS NULL THEN RAISE EXCEPTION 'Invalid attendance action'; END IF;
 IF (_latitude IS NULL)<>(_longitude IS NULL) OR (_latitude IS NOT NULL AND NOT (_latitude BETWEEN -90 AND 90 AND _longitude BETWEEN -180 AND 180)) THEN RAISE EXCEPTION 'Invalid coordinates'; END IF;
 PERFORM 1 FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
 SELECT * INTO s FROM public.organization_settings WHERE organization_id=o;
 IF s.attendance_geofence_enabled THEN
 IF _latitude IS NULL OR s.office_latitude IS NULL OR s.office_longitude IS NULL THEN RAISE EXCEPTION 'Office location verification requires your location'; END IF;
 IF extensions.ST_Distance(extensions.ST_SetSRID(extensions.ST_MakePoint(_longitude,_latitude),4326)::extensions.geography,extensions.ST_SetSRID(extensions.ST_MakePoint(s.office_longitude,s.office_latitude),4326)::extensions.geography)>s.office_radius_m THEN RAISE EXCEPTION 'You are outside the permitted office radius'; END IF;
 END IF;
 IF _action='in' THEN
 IF EXISTS(SELECT 1 FROM public.attendance_sessions WHERE user_id=auth.uid() AND checked_out_at IS NULL) THEN RAISE EXCEPTION 'Check out before checking in again'; END IF;
 SELECT primary_team_id INTO t FROM public.profiles WHERE id=auth.uid();
 INSERT INTO public.attendance_sessions(organization_id,user_id,team_id,check_in_latitude,check_in_longitude) VALUES(o,auth.uid(),t,_latitude,_longitude) RETURNING id INTO i;
 ELSE
 UPDATE public.attendance_sessions SET checked_out_at=clock_timestamp(),check_out_latitude=_latitude,check_out_longitude=_longitude WHERE user_id=auth.uid() AND checked_out_at IS NULL RETURNING id INTO i;
 IF i IS NULL THEN RAISE EXCEPTION 'No active attendance session'; END IF;
 END IF;
 PERFORM private.write_audit(o,'attendance.checked_'||_action,'attendance',i,NULL,jsonb_build_object('user_id',auth.uid())); RETURN i;
END $$;
CREATE FUNCTION public.save_attendance_settings(_timezone text,_enabled boolean,_latitude double precision DEFAULT NULL,_longitude double precision DEFAULT NULL,_radius integer DEFAULT 200) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ DECLARE o uuid:=private.require_active(); BEGIN
 IF NOT private.is_org_admin() THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=_timezone) THEN RAISE EXCEPTION 'Invalid timezone'; END IF;
 IF _enabled AND (_latitude IS NULL OR _longitude IS NULL) THEN RAISE EXCEPTION 'Set the office location'; END IF;
 UPDATE public.organization_settings SET timezone=_timezone,attendance_geofence_enabled=_enabled,office_latitude=_latitude,office_longitude=_longitude,office_radius_m=_radius WHERE organization_id=o;
END $$;
DO $$ DECLARE r record; BEGIN FOR r IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('set_lead_progress','reserve_lead_asset','complete_lead_asset','delete_lead_asset','save_my_profile','reset_member_onboarding','record_attendance','save_attendance_settings') LOOP EXECUTE 'REVOKE ALL ON FUNCTION '||r.signature||' FROM PUBLIC, anon'; EXECUTE 'GRANT EXECUTE ON FUNCTION '||r.signature||' TO authenticated, service_role'; END LOOP; END $$;