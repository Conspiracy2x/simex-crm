import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileText, Loader2, Paperclip, Send, Sparkles, Upload, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/hooks/use-me";
import { assetsOptions, ASSET_MIMES } from "@/lib/feature-data";
import { errMsg } from "@/lib/crm";
import {
  listWhatsAppTemplates,
  sendCommMessage,
  type WaTemplate,
} from "@/lib/communications.functions";
import {
  reusableRepliesOptions,
  draftOptions,
  type CommAccount,
  type CommDraft,
  type Conversation,
} from "@/lib/comm/data";
import {
  canSendFreeform,
  fillTemplate,
  invalidAddresses,
  MAX_ATTACHMENT_BYTES,
  parseAddressList,
  replySubject,
} from "@/lib/comm/rules";
import { useNow } from "@/hooks/use-now";
import { formatBytes } from "./parts";

type Upload = { path: string; name: string; mime: string; size: number };
type SendData = {
  conversationId: string;
  body: string;
  subject?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  assetIds: string[];
  uploads: Upload[];
  template?: { name: string; language: string; params: string[]; preview: string };
  forward?: boolean;
};
export type ComposerPreset = {
  subject: string;
  body: string;
  to: string;
  cc: string;
  forward: boolean;
};
type Picked =
  { kind: "asset"; id: string; name: string; size: number | null } | ({ kind: "upload" } & Upload);

