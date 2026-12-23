import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { resetConnectionMessage } from "@/lib/password-recovery";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    setProblem(undefined);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        setProblem(
          error.status === 429
            ? "Too many attempts. Wait a few minutes before requesting another link."
            : resetConnectionMessage,
        );
      } else {
        setSent(true);
      }
    } catch {
      setProblem(resetConnectionMessage);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthLayout
      title="Reset your password"
      subtitle="We'll email you a secure link to choose a new password."
    >
      {sent ? (
        <p className="rounded-xl border bg-card p-5 text-sm">
          If an account exists for that email, a reset link is on its way.
        </p>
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
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Send reset link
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
