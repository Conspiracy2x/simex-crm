import { authEmailRedirect, getRecoveryRetryAt } from "@/lib/auth-email-redirect";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { resetConnectionMessage } from "@/lib/password-recovery";
import { Loader2 } from "lucide-react";
import { passwordLinkClient } from "@/integrations/supabase/password-link-client";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [
      { title: "Reset password · SIMEX CRM" },
      { name: "description", content: "Get a link to reset your SIMEX CRM password." },
      { property: "og:title", content: "Reset password · SIMEX CRM" },
      { property: "og:description", content: "Get a link to reset your SIMEX CRM password." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ForgotPassword,
});

function ForgotPassword() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string>();
  const submitting = useRef(false);
  const [retryAt, setRetryAt] = useState(getRecoveryRetryAt);
  const [now, setNow] = useState(Date.now);
  const seconds = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds, retryAt]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting.current || getRecoveryRetryAt()) return;
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    submitting.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const { error } = await passwordLinkClient().auth.resetPasswordForEmail(email, {
        redirectTo: authEmailRedirect("/reset-password"),
      });
      if (!error || error.code === "user_not_found") {
        setRetryAt(getRecoveryRetryAt() ?? Date.now() + 60000);
        setNow(Date.now());
        setSent(true);
      } else if (error.status === 429 || error.code === "over_email_send_rate_limit") {
        setRetryAt(getRecoveryRetryAt());
        setNow(Date.now());
        setProblem("Too many attempts. Wait before requesting another link.");
      } else {
        setProblem(resetConnectionMessage);
      }
    } catch {
      setProblem(resetConnectionMessage);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <AuthLayout
      title="Reset your password"
      subtitle="We'll email you a secure link to choose a new password."
    >
      {sent ? (
        <>
          <p className="rounded-xl border bg-card p-5 text-sm">
            If an account exists for that email, a reset link is on its way.
          </p>
          <Button
            variant="outline"
            className="mt-3 w-full"
            disabled={seconds > 0}
            onClick={() => setSent(false)}
          >
            {seconds ? "Request another link in " + seconds + "s" : "Request another link"}
          </Button>
        </>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy || seconds > 0}>
            {busy && <Loader2 className="animate-spin" />}
            {seconds > 0 ? `Try again in ${seconds}s` : "Send reset link"}
          </Button>
        </form>
      )}
      <Link
        to="/auth"
        className="mt-6 inline-block text-sm font-medium text-primary hover:underline"
      >
        Back to sign in
      </Link>
    </AuthLayout>
  );
}
