import { useEffect, useRef, useState } from "react";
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
  whatsappSignupConfig,
} from "@/lib/communications.functions";
import { commAccountsOptions, workspaceAccessOptions, type CommAccount } from "@/lib/comm/data";
import { ErrorState, Loading, TimeAgo } from "@/components/crm/common";
import { NotificationPrefsCard, TemplatesCard } from "./settings-extra";
import { CommunicationsReadiness } from "./readiness";
import { mailboxSyncLabel } from "@/lib/comm/rules";
import { workspaceRpc, type MailboxReview } from "@/lib/comm/managed";
import { WorkspaceManagement } from "./workspace-management";
import { loadWhatsAppSignupSdk, openWhatsAppSignup } from "@/lib/comm/whatsapp-signup.browser";
import type { WhatsAppSignupInput } from "@/lib/comm/whatsapp-signup";

const DEFAULT_MAIL_SERVER = {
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
    refetchInterval: 60_000,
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
  const getConfig = useServerFn(whatsappSignupConfig);
  const config = useQuery({
    queryKey: ["comm", "whatsapp-signup-config"],
    queryFn: ({ signal }) =>
      getConfig({ signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) }),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const sdk = useQuery({
    queryKey: ["comm", "whatsapp-signup-sdk", config.data?.appId, config.data?.version],
    queryFn: () => {
      if (!config.data) throw new Error("Meta signup is not configured.");
      return loadWhatsAppSignupSdk(config.data);
    },
    enabled: typeof window !== "undefined" && !!config.data,
    retry: false,
    staleTime: Infinity,
  });
  const stopSignup = useRef<(() => void) | null>(null);
  const [busy, setBusy] = useState<"authorizing" | "verifying" | "history" | null>(null);
  const [notice, setNotice] = useState("");
  const [delayed, setDelayed] = useState(false);
  useEffect(() => () => stopSignup.current?.(), []);
  const expiry = settings?.["token_expires_at"];
  const expired = typeof expiry === "string" && Date.parse(expiry) <= Date.now();
  const saved = account?.status === "connected";
  const coexistence = settings?.["is_on_biz_app"] === true;
  const historyState = settings?.["phone_history_state"];

  async function complete(data: WhatsAppSignupInput) {
    stopSignup.current = null;
    setBusy("verifying");
    try {
      const signal = AbortSignal.timeout(90000);
      const result = await connect({ data, signal }).catch((error: unknown) => {
        if (!signal.aborted) throw error;
        void qc.invalidateQueries({ queryKey: ["comm", "accounts"] });
        throw new Error(
          "Verification took too long. Check this page for a connected WhatsApp number before trying again.",
        );
      });
      if (!result.ok) throw new Error(result.error);
      toast.success(result.info ?? "Office WhatsApp connected");
      await qc.invalidateQueries({ queryKey: ["comm"] });
    } catch (error) {
      setNotice(errMsg(error));
    } finally {
      setBusy(null);
    }
  }

  function start() {
    if (!config.data || !sdk.data || busy || stopSignup.current) return;
    setNotice("");
    setDelayed(false);
    setBusy("authorizing");
    let stopped = false;
    const stop = openWhatsAppSignup(
      sdk.data,
      config.data,
      (data) => {
        stopped = true;
        void complete(data);
      },
      (message) => {
        stopped = true;
        stopSignup.current = null;
        setBusy(null);
        setNotice(message);
      },
      () => setDelayed(true),
    );
    if (!stopped) stopSignup.current = stop;
  }

  async function retryHistory() {
    setBusy("history");
    setNotice("");
    try {
      const result = await history();
      if (!result.ok) throw new Error(result.error);
      toast.success(result.info ?? "History requested");
    } catch (error) {
      setNotice(errMsg(error));
    } finally {
      await qc.invalidateQueries({ queryKey: ["comm"] });
      setBusy(null);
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
        {account ? (
          <div className="flex flex-wrap items-center gap-2">
            {saved && expired ? (
              <Badge variant="outline">Authorization expired</Badge>
            ) : (
              <StatusPill a={account} />
            )}
            <span>
              {account.display_name} · +{account.address}
            </span>
            {coexistence && <Badge variant="outline">Business Coexistence</Badge>}
          </div>
        ) : (
          <Badge variant="outline">Not connected</Badge>
        )}
        {account?.last_error && <p className="text-destructive">{account.last_error}</p>}
        {saved && coexistence && (
          <div className="space-y-1 text-muted-foreground">
            <p>
              {account.sync_status === "history_declined"
                ? "History sharing was declined in Meta. New messages can still sync."
                : historyState === "requested"
                  ? "Meta accepted the phone history request. Delivery may arrive in batches."
                  : historyState === "requesting"
                    ? "Requesting eligible phone history from Meta."
                    : "Phone history depends on Meta eligibility and your choice to share it."}
            </p>
            {account.last_synced_at && (
              <p>
                Last history received <TimeAgo date={account.last_synced_at} />
              </p>
            )}
          </div>
        )}
        <p className="text-muted-foreground">
          Sign in with Meta and select your office WhatsApp Business number. In Meta, choose to
          connect your existing WhatsApp Business app if you want to keep using it on your phone.
        </p>
        {config.data === null && <p>Ask a Developer to finish the CRM’s Meta setup.</p>}
        {config.isError && (
          <p className="text-destructive">
            Could not load WhatsApp setup.{" "}
            <button type="button" className="underline" onClick={() => void config.refetch()}>
              Retry setup
            </button>
          </p>
        )}
        {sdk.isError && (
          <p className="text-destructive">
            Meta’s sign-in script could not load. Allow it in your browser and{" "}
            <button type="button" className="underline" onClick={() => void sdk.refetch()}>
              retry loading
            </button>
            .
          </p>
        )}
        {busy === "authorizing" && delayed && (
          <p role="status" className="text-muted-foreground">
            Finish the steps in the Meta window. If it never opened, allow popups for this CRM,
            cancel this attempt and try again.
          </p>
        )}
        {notice && (
          <p className="text-destructive" role="status">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={!sdk.data || !!busy} onClick={start}>
            {busy === "authorizing" ||
            busy === "verifying" ||
            config.isPending ||
            (!!config.data && sdk.isPending) ? (
              <Loader2 className="animate-spin" />
            ) : (
              <PlugZap />
            )}
            {busy === "authorizing"
              ? "Waiting for Meta…"
              : busy === "verifying"
                ? "Verifying with Meta…"
                : account && account.status !== "disconnected"
                  ? "Reconnect or switch"
                  : "Connect WhatsApp"}
          </Button>
          {busy === "authorizing" && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                stopSignup.current?.();
                stopSignup.current = null;
                setBusy(null);
              }}
            >
              Cancel
            </Button>
          )}
          {account && account.status !== "disconnected" && !busy && (
            <Disconnect a={account} label="office WhatsApp" />
          )}
          {saved &&
            coexistence &&
            !expired &&
            historyState !== "requested" &&
            historyState !== "requesting" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() => void retryHistory()}
              >
                {busy === "history" ? "Requesting history…" : "Request eligible phone history"}
              </Button>
            )}
        </div>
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
  const [review, setReview] = useState<MailboxReview | null>(null);
  useEffect(() => {
    if (!usernameTouched) setF((x) => ({ ...x, username: x.address }));
  }, [f.address, usernameTouched]);
  const set =
    (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setF((x) => ({ ...x, [k]: e.target.value }));

  async function save(confirmedMailboxIds?: string[]) {
    if (busy) return;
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
          ...(confirmedMailboxIds && { confirmedMailboxIds }),
        },
      });
      if (!r.ok) {
        if ("review" in r) {
          setReview(r.review);
          return;
        }
        throw new Error(r.error);
      }
      setReview(null);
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
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!review) void save();
      }}
      className="grid gap-3"
      data-testid="mailbox-form"
    >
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
      <p className="text-xs text-muted-foreground">The CRM verifies the sign-in before saving.</p>
      <AlertDialog open={!!review} onOpenChange={(open) => !open && !busy && setReview(null)}>
        <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>Convert to Company Mailbox?</AlertDialogTitle>
            <AlertDialogDescription>
              Authorized employees can use this address after conversion. Existing private emails
              and attachments stay restricted. The company sync starts with new mail. If another
              company mailbox is connected, it will be disconnected and its history retained.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="space-y-2 text-sm" aria-label="Existing mailbox registrations">
            {review?.accounts.map((entry) => (
              <li key={entry.id} className="rounded-md border p-3">
                <p className="font-medium wrap-anywhere">{entry.address}</p>
                <p className="text-muted-foreground">
                  {entry.private ? "Private or legacy registration" : "Company registration"} ·{" "}
                  {entry.status}
                  {entry.formerEmployee && ` · ${entry.formerEmployee}`}
                </p>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                if (review) void save(review.accounts.map((entry) => entry.id));
              }}
            >
              {busy && <Loader2 className="animate-spin" />} Convert to Company Mailbox
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
