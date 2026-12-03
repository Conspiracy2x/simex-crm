import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  CheckCircle2,
  Loader2,
  Mail,
  MessageCircle,
  PlugZap,
  RefreshCw,
  TriangleAlert,
  Unplug,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMe } from "@/hooks/use-me";
import { errMsg } from "@/lib/crm";
import {
  connectMailbox,
  connectWhatsApp,
  refreshCommunications,
  requestWhatsAppHistory,
  updateMailboxSignature,
} from "@/lib/communications.functions";
import { commAccountsOptions, workspaceAccessOptions, type CommAccount } from "@/lib/comm/data";
import { ErrorState, Loading, TimeAgo } from "@/components/crm/common";
import { NotificationPrefsCard, TemplatesCard } from "./settings-extra";
import { CommunicationsReadiness } from "./readiness";
import { mailboxSyncLabel } from "@/lib/comm/rules";
import { workspaceRpc } from "@/lib/comm/managed";
import { WorkspaceManagement } from "./workspace-management";

export const DEFAULT_MAIL_SERVER = {
  host: "premium149.web-hosting.com",
  imapPort: 993,
  smtpPort: 465,
};
const MAIL_PROVIDERS: {
  id: string;
  label: string;
  host?: string;
  smtpHost?: string;
  smtpPort?: number;
}[] = [
  {
    id: "hosting",
    label: `Website hosting mailbox (${DEFAULT_MAIL_SERVER.host})`,
    host: DEFAULT_MAIL_SERVER.host,
    smtpPort: 465,
  },
  {
    id: "gmail",
    label: "Gmail / Google Workspace",
    host: "imap.gmail.com",
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
  },
  { id: "other", label: "Other IMAP/SMTP server" },
];

