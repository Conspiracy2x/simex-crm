import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Mail, MessageCircle, PlugZap, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMe } from "@/hooks/use-me";
import { errMsg } from "@/lib/crm";
import {
  connectMailbox, connectWhatsApp, configuredWhatsAppNumbers, refreshCommunications, requestWhatsAppHistory, updateMailboxSignature,
} from "@/lib/communications.functions";
import { commAccountsOptions, workspaceAccessOptions, type CommAccount } from "@/lib/comm/data";
import { ErrorState, Loading, TimeAgo } from "@/components/crm/common";
import { NotificationPrefsCard, TemplatesCard } from "./settings-extra";
import { WorkspaceManagement } from "./workspace-management";

export const DEFAULT_MAIL_SERVER = { host: "premium149.web-hosting.com", imapPort: 993, smtpPort: 465 };
const MAIL_PROVIDERS: { id: string; label: string; host?: string; smtpHost?: string; smtpPort?: number }[] = [
  { id: "hosting", label: `Website hosting mailbox (${DEFAULT_MAIL_SERVER.host})`, host: DEFAULT_MAIL_SERVER.host, smtpPort: 465 },
  { id: "gmail", label: "Gmail / Google Workspace", host: "imap.gmail.com", smtpHost: "smtp.gmail.com", smtpPort: 465 },
  { id: "other", label: "Other IMAP/SMTP server" },
];

function StatusPill({ a }: { a: CommAccount }) {
  if (a.status === "connected" && a.sync_status !== "error")
    return <Badge className="gap-1 bg-primary/15 text-primary hover:bg-primary/15"><CheckCircle2 className="size-3" /> Connected</Badge>;
  if (a.status === "disconnected") return <Badge variant="outline">Disconnected</Badge>;
  return <Badge variant="destructive" className="gap-1"><TriangleAlert className="size-3" /> Needs attention</Badge>;
}

