import { authEmailRedirect } from "@/lib/auth-email-redirect";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2, MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AuthLayout } from "@/components/crm/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const searchSchema = z.object({
  redirect: z.string().optional(),
  mode: z.enum(["login", "register"]).optional(),
});

export const Route = createFileRoute("/auth")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Sign in · SIMEX CRM" },
      { name: "description", content: "Sign in or request access to SIMEX CRM." },
      { property: "og:title", content: "Sign in · SIMEX CRM" },
      { property: "og:description", content: "Sign in or request access to SIMEX CRM." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function safePath(p: string | undefined) {
  if (!p) return "/map";
  try {
    const u = new URL(p, window.location.origin);
    if (u.origin !== window.location.origin) return "/map";
    return u.pathname + u.search || "/map";
  } catch {
    return "/map";
  }
}

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter your full name").max(120),
    email: z.string().trim().email("Enter a valid email"),
    password: z.string().min(8, "Use at least 8 characters").max(72),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, {
    message: "Passwords do not match",
    path: ["confirm"],
  });

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"login" | "register">(search.mode ?? "login");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function onLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email") ?? "").trim();
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password: String(fd.get("password") ?? ""),
    });
    setBusy(false);
    if (error) {
      if (error.code === "email_not_confirmed") setSentTo(email);
      else toast.error(error.message);
      return;
    }
    navigate({ to: safePath(search.redirect), replace: true });
  }

  async function onRegister(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const parsed = registerSchema.safeParse({
      fullName: fd.get("fullName"),
      email: fd.get("email"),
      password: fd.get("password"),
      confirm: fd.get("confirm"),
    });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) errs[String(i.path[0])] = i.message;
      setErrors(errs);
      return;
    }
    setErrors({});
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: authEmailRedirect("/pending"),
        data: { full_name: parsed.data.fullName },
      },
    });
    setBusy(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    if (data.session) {
      navigate({ to: "/pending", replace: true });
      return;
    }
    setSentTo(parsed.data.email);
  }

  async function resendVerification() {
    if (!sentTo || busy || cooldown) return;
    setCooldown(60);
    setBusy(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: sentTo,
      options: { emailRedirectTo: authEmailRedirect("/pending") },
    });
    setBusy(false);
    if (error) toast.error(error.message);
    else toast.success("Check your email for a new verification link.");
  }

  if (sentTo) {
    return (
      <AuthLayout
        title="Check your email"
        subtitle="One more step before an administrator can review your access."
      >
        <div className="rounded-xl border bg-card p-5">
          <MailCheck className="size-6 text-primary" />
          <p className="mt-3 text-sm">
            Open the verification link sent to{" "}
            <span className="font-medium wrap-anywhere">{sentTo}</span>. Once verified, your account
            will be ready for administrator review.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => void resendVerification()}
            disabled={busy || cooldown > 0}
          >
            {busy && <Loader2 className="animate-spin" />}{" "}
            {cooldown ? "Resend in " + cooldown + "s" : "Resend verification email"}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setSentTo(null);
              setTab("login");
            }}
          >
            Back to sign in
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={tab === "login" ? "Welcome back" : "Request access"}
      subtitle={
        tab === "login"
          ? "Sign in to open your map workspace."
          : "Register, verify your email, then wait for approval."
      }
    >
      <Tabs value={tab} onValueChange={(v) => setTab(v as "login" | "register")}>
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="login">Sign in</TabsTrigger>
          <TabsTrigger value="register">Register</TabsTrigger>
        </TabsList>
        <TabsContent value="login">
          <form onSubmit={onLogin} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input id="login-email" name="email" type="email" autoComplete="email" required />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="login-password">Password</Label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Sign in
            </Button>
          </form>
        </TabsContent>
        <TabsContent value="register">
          <form onSubmit={onRegister} className="mt-4 space-y-4" noValidate>
            <Field id="fullName" label="Full name" error={errors["fullName"]} autoComplete="name" />
            <Field
              id="email"
              label="Email"
              type="email"
              error={errors["email"]}
              autoComplete="email"
            />
            <Field
              id="password"
              label="Password"
              type="password"
              error={errors["password"]}
              autoComplete="new-password"
            />
            <Field
              id="confirm"
              label="Confirm password"
              type="password"
              error={errors["confirm"]}
              autoComplete="new-password"
            />
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} Create account
            </Button>
          </form>
        </TabsContent>
      </Tabs>
    </AuthLayout>
  );
}

function Field({
  id,
  label,
  type = "text",
  error,
  autoComplete,
}: {
  id: string;
  label: string;
  type?: string;
  error?: string | undefined;
  autoComplete?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={`reg-${id}`}>{label}</Label>
      <Input
        id={`reg-${id}`}
        name={id}
        type={type}
        autoComplete={autoComplete}
        aria-invalid={!!error}
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