function StatusPill({ a }: { a: CommAccount }) {
  if (a.status === "connected" && a.sync_status !== "error")
    return (
      <Badge className="gap-1 bg-primary/15 text-primary hover:bg-primary/15">
        <CheckCircle2 className="size-3" /> Connected
      </Badge>
    );
  if (a.status === "disconnected") return <Badge variant="outline">Disconnected</Badge>;
  return (
    <Badge variant="destructive" className="gap-1">
      <TriangleAlert className="size-3" /> Needs attention
    </Badge>
  );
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
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Unplug /> Disconnect
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Existing conversations stay in the CRM. Replies are blocked until it is connected
              again.
              {a.channel === "whatsapp" &&
                " The number stays active in Meta. CRM messaging stops, and the stored access token is removed."}
              {a.channel === "email" && " The stored mailbox password is deleted."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnecting}
              onClick={(event) => {
                event.preventDefault();
                void go();
              }}
            >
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
  const access = useQuery(workspaceAccessOptions);
  const { data: accounts = [], error } = useQuery({
    ...commAccountsOptions,
    enabled: !!access.data,
  });
  const companyBox = accounts.find(
    (a) => a.channel === "email" && !a.owner_id && a.status !== "disconnected",
  );
  const inactiveAccounts = accounts.filter(
    (a) => a.channel === "email" && !a.owner_id && a.status === "disconnected",
  );
  const [switchMailbox, setSwitchMailbox] = useState(false);
  const wa =
    accounts.find(
      (a) => a.channel === "whatsapp" && a.owner_id === me.id && a.status !== "disconnected",
    ) ?? accounts.find((a) => a.channel === "whatsapp" && a.owner_id === me.id);
  if (access.isPending) return <Loading />;
  if (access.error || error) return <ErrorState error={access.error ?? error} />;
  if (!access.data) return <p>Communications require the workspace database update.</p>;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <OfficeWhatsApp key={wa?.id ?? "unconnected"} account={wa} />
      <NotificationPrefsCard />
      {wa?.status === "connected" && <TemplatesCard key={wa.id} />}
      {me.isOwner && (
        <>
          <WhatsAppOversight />
          <CommunicationsReadiness />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="size-5" /> Company mailbox
              </CardTitle>
              <CardDescription>
                Employees use the company sender through their CRM account. A switch preserves the
                previous mailbox history.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              {companyBox ? (
                <MailboxStatus key={companyBox.id} a={companyBox} />
              ) : (
                <MailboxForm existing={undefined} />
              )}
              {companyBox && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSwitchMailbox((value) => !value)}
                >
                  {switchMailbox ? "Cancel switch" : "Switch company mailbox"}
                </Button>
              )}
              {companyBox && switchMailbox && (
                <MailboxForm existing={undefined} onConnected={() => setSwitchMailbox(false)} />
              )}
            </CardContent>
          </Card>

          <WorkspaceManagement />
          {inactiveAccounts.length > 0 && (
            <Card className="xl:col-span-2">
              <CardHeader>
                <CardTitle>Previous company accounts</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {inactiveAccounts.map((account) => (
                  <div key={account.id} className="flex items-center gap-2">
                    <StatusPill a={account} />
                    <span>
                      {account.display_name} · {account.address}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function WhatsAppOversight() {
  const connections = useQuery({
    queryKey: ["comm", "employee-whatsapp-status"],
    queryFn: async () => {
      const { data, error } = await workspaceRpc(
        supabase,
        "comm_employee_whatsapp_status",
        undefined,
      );
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Office WhatsApp connections</CardTitle>
        <CardDescription>
          Employee connection status. Open a lead profile to see its business history.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {connections.isPending && <Loading />}
        {connections.error && <ErrorState error={connections.error} />}
        {connections.data?.map((row) => (
          <div
            key={row.employeeId}
            className="flex flex-wrap justify-between gap-2 border-b py-2 text-sm"
          >
            <span>{row.name}</span>
            <Badge variant="outline">{row.status}</Badge>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function OfficeWhatsApp({ account }: { account: CommAccount | undefined }) {
  const qc = useQueryClient();
  const connect = useServerFn(connectWhatsApp);
  const history = useServerFn(requestWhatsAppHistory);
  const settings = account?.settings as Record<string, unknown> | null | undefined;
  const [phone, setPhone] = useState(String(settings?.["phone_number_id"] ?? ""));
  const [waba, setWaba] = useState(String(settings?.["waba_id"] ?? ""));
  const [token, setToken] = useState("");
  const [coexistence, setCoexistence] = useState(settings?.["is_on_biz_app"] === true);
  const [showForm, setShowForm] = useState(account?.status !== "connected");
  const [busy, setBusy] = useState(false);
  async function run(action: "connect" | "history") {
    setBusy(true);
    try {
      const result =
        action === "connect"
          ? await connect({ data: { phone, waba, token, coexistence } })
          : await history();
      if (!result.ok) throw new Error(result.error);
      if (action === "connect") {
        setToken("");
        setShowForm(false);
      }
      await qc.invalidateQueries({ queryKey: ["comm"] });
      toast.success(result.info ?? "Office WhatsApp connected");
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageCircle className="size-5" />
          My office WhatsApp
        </CardTitle>
        <CardDescription>
          Use your office number. Lead-linked business messages are retained and visible to
          authorized management and the team members responsible for the lead.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {account && (
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill a={account} />
            <span>
              {account.display_name} · +{account.address}
            </span>
          </div>
        )}
        {account?.last_error && <p className="text-destructive">{account.last_error}</p>}
        {account?.status === "connected" && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowForm((v) => !v)}>
              {showForm ? "Cancel" : "Reconnect or switch"}
            </Button>
            <Disconnect a={account} label="office WhatsApp" />
            {settings?.["is_on_biz_app"] === true && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void run("history")}
              >
                Request eligible phone history
              </Button>
            )}
          </div>
        )}
        {showForm && (
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run("connect");
            }}
          >
            <Label htmlFor="wa-phone-id">Meta Phone Number ID</Label>
            <Input
              id="wa-phone-id"
              inputMode="numeric"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              required
            />
            <Label htmlFor="wa-business-id">WhatsApp Business Account ID</Label>
            <Input
              id="wa-business-id"
              inputMode="numeric"
              value={waba}
              onChange={(event) => setWaba(event.target.value)}
              required
            />
            <Label htmlFor="wa-token">Meta access token</Label>
            <Input
              id="wa-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
            />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={coexistence}
                onChange={(event) => setCoexistence(event.target.checked)}
              />
              This number was onboarded with Meta Business Coexistence
            </label>
            <Button size="sm" type="submit" disabled={busy}>
              {busy ? "Verifying with Meta…" : "Connect office number"}
            </Button>
            <p className="text-xs text-muted-foreground">
              Enter credentials issued for the SIMEX Meta app and your office number.
            </p>
          </form>
        )}
      </CardContent>
    </Card>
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
      else if (r.state === "current") toast.success(mailboxSyncLabel(r));
      else toast.info(mailboxSyncLabel(r));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill a={a} />
        <span className="font-medium">{a.address}</span>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Server</dt>
        <dd className="break-words">
          {String(s["imap_host"])} (IMAP {String(s["imap_port"])}, SMTP {String(s["smtp_port"])})
        </dd>
        <dt className="text-muted-foreground">Last sync</dt>
        <dd>
          <TimeAgo date={a.last_synced_at} />
          {a.sync_status === "syncing" ? " �� syncing…" : ""}
        </dd>
        <dt className="text-muted-foreground">Sent folder</dt>
        <dd>{String(s["sent_folder"] ?? "Not found yet")}</dd>
      </dl>
      {a.last_error && (
        <p className="rounded-md bg-destructive/10 p-2 text-destructive">{a.last_error}</p>
      )}
      {(a.status === "error" || a.sync_status === "error") &&
        (reconnect ? (
          <div className="rounded-md border p-3">
            <MailboxForm existing={a} />
          </div>
        ) : (
          <Button size="sm" onClick={() => setReconnect(true)}>
            Re-enter mailbox password
          </Button>
        ))}
      <div className="grid gap-1.5">
        <Label htmlFor="mb-sig">Signature</Label>
        <Textarea
          id="mb-sig"
          value={sig}
          onChange={(e) => setSig(e.target.value)}
          rows={3}
          maxLength={2000}
        />
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const r = await saveSig({ data: { accountId: a.id, signature: sig } });
              if (!r.ok) toast.error(r.error);
              else {
                toast.success("Signature saved");
                await qc.invalidateQueries({ queryKey: ["comm"] });
              }
            }}
          >
            Save signature
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={sync} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync now
        </Button>
        <Disconnect a={a} label="this mailbox" />
      </div>
    </>
  );
}

function MailboxForm({
  existing,
  onConnected,
}: {
  existing: CommAccount | undefined;
  onConnected?: () => void;
}) {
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
  const [provider, setProvider] = useState(
    () =>
      MAIL_PROVIDERS.find((p) => p.host === String(prev["imap_host"] ?? DEFAULT_MAIL_SERVER.host))
        ?.id ?? "other",
  );
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!usernameTouched) setF((x) => ({ ...x, username: x.address }));
  }, [f.address, usernameTouched]);
  const set =
    (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await connect({
        data: {
          address: f.address.trim().toLowerCase(),
          displayName: f.displayName.trim(),
          username: f.username.trim(),
          password: f.password,
          imapHost: f.imapHost.trim(),
          imapPort: Number(f.imapPort),
          smtpHost: f.smtpHost.trim(),
          smtpPort: Number(f.smtpPort),
          signature: f.signature,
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
        <div className="grid gap-1.5">
          <Label htmlFor="mb-address">Work email</Label>
          <Input
            id="mb-address"
            type="email"
            required
            value={f.address}
            onChange={set("address")}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mb-name">Sender name</Label>
          <Input id="mb-name" required value={f.displayName} onChange={set("displayName")} />
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="mb-provider">Email provider</Label>
        <Select
          value={provider}
          onValueChange={(v) => {
            setProvider(v);
            const p = MAIL_PROVIDERS.find((x) => x.id === v);
            if (p?.host)
              setF((x) => ({
                ...x,
                imapHost: p.host!,
                smtpHost: p.smtpHost ?? p.host!,
                imapPort: "993",
                smtpPort: String(p.smtpPort),
              }));
            if (v === "other") setAdvanced(true);
          }}
        >
          <SelectTrigger id="mb-provider">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MAIL_PROVIDERS.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {provider === "gmail" && (
          <p className="text-xs text-muted-foreground">
            Use a Google app password, not your normal password. Turn on 2-Step Verification first.
          </p>
        )}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="mb-pass">
          {provider === "gmail" ? "App password" : "Mailbox password"}
        </Label>
        <Input
          id="mb-pass"
          type="password"
          required
          autoComplete="current-password"
          value={f.password}
          onChange={set("password")}
        />
      </div>
      <button
        type="button"
        className="justify-self-start text-xs text-muted-foreground underline"
        onClick={() => setAdvanced((v) => !v)}
      >
        {advanced ? "Hide server settings" : `Server settings (${f.imapHost})`}
      </button>
      {advanced && (
        <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="mb-user">Sign-in name</Label>
            <Input
              id="mb-user"
              value={f.username}
              onChange={(e) => {
                setUsernameTouched(true);
                set("username")(e);
              }}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mb-imap">Incoming (IMAP) server</Label>
            <Input id="mb-imap" value={f.imapHost} onChange={set("imapHost")} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mb-imap-port">IMAP port (SSL)</Label>
            <Input
              id="mb-imap-port"
              inputMode="numeric"
              value={f.imapPort}
              onChange={set("imapPort")}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mb-smtp">Outgoing (SMTP) server</Label>
            <Input id="mb-smtp" value={f.smtpHost} onChange={set("smtpHost")} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="mb-smtp-port">SMTP port</Label>
            <Input
              id="mb-smtp-port"
              inputMode="numeric"
              value={f.smtpPort}
              onChange={set("smtpPort")}
            />
          </div>
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="mb-signature">Signature (optional)</Label>
        <Textarea id="mb-signature" rows={3} value={f.signature} onChange={set("signature")} />
      </div>
      <div>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <PlugZap />} Connect mailbox
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The CRM checks the sign-in before saving. The last 30 days of mail are imported first.
      </p>
    </form>
  );
}
