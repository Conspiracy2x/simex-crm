import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useSecuredProjectsRealtime } from "@/hooks/use-secured-projects";
import { meQueryOptions, useMe } from "@/hooks/use-me";
import { AppShell } from "@/components/crm/app-shell";

export const Route = createFileRoute("/_authenticated/_app")({
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQueryOptions);
    if (!me || me.profile.status !== "active") throw redirect({ to: "/pending" });
    return { me };
  },
  component: AuthenticatedApp,
});
function AuthenticatedApp() {
  const me = useMe();
  useSecuredProjectsRealtime(me.profile.organization_id);
  if (!me.isActive) return <a href="/pending">Account inactive · Check status</a>;
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
