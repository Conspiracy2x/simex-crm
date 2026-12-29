import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Eye, EyeOff, Loader2 } from "lucide-react";
import { passwordLinkClient } from "@/integrations/supabase/password-link-client";
import {
  clearPasswordLinkUrl,
  passwordValidation,
  readPasswordRedirect,
  resetConnectionMessage,
  resetLinkMessage,
} from "@/lib/password-recovery";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  headers: () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }),
  head: () => ({ meta: [{ title: "Choose a new password · SIMEX CRM" }] }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const [redirect] = useState(() =>
    readPasswordRedirect(window.location.search, window.location.hash),
  );
  const [code] = useState(() => new URLSearchParams(window.location.search).get("code"));
  const initialization = useRef<Promise<string | null> | null>(null);
  const submitting = useRef(false);
  const [state, setState] = useState<"loading" | "ready" | "invalid" | "success">("loading");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    clearPasswordLinkUrl();
    initialization.current ??= initializePasswordLink(redirect, code);
    let active = true;
    void initialization.current.then((failure) => {
      if (!active) return;
      setProblem(failure ?? undefined);
      setState(failure ? "invalid" : "ready");
    });
    return () => {
      active = false;
    };
  }, [redirect, code]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state !== "ready" || submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password") ?? "");
    const failure = passwordValidation(password, String(fields.get("confirm") ?? ""));
    setProblem(failure ?? undefined);
    if (failure) return;

    submitting.current = true;
    setBusy(true);
    try {
      const { auth } = passwordLinkClient();
      const { error } = await auth.updateUser({ password });
      if (error) {
        if (error.code === "weak_password" || error.name === "AuthWeakPasswordError")
          setProblem("Choose a stronger password. Use a longer password with a mix of characters.");
        else if (error.code === "same_password")
          setProblem("Choose a password that is different from your current one.");
        else if (
          error.status === 401 ||
          error.status === 403 ||
          error.name === "AuthSessionMissingError" ||
          error.code === "session_not_found"
        ) {
          setProblem(resetLinkMessage);
          setState("invalid");
        } else setProblem(resetConnectionMessage);
        return;
      }
      // Revoke only the temporary recovery session.
      await auth.signOut({ scope: "local" }).catch(() => undefined);
      setState("success");
      toast.success("Password updated. Sign in with your new password.");
      void navigate({ to: "/auth", replace: true });
    } catch {
      setProblem(resetConnectionMessage);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <AuthLayout title={state === "success" ? "Password updated" : "Choose a new password"}>
      {state === "loading" && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Checking your reset link…
        </p>
      )}
      {state === "invalid" && (
        <div className="space-y-4">
          <p role="alert" className="text-sm text-muted-foreground">
            {problem}
          </p>
          <Button asChild className="w-full">
            <Link to="/forgot-password">Request New Reset Link</Link>
          </Button>
        </div>
      )}
      {state === "success" && (
        <div className="space-y-4">
          <p role="status" className="flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-5 shrink-0 text-primary" />
            Sign in with your new password to continue.
          </p>
          <Button asChild className="w-full">
            <Link to="/auth">Back to sign in</Link>
          </Button>
        </div>
      )}
      {state === "ready" && (
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="password">New password</Label>
            <Input
              id="password"
              name="password"
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              maxLength={72}
              aria-describedby="password-requirements"
              required
            />
            <p id="password-requirements" className="text-xs text-muted-foreground">
              Use 8 to 72 characters. A longer password is harder to guess.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm">Confirm new password</Label>
            <Input
              id="confirm"
              name="confirm"
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              maxLength={72}
              required
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="px-0"
            onClick={() => setVisible((previous) => !previous)}
          >
            {visible ? <EyeOff /> : <Eye />} {visible ? "Hide passwords" : "Show passwords"}
          </Button>
          {problem && (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}{" "}
            {busy ? "Resetting password…" : "Reset Password"}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

async function initializePasswordLink(
  redirect: ReturnType<typeof readPasswordRedirect>,
  code: string | null,
) {
  if (redirect.kind === "invalid") return resetLinkMessage;

  try {
    const { auth } = passwordLinkClient();
    if (redirect.kind === "code") {
      if (!code) return resetLinkMessage;
      let recovery = false;
      const {
        data: { subscription },
      } = auth.onAuthStateChange((event) => {
        if (event === "PASSWORD_RECOVERY") recovery = true;
      });
      const result = await auth
        .exchangeCodeForSession(code)
        .finally(() => subscription.unsubscribe());
      if (result.data.session && recovery) return null;
      if (result.data.session) await auth.signOut({ scope: "local" });
      return "This code-based link can’t be resumed here. Request a new SIMEX CRM reset link.";
    }
    const { data, error } =
      redirect.kind === "legacy"
        ? await auth.setSession({
            access_token: redirect.access_token,
            refresh_token: redirect.refresh_token,
          })
        : await auth.getSession();
    if (
      error &&
      ((!error.status && error.name === "AuthRetryableFetchError") || (error.status ?? 0) >= 500)
    )
      return resetConnectionMessage;
    return !error && data.session ? null : resetLinkMessage;
  } catch {
    return resetConnectionMessage;
  }
}