function Disconnect({ a, label }: { a: CommAccount; label: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  async function go() {
    if (disconnecting) return;
    setDisconnecting(true);
    try {
      const { error } = await supabase.rpc("comm_disconnect_account", { _account: a.id });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["comm"] });
      setOpen(false);
      toast.success(`${label} disconnected from the CRM`);
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setDisconnecting(false);
    }
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Unplug /> Disconnect</Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Existing conversations stay in the CRM. Replies are blocked until it is connected again.
              {a.channel === "whatsapp" && " This disconnects the CRM only; the provider connection stays active. Incoming deliveries can be recovered after reconnection."}
              {a.channel === "email" && " The stored mailbox password is deleted."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={disconnecting} onClick={(event) => { event.preventDefault(); void go(); }}>
              {disconnecting && <Loader2 className="animate-spin" />} Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function CommunicationSettings() {
  const me = useMe();
  const qc = useQueryClient();
  const access = useQuery(workspaceAccessOptions);
  const { data: accounts = [], isLoading, error } = useQuery({ ...commAccountsOptions, enabled: me.isOwner && !!access.data });
  const wa = accounts.find((a) => a.channel === "whatsapp" && a.status !== "disconnected");
  const companyBox = accounts.find((a) => a.channel === "email" && !a.owner_id && a.status !== "disconnected");
  const inactiveAccounts = accounts.filter((a) => !a.owner_id && a.status === "disconnected");
  const [switchMailbox, setSwitchMailbox] = useState(false);
  const connectWa = useServerFn(connectWhatsApp);
  const history = useServerFn(requestWhatsAppHistory);
  const loadNumbers = useServerFn(configuredWhatsAppNumbers);
  const [phone, setPhone] = useState("");
  const numbers = useQuery({
    queryKey: ["comm", "provider-numbers"],
    enabled: me.isOwner && !!access.data,
    retry: false,
    staleTime: 60_000,
    queryFn: () => loadNumbers(),
  });
  const [busy, setBusy] = useState<string | null>(null);

  const lastEvent = useQuery({
    queryKey: ["comm", "webhook-health"],
    enabled: me.isOwner && !!access.data,
    queryFn: async () => {
      const [{ data: last }, { count: pending }] = await Promise.all([
        supabase.from("whatsapp_webhook_events").select("received_at, event").order("received_at", { ascending: false }).limit(1).maybeSingle(),
        supabase.from("whatsapp_webhook_events").select("id", { count: "exact", head: true }).is("processed_at", null),
      ]);
      return { last, pending: pending ?? 0 };
    },
  });

  async function run(key: string, fn: () => Promise<{ ok: boolean; error?: string; info?: string }>, success: string) {
    setBusy(key);
    try {
      const r = await fn();
      if (!r.ok) throw new Error(r.error);
      await qc.invalidateQueries({ queryKey: ["comm"] });
      toast.success(r.info ?? success);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  }

  if (access.isPending) return <Loading />;
  if (access.error || error) return <ErrorState error={access.error ?? error} />;
  if (!access.data) return <p>Company communications require the workspace database update.</p>;
  if (!me.isOwner) return <NotificationPrefsCard />;

  const waSettings = (wa?.settings ?? {}) as Record<string, unknown>;
  const waConnectedAt = typeof waSettings["connected_at"] === "string" ? waSettings["connected_at"] : null;
  const selectedPhone = phone || (typeof waSettings["phone_number_id"] === "string" ? waSettings["phone_number_id"] : numbers.data?.[0]?.id) || "";
  const differentPhone = !!wa && !!phone && phone !== waSettings["phone_number_id"];
  const connect = () => connectWa({ data: selectedPhone && numbers.data?.length ? { phoneId: selectedPhone } : {} });
  const historyOpen = waConnectedAt ? Date.now() - Date.parse(waConnectedAt) < 24 * 3600_000 : false;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><MessageCircle className="size-5 text-primary" /> WhatsApp Business</CardTitle>
          <CardDescription>One business number for the organization. The Developer connects it. Employee access is managed separately.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!!numbers.data?.length && <Select value={selectedPhone} onValueChange={setPhone}>
            <SelectTrigger className="w-full" aria-label="Configured WhatsApp number"><SelectValue placeholder="Choose a number" /></SelectTrigger>
            <SelectContent>{numbers.data.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent>
          </Select>}
          {isLoading ? <Loader2 className="size-4 animate-spin" /> : wa ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill a={wa} />
                <span className="font-medium">{wa.display_name}</span>
                <span className="text-muted-foreground">+{wa.address}</span>
              </div>
              {wa.last_error && <p className="rounded-md bg-destructive/10 p-2 text-destructive">{wa.last_error}</p>}
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
                <dt className="text-muted-foreground">Also on the phone app</dt><dd>{waSettings["is_on_biz_app"] ? "Yes — messages sent from the phone appear here too" : "No"}</dd>
                <dt className="text-muted-foreground">Quality rating</dt><dd>{String(waSettings["quality_rating"] ?? "—")}</dd>
                {me.isOwner && (
                  <>
                    <dt className="text-muted-foreground">Last delivery received</dt>
                    <dd>{lastEvent.data?.last ? <TimeAgo date={lastEvent.data.last.received_at} /> : "None yet"}</dd>
                    <dt className="text-muted-foreground">Waiting to retry</dt><dd>{lastEvent.data?.pending ?? 0}</dd>
                  </>
                )}
              </dl>
              {me.isOwner && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant={wa.status === "disconnected" ? "default" : "outline"} disabled={busy !== null} onClick={() => run("wa", connect, differentPhone ? "WhatsApp number switched" : "WhatsApp details refreshed")}>
                    {busy === "wa" ? <Loader2 className="animate-spin" /> : wa.status === "disconnected" ? <PlugZap /> : <RefreshCw />} {differentPhone ? "Switch WhatsApp number" : "Refresh details"}
                  </Button>
                  {wa.status !== "disconnected" && !!waSettings["is_on_biz_app"] && (
                    <Button size="sm" variant="outline" disabled={busy === "hist" || !historyOpen}
                      title={historyOpen ? undefined : "WhatsApp only allows this within 24 hours of connecting the number"}
                      onClick={() => run("hist", () => history(), "History import requested")}>
                      {busy === "hist" && <Loader2 className="animate-spin" />} Import past chats
                    </Button>
                  )}
                  {wa.status !== "disconnected" && <Disconnect a={wa} label="WhatsApp" />}
                </div>
              )}
            </>
          ) : me.isOwner ? (
            <div className="space-y-3">
              <p>Connect the WhatsApp Business number configured for this CRM environment to send and receive messages.</p>
              <Button disabled={busy === "wa"} onClick={() => run("wa", connect, "WhatsApp connected")}>
                {busy === "wa" ? <Loader2 className="animate-spin" /> : <PlugZap />} Connect WhatsApp
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">WhatsApp isn't connected yet. Ask the Developer to connect it.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Mail className="size-5" /> Company mailbox</CardTitle>
          <CardDescription>Employees use the company sender through their CRM account. A switch preserves the previous mailbox history.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {companyBox ? <MailboxStatus key={companyBox.id} a={companyBox} /> : <MailboxForm existing={undefined} />}
          {companyBox && <Button size="sm" variant="outline" onClick={() => setSwitchMailbox((value) => !value)}>
            {switchMailbox ? "Cancel switch" : "Switch company mailbox"}
          </Button>}
          {companyBox && switchMailbox && <MailboxForm existing={undefined} onConnected={() => setSwitchMailbox(false)} />}
        </CardContent>
      </Card>

      <NotificationPrefsCard />

      {me.isOwner && wa && wa.status !== "disconnected" && <TemplatesCard />}

      <WorkspaceManagement />
      {inactiveAccounts.length > 0 && <Card className="xl:col-span-2">
        <CardHeader><CardTitle>Previous company accounts</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {inactiveAccounts.map((account) => <div key={account.id} className="flex items-center gap-2">
            <StatusPill a={account} /><span>{account.display_name} · {account.address}</span>
          </div>)}
        </CardContent>
      </Card>}

      <Card className="xl:col-span-2">
        <CardHeader><CardTitle>Setup notes</CardTitle></CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p><strong className="text-foreground">WhatsApp:</strong> incoming messages reach the CRM through the configured WhatsApp webhook. Ask a Developer to check the provider setup if messages do not arrive. Replies are free within 24 hours of the customer's last message; after that, or for a first message, use a template approved in WhatsApp Manager (approval can take up to 48 hours). Marketing templates are charged by Meta.</p>
          <p><strong className="text-foreground">Email:</strong> mailboxes on your hosting (for example {DEFAULT_MAIL_SERVER.host}) connect with the mailbox address and password. Gmail and Google Workspace connect with an app password (Google Account → Security → App passwords). Microsoft 365 and Outlook.com no longer allow password sign-in for mail apps, so they can't be connected yet. Incoming mail is checked while Communications is open (every 2 minutes) and when you press refresh; sent mail is also copied to your Sent folder.</p>
          <p>Passwords and API keys are stored encrypted on the server and are never shown in the browser.</p>
        </CardContent>
      </Card>
    </div>
  );
}

function MailboxStatus({ a }: { a: CommAccount }) {
  const qc = useQueryClient();
  const refresh = useServerFn(refreshCommunications);
  const saveSig = useServerFn(updateMailboxSignature);
  const s = (a.settings ?? {}) as Record<string, unknown>;
  const [sig, setSig] = useState(String(s["signature"] ?? ""));
  const [busy, setBusy] = useState(false);
  const [reconnect, setReconnect] = useState(false);
  async function sync() {
    setBusy(true);
    try {
      const r = await refresh({ data: { mail: true } });
      await qc.invalidateQueries({ queryKey: ["comm"] });
      if (r.errors.length) toast.error(r.errors.join("\n"));
      else toast.success(r.imported ? `${r.imported} new emails` : "Mailbox is up to date");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2"><StatusPill a={a} /><span className="font-medium">{a.address}</span></div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Server</dt><dd className="break-words">{String(s["imap_host"])} (IMAP {String(s["imap_port"])}, SMTP {String(s["smtp_port"])})</dd>
        <dt className="text-muted-foreground">Last sync</dt><dd><TimeAgo date={a.last_synced_at} />{a.sync_status === "syncing" ? " �� syncing…" : ""}</dd>
        <dt className="text-muted-foreground">Sent folder</dt><dd>{String(s["sent_folder"] ?? "Not found yet")}</dd>
      </dl>
      {a.last_error && <p className="rounded-md bg-destructive/10 p-2 text-destructive">{a.last_error}</p>}
      {(a.status === "error" || a.sync_status === "error") && (
        reconnect ? <div className="rounded-md border p-3"><MailboxForm existing={a} /></div>
          : <Button size="sm" onClick={() => setReconnect(true)}>Re-enter mailbox password</Button>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="mb-sig">Signature</Label>
        <Textarea id="mb-sig" value={sig} onChange={(e) => setSig(e.target.value)} rows={3} maxLength={2000} />
        <div>
          <Button size="sm" variant="outline" onClick={async () => {
            const r = await saveSig({ data: { accountId: a.id, signature: sig } });
            if (!r.ok) toast.error(r.error); else { toast.success("Signature saved"); await qc.invalidateQueries({ queryKey: ["comm"] }); }
          }}>Save signature</Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={sync} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync now</Button>
        <Disconnect a={a} label="this mailbox" />
      </div>
    </>
  );
}

function MailboxForm({ existing, onConnected }: { existing: CommAccount | undefined; onConnected?: () => void }) {
  const qc = useQueryClient();
  const connect = useServerFn(connectMailbox);
  const prev = (existing?.settings ?? {}) as Record<string, unknown>;
  const [f, setF] = useState({
    address: existing?.address ?? "",
    displayName: existing?.display_name ?? "SIMEX",
    username: String(prev["username"] ?? existing?.address ?? ""),
    password: "",
    imapHost: String(prev["imap_host"] ?? DEFAULT_MAIL_SERVER.host),
    imapPort: String(prev["imap_port"] ?? DEFAULT_MAIL_SERVER.imapPort),
    smtpHost: String(prev["smtp_host"] ?? DEFAULT_MAIL_SERVER.host),
    smtpPort: String(prev["smtp_port"] ?? DEFAULT_MAIL_SERVER.smtpPort),
    signature: String(prev["signature"] ?? ""),
  });
  const [provider, setProvider] = useState(() => MAIL_PROVIDERS.find((p) => p.host === String(prev["imap_host"] ?? DEFAULT_MAIL_SERVER.host))?.id ?? "other");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!usernameTouched) setF((x) => ({ ...x, username: x.address }));
  }, [f.address, usernameTouched]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await connect({
        data: {
          address: f.address.trim().toLowerCase(), displayName: f.displayName.trim(), username: f.username.trim(), password: f.password,
          imapHost: f.imapHost.trim(), imapPort: Number(f.imapPort), smtpHost: f.smtpHost.trim(), smtpPort: Number(f.smtpPort), signature: f.signature,
        },
      });
      if (!r.ok) throw new Error(r.error);
      setF((x) => ({ ...x, password: "" }));
      await qc.invalidateQueries({ queryKey: ["comm"] });
      toast.success(r.info ?? "Mailbox connected");
      onConnected?.();
    } catch (err) {
      toast.error(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3" data-testid="mailbox-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5"><Label htmlFor="mb-address">Work email</Label><Input id="mb-address" type="email" required value={f.address} onChange={set("address")} /></div>
        <div className="grid gap-1.5"><Label htmlFor="mb-name">Sender name</Label><Input id="mb-name" required value={f.displayName} onChange={set("displayName")} /></div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="mb-provider">Email provider</Label>
        <Select value={provider} onValueChange={(v) => {
          setProvider(v);
          const p = MAIL_PROVIDERS.find((x) => x.id === v);
          if (p?.host) setF((x) => ({ ...x, imapHost: p.host!, smtpHost: p.smtpHost ?? p.host!, imapPort: "993", smtpPort: String(p.smtpPort) }));
          if (v === "other") setAdvanced(true);
        }}>
          <SelectTrigger id="mb-provider"><SelectValue /></SelectTrigger>
          <SelectContent>
            {MAIL_PROVIDERS.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {provider === "gmail" && <p className="text-xs text-muted-foreground">Use a Google app password, not your normal password. Turn on 2-Step Verification first.</p>}
      </div>
      <div className="grid gap-1.5"><Label htmlFor="mb-pass">{provider === "gmail" ? "App password" : "Mailbox password"}</Label><Input id="mb-pass" type="password" required autoComplete="current-password" value={f.password} onChange={set("password")} /></div>
      <button type="button" className="justify-self-start text-xs text-muted-foreground underline" onClick={() => setAdvanced((v) => !v)}>
        {advanced ? "Hide server settings" : `Server settings (${f.imapHost})`}
      </button>
      {advanced && (
        <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="mb-user">Sign-in name</Label><Input id="mb-user" value={f.username} onChange={(e) => { setUsernameTouched(true); set("username")(e); }} /></div>
          <div className="grid gap-1.5"><Label htmlFor="mb-imap">Incoming (IMAP) server</Label><Input id="mb-imap" value={f.imapHost} onChange={set("imapHost")} /></div>
          <div className="grid gap-1.5"><Label htmlFor="mb-imap-port">IMAP port (SSL)</Label><Input id="mb-imap-port" inputMode="numeric" value={f.imapPort} onChange={set("imapPort")} /></div>
          <div className="grid gap-1.5"><Label htmlFor="mb-smtp">Outgoing (SMTP) server</Label><Input id="mb-smtp" value={f.smtpHost} onChange={set("smtpHost")} /></div>
          <div className="grid gap-1.5"><Label htmlFor="mb-smtp-port">SMTP port</Label><Input id="mb-smtp-port" inputMode="numeric" value={f.smtpPort} onChange={set("smtpPort")} /></div>
        </div>
      )}
      <div className="grid gap-1.5"><Label htmlFor="mb-signature">Signature (optional)</Label><Textarea id="mb-signature" rows={3} value={f.signature} onChange={set("signature")} /></div>
      <div><Button type="submit" disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <PlugZap />} Connect mailbox</Button></div>
      <p className="text-xs text-muted-foreground">The CRM checks the sign-in before saving. The last 30 days of mail are imported first.</p>
    </form>
  );
}
