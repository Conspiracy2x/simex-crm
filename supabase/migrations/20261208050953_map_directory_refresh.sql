-- The existing private organization channel publishes an empty access_changed signal
-- and the client refetches under RLS. Keep it independent of the Communications scheduler.
CREATE TRIGGER map_team_directory_refresh
  AFTER INSERT OR DELETE OR UPDATE OF is_active, name, color ON public.teams
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();

CREATE TRIGGER map_profile_directory_lifecycle_refresh
  AFTER INSERT OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.ring_secured_projects();

-- The existing profiles trigger already handles status and organization changes.
CREATE TRIGGER map_profile_directory_details_refresh
  AFTER UPDATE OF full_name, avatar_path, avatar_url, primary_team_id ON public.profiles
  FOR EACH ROW
  WHEN (
    OLD.status IS NOT DISTINCT FROM NEW.status
    AND OLD.organization_id IS NOT DISTINCT FROM NEW.organization_id
    AND (OLD.full_name, OLD.avatar_path, OLD.avatar_url, OLD.primary_team_id)
      IS DISTINCT FROM (NEW.full_name, NEW.avatar_path, NEW.avatar_url, NEW.primary_team_id)
  )
  EXECUTE FUNCTION private.ring_secured_projects();
