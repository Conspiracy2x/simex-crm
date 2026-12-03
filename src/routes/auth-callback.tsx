import { createFileRoute, Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth-callback")({
  ssr: false,
  headers: () => ({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  }),
  head: () => ({ meta: [{ title: "Secure email link · SIMEX CRM" }] }),
  component: AuthCallback,
});

const actions = {
  email: {
    title: "Verify your email address",
    label: "Verify Email Address",
    destination: "/pending",
  },
  recovery: {
    title: "Reset your SIMEX CRM password",
    label: "Continue to Password Reset",
    destination: "/reset-password",
  },
  invite: {
    title: "Accept your SIMEX CRM invitation",
    label: "Accept Invitation",
    destination: "/reset-password",
  },
} as const;

function readEmailLink(): { type: keyof typeof actions; tokenHash: string } | null {
  // The fragment keeps the one-time token out of the app's HTTP requests and server logs.
  const params = new URLSearchParams(window.location.hash.slice(1));
  const type = params.get("type");
  const tokenHash = params.get("token_hash");
  if (
    (type !== "email" && type !== "recovery" && type !== "invite") ||
    !tokenHash ||
    !/^[a-zA-Z0-9_-]{16,256}$/.test(tokenHash)
  ) {
    return null;
  }
  return { type, tokenHash };
}

function AuthCallback() {
  const [link] = useState(readEmailLink);
  const [status, setStatus] = useState<"ready" | "verifying" | "invalid">(
    link ? "ready" : "invalid",
  );
  const action = link && actions[link.type];

  async function confirmEmailLink() {
    if (!link || !action || status !== "ready") return;
    setStatus("verifying");
    window.history.replaceState(window.history.state, "", window.location.pathname);

    // The email link is consumed only after the user presses the button.
    try {
      const { data, error } = await supabase.auth.verifyOtp({
        token_hash: link.tokenHash,
        type: link.type,
      });
      if (!error && data.session) {
        // Start with a fresh app cache in case this link switched the signed-in account.
        window.location.replace(action.destination);
        return;
      }
    } catch {
      // Keep provider errors and token details out of the UI.
    }
    setStatus("invalid");
  }

  if (status === "invalid" || !action) {
    return (
      <AuthLayout title="This email link couldn’t be used">
        <p role="status" className="mb-5 text-sm text-muted-foreground">
          The link may have expired or already been used. Sign in to request a new verification
          email, request a new password reset, or ask your administrator for a fresh invitation.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to="/auth">Back to sign in</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/forgot-password">Request password reset</Link>
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={action.title} subtitle="Continue to use the secure link from your email.">
      <Button
        type="button"
        className="w-full"
        disabled={status === "verifying"}
        onClick={() => void confirmEmailLink()}
      >
        {status === "verifying" && <Loader2 className="animate-spin" />}
        {action.label}
      </Button>
    </AuthLayout>
  );
}
