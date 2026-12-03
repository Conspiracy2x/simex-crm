import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, MailWarning, ShieldX, RefreshCw, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { meQueryOptions } from "@/hooks/use-me";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { useEffect } from "react";

export const Route = createFileRoute("/_authenticated/pending")({
  head: () => ({
    meta: [
      { title: "Account pending · SIMEX CRM" },
      {
        name: "description",
        content: "Your SIMEX CRM account is awaiting verification or approval.",
      },
      { property: "og:title", content: "Account pending · SIMEX CRM" },
      {
        property: "og:description",
        content: "Your SIMEX CRM account is awaiting verification or approval.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Pending,
});

function Pending() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { data: me, refetch, isFetching, isPending } = useQuery(meQueryOptions);
  const status = me?.profile.status;

  useEffect(() => {
    if (status === "active") navigate({ to: "/map", replace: true });
  }, [status, navigate]);

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  const content =
    isPending || status === "active"
      ? {
          icon: Loader2,
          title: "Checking your account",
          body: "Retrieving your SIMEX CRM account status.",
        }
      : !status
        ? {
            icon: MailWarning,
            title: "Account status unavailable",
            body: "Select Check again to reload your account status.",
          }
        : status === "pending_verification"
          ? {
              icon: MailWarning,
              title: "Verify your email",
              body: "Open the verification link we emailed you. After that, an administrator will review your registration.",
            }
          : status === "rejected"
            ? {
                icon: ShieldX,
                title: "Registration not approved",
                body:
                  me?.profile.rejection_reason ||
                  "An administrator declined this registration. Contact your manager if you think this is a mistake.",
              }
            : status === "suspended" || status === "deactivated"
              ? {
                  icon: ShieldX,
                  title: `Account ${status}`,
                  body: "Your access to SIMEX CRM is currently disabled. Contact an administrator.",
                }
              : {
                  icon: Clock,
                  title: "Awaiting approval",
                  body: "Your email is verified. An administrator will assign your role and team shortly.",
                };
  const Icon = content.icon;

  return (
    <AuthLayout title={content.title}>
      <div className="rounded-xl border bg-card p-5">
        <Icon className={isPending ? "size-6 animate-spin text-primary" : "size-6 text-primary"} />
        <p className="mt-3 text-sm text-muted-foreground">{content.body}</p>
        {me?.email && <p className="mt-4 text-xs text-muted-foreground">Signed in as {me.email}</p>}
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw className={isFetching ? "animate-spin" : ""} /> Check again
        </Button>
        <Button variant="ghost" onClick={signOut}>
          Sign out
        </Button>
      </div>
    </AuthLayout>
  );
}
