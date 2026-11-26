import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { KV, RoleBadge, fmtDate } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useMe } from "@/hooks/use-me";
import { useTeamsMap } from "@/hooks/use-directory";
import { ACCOUNT_STATUS_LABEL, initials } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/profile")({
  head: () => ({
    meta: [
      { title: "My profile · SIMEX CRM" },
      { name: "description", content: "Your SIMEX CRM profile and password." },
      { property: "og:title", content: "My profile · SIMEX CRM" },
      { property: "og:description", content: "Your SIMEX CRM profile and password." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Profile,
});

function Profile() {
  const me = useMe();
  const qc = useQueryClient();
  const teams = useTeamsMap();
  const [name, setName] = useState(me.profile.full_name);
  const [phone, setPhone] = useState(me.profile.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwBusy, setPwBusy] = useState(false);

  async function save() {
    if (name.trim().length < 2) return void toast.error("Enter your full name");
    setBusy(true);
    const { error } = await supabase.from("profiles").update({ full_name: name.trim(), phone: phone.trim() || null }).eq("id", me.id);
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Profile saved");
    void qc.invalidateQueries({ queryKey: ["me"] });
    void qc.invalidateQueries({ queryKey: ["people"] });
  }
  async function changePw() {
    if (pw.next.length < 8) return void toast.error("Use at least 8 characters");
    if (pw.next !== pw.confirm) return void toast.error("Passwords do not match");
    setPwBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw.next, current_password: pw.current } as { password: string });
    setPwBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Password changed");
    setPw({ current: "", next: "", confirm: "" });
  }

  return (
    <div>
      <PageHeader title="My profile" />
      <PageBody className="grid max-w-4xl gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border bg-card p-5">
          <div className="flex items-center gap-3">
            <Avatar className="size-14 shrink-0">{me.profile.avatar_url && <AvatarImage src={me.profile.avatar_url} alt="" />}<AvatarFallback>{initials(me.profile.full_name)}</AvatarFallback></Avatar>
            <div className="min-w-0 break-words"><p className="font-semibold">{me.profile.full_name || me.email}</p><RoleBadge role={me.role} /></div>
          </div>
          <dl>
            <KV label="Email">{me.email}</KV>
            <KV label="Team">{teams.get(me.profile.primary_team_id ?? "")?.name ?? "—"}</KV>
            <KV label="Status">{ACCOUNT_STATUS_LABEL[me.profile.status]}</KV>
            <KV label="Joined">{fmtDate(me.profile.approved_at ?? me.profile.created_at)}</KV>
          </dl>
          <p className="text-xs text-muted-foreground">Your role and team are set by an administrator.</p>
          <div className="space-y-1.5"><Label className="text-xs">Full name</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-xs">Phone</Label><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <Button onClick={save} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save profile</Button>
        </div>
        <div className="h-fit space-y-4 rounded-xl border bg-card p-5">
          <p className="font-semibold">Change password</p>
          <div className="space-y-1.5"><Label className="text-xs">Current password</Label><Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs">New password</Label><Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs">Confirm new password</Label><Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></div>
          <Button onClick={changePw} disabled={pwBusy}>{pwBusy && <Loader2 className="animate-spin" />} Update password</Button>
        </div>
      </PageBody>
    </div>
  );
}
