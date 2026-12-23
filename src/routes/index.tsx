import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { passwordRecoveryDestination } from "@/lib/password-recovery";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SIMEX CRM" },
      {
        name: "description",
        content: "Manage leads, territories, field teams and follow-ups on one interactive map.",
      },
      { property: "og:title", content: "SIMEX CRM" },
      {
        property: "og:description",
        content: "Manage leads, territories, field teams and follow-ups on one interactive map.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session && !passwordRecoveryDestination(window.location))
        navigate({ to: "/map", replace: true });
    });
  }, [navigate]);
  return (
    <AuthLayout
      title="SIMEX CRM"
      subtitle="SIMEX CRM is the internal workspace for SIMEX sales, site and management teams."
    >
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button asChild className="flex-1">
          <Link to="/auth">Sign in</Link>
        </Button>
        <Button asChild variant="outline" className="flex-1">
          <Link to="/auth" search={{ mode: "register" }}>
            Request access
          </Link>
        </Button>
      </div>
    </AuthLayout>
  );
}
