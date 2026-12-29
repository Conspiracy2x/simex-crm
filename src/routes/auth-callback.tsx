import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  passwordLinkClient,
  verifyRecoveryLink,
} from "@/integrations/supabase/password-link-client";
import { clearPasswordLinkUrl, resetConnectionMessage } from "@/lib/password-recovery";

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
  email_change: {
    title: "Confirm your new email",
    label: "Confirm Email Change",
    destination: "/auth",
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
    (type !== "email" && type !== "recovery" && type !== "invite" && type !== "email_change") ||
    !tokenHash ||
    !/^[a-zA-Z0-9_-]{16,256}$/.test(tokenHash)
  ) {
    return null;
  }
  return { type, tokenHash };
}

function AuthCallback() {
  const navigate = useNavigate();
  const [link] = useState(readEmailLink);
  const verifying = useRef(false);
  const [failure, setFailure] = useState<string>();
  useEffect(() => {
    clearPasswordLinkUrl();
    // A second email can reuse this document in a browser or installed app.
    const reopen = () => {
      if (window.location.pathname === "/auth-callback" && window.location.hash)
        window.location.reload();
    };
    window.addEventListener("hashchange", reopen);
    return () => window.removeEventListener("hashchange", reopen);
  }, []);
  const [status, setStatus] = useState<"ready" | "verifying" | "invalid" | "verified">(
    link ? "ready" : "invalid",
  );
  const action = link && actions[link.type];

  async function confirmEmailLink() {
    if (!link || !action || status !== "ready" || verifying.current) return;
    verifying.current = true;
    setStatus("verifying");

    // The email link is consumed only after the user presses the button.
    try {
      let result;
      if (link.type === "recovery") {
        result = await verifyRecoveryLink(link.tokenHash);
      } else {
        const client =
          link.type === "email" || link.type === "email_change" ? supabase : passwordLinkClient();
        const { data, error } = await client.auth.verifyOtp({
          token_hash: link.tokenHash,
          type: link.type,
        });
        result = { verified: !error && (!!data.session || link.type === "email_change"), error };
      }
      if (result.verified) {
        if (link.type === "email" || link.type === "email_change") setStatus("verified");
        else await navigate({ to: "/reset-password", replace: true });
        return;
      }
      if (result.error && (!result.error.status || result.error.status >= 500))
        setFailure(resetConnectionMessage);
    } catch {
      setFailure(resetConnectionMessage);
    }
    setStatus("invalid");
  }

  if (status === "verified" && link?.type === "email_change")
    return (
      <AuthLayout
        title="Confirmation received"
        subtitle="If you received links at both addresses, confirm both to finish the change."
      >
        <Button asChild className="w-full">
          <a href="/auth">Continue to sign in</a>
        </Button>
      </AuthLayout>
    );
  if (status === "verified") {
    return (
      <AuthLayout
        title="Email verified"
        subtitle="Your account still needs administrator approval before you can access the CRM."
      >
        <Button asChild className="w-full">
          <a href="/pending">Continue to account status</a>
        </Button>
      </AuthLayout>
    );
  }

  if (status === "invalid" || !action) {
    return (
      <AuthLayout title="This email link couldn’t be used">
        <p role="status" className="mb-5 text-sm text-muted-foreground">
          {failure ??
            "The link may be invalid, expired, or already used. You can request a new reset link, sign in to resend verification, or ask your administrator for a new invitation."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to="/auth">Back to sign in</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/forgot-password">Request New Reset Link</Link>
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