const WA_MIMES = [
  "image/jpeg",
  "image/png",
  "video/mp4",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

export function useTemplates(enabled: boolean) {
  const list = useServerFn(listWhatsAppTemplates);
  return useQuery({
    queryKey: ["comm", "templates"],
    queryFn: () => list(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function Composer({
  conversation,
  account,
  canReply,
  preset,
  onPresetConsumed,
}: {
  conversation: Conversation;
  account: CommAccount | undefined;
  canReply: boolean;
  preset?: ComposerPreset | null;
  onPresetConsumed?: () => void;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const send = useServerFn(sendCommMessage);
  const submitting = useRef(false);
  const reusable = useQuery(reusableRepliesOptions);
  const now = useNow(60_000);
  const isWa = conversation.channel === "whatsapp";
  const windowOpen = isWa && canSendFreeform(conversation.last_inbound_at, now);
  const [mode, setMode] = useState<"text" | "template">(isWa && !windowOpen ? "template" : "text");
  const [body, setBody] = useState("");
  const [to, setTo] = useState(conversation.contact_address);
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState(replySubject(conversation.subject));
  const [files, setFiles] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tpl, setTpl] = useState<WaTemplate | null>(null);
  const [params, setParams] = useState<string[]>([]);
  const [forwardMode, setForwardMode] = useState(false);
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved">("idle");
  const fileInput = useRef<HTMLInputElement>(null);
  const templates = useTemplates(isWa && canReply);
  const draft = useQuery({ ...draftOptions(conversation.id), enabled: canReply });
  const hydratedFor = useRef<string | null>(null);
  const dirty = useRef(false);
  const pendingSave = useRef<(() => void) | null>(null);
  const touch = () => {
    dirty.current = true;
  };

  useEffect(() => {
    setMode(isWa && !windowOpen ? "template" : "text");
    setBody("");
    setFiles([]);
    setTo(conversation.contact_address);
    setCc("");
    setBcc("");
    setShowCc(false);
    setForwardMode(false);
    setDraftState("idle");
    setSubject(replySubject(conversation.subject));
    dirty.current = false;
    hydratedFor.current = null;
    // Save any typing still waiting for the autosave timer before switching conversations.
    return () => pendingSave.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation.id]);

  // Restore this person's saved draft once per conversation.
  useEffect(() => {
    if (hydratedFor.current === conversation.id || !draft.isFetched) return;
    hydratedFor.current = conversation.id;
    const d = draft.data;
    if (!d || !d.body.trim()) return;
    setBody(d.body);
    if (isWa) {
      setMode("text");
      return;
    }
    if (d.subject) setSubject(d.subject);
    if (d.to_addresses.length) setTo(d.to_addresses.join(", "));
    setCc(d.cc_addresses.join(", "));
    setBcc(d.bcc_addresses.join(", "));
    if (d.cc_addresses.length || d.bcc_addresses.length) setShowCc(true);
    setForwardMode(d.is_forward);
    setDraftState("saved");
  }, [conversation.id, draft.isFetched, draft.data, isWa]);

  // Autosave the reply as a personal draft while typing.
  useEffect(() => {
    if (!dirty.current || !canReply) return;
    const snapshot = {
      organization_id: me.profile.organization_id as string,
      conversation_id: conversation.id,
      user_id: me.id,
      body,
      subject: isWa ? null : subject,
      to_addresses: isWa ? [] : parseAddressList(to),
      cc_addresses: isWa ? [] : parseAddressList(cc),
      bcc_addresses: isWa ? [] : parseAddressList(bcc),
      is_forward: forwardMode,
    };
    const run = () => {
      if (pendingSave.current !== run) return;
      pendingSave.current = null;
      void saveDraft(snapshot);
    };
    pendingSave.current = run;
    const t = setTimeout(run, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, subject, to, cc, bcc, forwardMode]);

  async function saveDraft(d: { conversation_id: string; body: string } & Record<string, unknown>) {
    setDraftState("saving");
    const { error } = d.body.trim()
      ? await supabase
          .from("comm_drafts")
          .upsert(d as never, { onConflict: "conversation_id,user_id" })
      : await supabase
          .from("comm_drafts")
          .delete()
          .eq("conversation_id", d.conversation_id)
          .eq("user_id", me.id);
    setDraftState(error ? "idle" : d.body.trim() ? "saved" : "idle");
    if (!error) {
      qc.setQueryData(
        draftOptions(d.conversation_id).queryKey,
        d.body.trim()
          ? ({ ...d, updated_at: new Date().toISOString() } as unknown as CommDraft)
          : null,
      );
      void qc.invalidateQueries({ queryKey: ["comm", "drafts"] });
    }
  }
  useEffect(() => {
    if (isWa && !windowOpen) setMode("template");
  }, [isWa, windowOpen]);
  useEffect(() => {
    if (!preset) return;
    setSubject(preset.subject);
    setBody(preset.body);
    setTo(preset.to);
    setCc(preset.cc);
    setShowCc(!!preset.cc);
    setForwardMode(preset.forward);
    dirty.current = true;
    onPresetConsumed?.();
  }, [preset, onPresetConsumed]);

  const leadFiles = useQuery({
    ...assetsOptions("file", conversation.lead_id ?? undefined),
    enabled: !!conversation.lead_id,
  });
  const leadPics = useQuery({
    ...assetsOptions("picture", conversation.lead_id ?? undefined),
    enabled: !!conversation.lead_id,
  });
  const leadAssets = useMemo(
    () =>
      [...(leadFiles.data ?? []), ...(leadPics.data ?? [])].filter(
        (a) => !isWa || WA_MIMES.includes(a.mime_type),
      ),
    [leadFiles.data, leadPics.data, isWa],
  );

  if (!canReply) {
    return (
      <div className="border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        {conversation.channel === "email"
          ? "Only the mailbox owner can reply to this email thread."
          : "You can read this conversation. Ask an admin to assign it to you to reply."}
      </div>
    );
  }
  if (account?.status === "disconnected") {
    return (
      <div className="border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        This account is disconnected. Reconnect it in Communication settings to reply.
      </div>
    );
  }

  async function onPickFile(file: File) {
    const allowed = isWa ? WA_MIMES : ASSET_MIMES;
    if (!allowed.includes(file.type)) return void toast.error("This file type can't be sent here");
    if (file.size < 1 || file.size > MAX_ATTACHMENT_BYTES)
      return void toast.error("Choose a file up to 20 MB");
    setUploading(true);
    try {
      const path = `outgoing/${me.id}/${crypto.randomUUID()}/${file.name.replace(/[^\w.\- ]+/g, "_").slice(0, 120)}`;
      const { error } = await supabase.storage
        .from("comm-attachments")
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      setFiles((f) => [
        ...(isWa ? [] : f),
        { kind: "upload", path, name: file.name, mime: file.type, size: file.size },
      ]);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setUploading(false);
    }
  }

  async function submit() {
    if (submitting.current || !canReply || uploading) return;
    submitting.current = true;
    setBusy(true);
    try {
      const assetIds = files.filter((f) => f.kind === "asset").map((f) => f.id);
      const uploads = files
        .filter((f): f is Extract<Picked, { kind: "upload" }> => f.kind === "upload")
        .map(({ path, name, mime, size }) => ({ path, name, mime, size }));
      let payload: SendData;
      if (isWa && mode === "template") {
        if (!tpl) throw new Error("Choose an approved template");
        if (params.slice(0, tpl.params).some((p) => !p.trim()))
          throw new Error("Fill in every template field");
        const ps = params.slice(0, tpl.params).map((p) => p.trim());
        payload = {
          conversationId: conversation.id,
          body: "",
          assetIds: [],
          uploads: [],
          template: {
            name: tpl.name,
            language: tpl.language,
            params: ps,
            preview: fillTemplate(tpl.body, ps),
          },
        };
      } else if (isWa) {
        payload = { conversationId: conversation.id, body, assetIds, uploads };
      } else {
        const toList = parseAddressList(to);
        const ccList = parseAddressList(cc);
        const bccList = parseAddressList(bcc);
        const bad = invalidAddresses([...toList, ...ccList, ...bccList]);
        if (bad.length) throw new Error(`Check these addresses: ${bad.join(", ")}`);
        if (!toList.length) throw new Error("Add at least one recipient");
        payload = {
          conversationId: conversation.id,
          body,
          subject,
          to: toList,
          cc: ccList,
          bcc: bccList,
          assetIds,
          uploads,
          forward: forwardMode,
        };
      }
      const r = await send({ data: payload });
      await qc.invalidateQueries({ queryKey: ["comm"] });
      if (!r.ok) throw new Error(r.error);
      dirty.current = false;
      pendingSave.current = null;
      setBody("");
      setFiles([]);
      setParams([]);
      setForwardMode(false);
      setDraftState("idle");
      await supabase
        .from("comm_drafts")
        .delete()
        .eq("conversation_id", conversation.id)
        .eq("user_id", me.id);
      qc.setQueryData(draftOptions(conversation.id).queryKey, null);
      void qc.invalidateQueries({ queryKey: ["comm", "drafts"] });
      toast.success(isWa ? "Message sent to WhatsApp" : "Email sent");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const fileRow = files.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {files.map((f, i) => (
        <span
          key={i}
          className="inline-flex max-w-full items-center gap-1 rounded-md border bg-muted px-2 py-1 text-xs"
        >
          <FileText className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{f.name}</span>
          <span className="text-muted-foreground">{formatBytes(f.size)}</span>
          <button
            type="button"
            aria-label={`Remove ${f.name}`}
            onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}
          >
            <X className="size-3.5" />
          </button>
        </span>
      ))}
    </div>
  );

  const attachControls = (
    <div className="flex items-center gap-1">
      <input
        ref={fileInput}
        type="file"
        className="hidden"
        accept={(isWa ? WA_MIMES : ASSET_MIMES).join(",")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void onPickFile(f);
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Attach from device"
        disabled={uploading || busy}
        onClick={() => fileInput.current?.click()}
      >
        {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
      </Button>
      {conversation.lead_id && (
        <Popover>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Attach a lead file"
              disabled={busy}
            >
              <Paperclip />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-72 w-72 overflow-y-auto p-1">
            {leadAssets.length === 0 && (
              <p className="p-3 text-sm text-muted-foreground">
                No sendable files on this lead yet.
              </p>
            )}
            {leadAssets.map((a) => (
              <button
                key={a.id}
                type="button"
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() =>
                  setFiles((f) => [
                    ...(isWa ? [] : f.filter((x) => !(x.kind === "asset" && x.id === a.id))),
                    { kind: "asset", id: a.id, name: a.name, size: a.size_bytes },
                  ])
                }
              >
                <span className="truncate">{a.name}</span>
                <span className="text-xs text-muted-foreground">{formatBytes(a.size_bytes)}</span>
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );

  return (
    <div className="space-y-2 border-t bg-card p-3" data-testid="comm-composer">
      {isWa && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className={windowOpen ? "text-muted-foreground" : "text-warning"}>
            {windowOpen
              ? "Free replies are open for 24 hours after the customer's last message."
              : "The 24-hour reply window is closed — send an approved template to restart the conversation."}
          </span>
          {windowOpen && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setMode(mode === "text" ? "template" : "text")}
            >
              <Sparkles /> {mode === "text" ? "Use template" : "Write message"}
            </Button>
          )}
        </div>
      )}
      {isWa && mode === "template" ? (
        <div className="space-y-2">
          {templates.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading approved templates…</p>
          ) : (templates.data?.templates ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {templates.data?.error ??
                "No approved templates yet. Templates are created and approved in WhatsApp Manager; approval can take up to 48 hours."}
            </p>
          ) : (
            <Select
              value={tpl ? `${tpl.name}|${tpl.language}` : ""}
              onValueChange={(v) => {
                const t =
                  templates.data?.templates.find((x) => `${x.name}|${x.language}` === v) ?? null;
                setTpl(t);
                setParams(Array.from({ length: t?.params ?? 0 }, () => ""));
              }}
            >
              <SelectTrigger aria-label="Template">
                <SelectValue placeholder="Choose an approved template" />
              </SelectTrigger>
              <SelectContent>
                {templates.data!.templates.map((t) => (
                  <SelectItem key={`${t.name}|${t.language}`} value={`${t.name}|${t.language}`}>
                    {t.name} · {t.language}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {tpl && (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                {params.map((p, i) => (
                  <Input
                    key={i}
                    aria-label={`Template field ${i + 1}`}
                    placeholder={`Field {{${i + 1}}}`}
                    value={p}
                    onChange={(e) =>
                      setParams((x) => x.map((v, j) => (j === i ? e.target.value : v)))
                    }
                  />
                ))}
              </div>
              <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-sm">
                {fillTemplate(tpl.body, params)}
              </p>
            </>
          )}
          <div className="flex justify-end">
            <Button onClick={submit} disabled={busy || !tpl}>
              {busy ? <Loader2 className="animate-spin" /> : <Send />} Send template
            </Button>
          </div>
        </div>
      ) : (
        <>
          {!isWa && (
            <div className="grid gap-2">
              <div className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-2">
                <Label htmlFor="comm-to" className="text-xs text-muted-foreground">
                  To
                </Label>
                <Input
                  id="comm-to"
                  value={to}
                  onChange={(e) => {
                    touch();
                    setTo(e.target.value);
                  }}
                  className="h-9"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCc((v) => !v)}
                >
                  Cc/Bcc
                </Button>
              </div>
              {showCc && (
                <>
                  <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                    <Label htmlFor="comm-cc" className="text-xs text-muted-foreground">
                      Cc
                    </Label>
                    <Input
                      id="comm-cc"
                      value={cc}
                      onChange={(e) => {
                        touch();
                        setCc(e.target.value);
                      }}
                      className="h-9"
                    />
                  </div>
                  <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                    <Label htmlFor="comm-bcc" className="text-xs text-muted-foreground">
                      Bcc
                    </Label>
                    <Input
                      id="comm-bcc"
                      value={bcc}
                      onChange={(e) => {
                        touch();
                        setBcc(e.target.value);
                      }}
                      className="h-9"
                    />
                  </div>
                </>
              )}
              <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                <Label htmlFor="comm-subject" className="text-xs text-muted-foreground">
                  Subject
                </Label>
                <Input
                  id="comm-subject"
                  value={subject}
                  onChange={(e) => {
                    touch();
                    setSubject(e.target.value);
                  }}
                  className="h-9"
                />
              </div>
            </div>
          )}
          {!!reusable.data?.length && (
            <Select
              value=""
              onValueChange={(id) => {
                const reply = reusable.data?.find((item) => item.id === id);
                if (reply) {
                  touch();
                  setBody((current) =>
                    [current, reply.body]
                      .filter(Boolean)
                      .join("\n\n")
                      .slice(0, isWa ? 4096 : 60000),
                  );
                }
              }}
            >
              <SelectTrigger className="w-full sm:w-auto" aria-label="Insert a reusable reply">
                <SelectValue placeholder="Insert reusable reply" />
              </SelectTrigger>
              <SelectContent>
                {reusable.data.map((reply) => (
                  <SelectItem key={reply.id} value={reply.id}>
                    {reply.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {fileRow}
          <Textarea
            aria-label="Message"
            placeholder={
              isWa
                ? "Write a WhatsApp message…"
                : "Write your email… (your signature is added automatically)"
            }
            value={body}
            onChange={(e) => {
              touch();
              setBody(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
            }}
            className={isWa ? "min-h-16" : "min-h-28"}
            maxLength={isWa ? 4096 : 60000}
          />
          <div className="flex items-center justify-between gap-2">
            {attachControls}
            <span className="ml-auto text-xs text-muted-foreground" aria-live="polite">
              {draftState === "saving"
                ? "Saving draft���"
                : draftState === "saved"
                  ? "Draft saved"
                  : ""}
            </span>
            <Button onClick={submit} disabled={busy || uploading}>
              {busy ? <Loader2 className="animate-spin" /> : <Send />} Send
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
