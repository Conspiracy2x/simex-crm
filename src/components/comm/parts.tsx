import { useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  FileText,
  Loader2,
  Mail,
  MessageCircle,
  Paperclip,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { errMsg } from "@/lib/crm";
import { attachmentUrl, type CommAttachment } from "@/lib/comm/data";
import { STATUS_LABEL } from "@/lib/comm/rules";

export function ChannelIcon({ channel, className }: { channel: string; className?: string }) {
  return channel === "whatsapp" ? (
    <MessageCircle className={cn("text-primary", className)} aria-label="WhatsApp" />
  ) : (
    <Mail className={cn("text-accent-foreground", className)} aria-label="Email" />
  );
}

export function DeliveryStatus({ status, error }: { status: string; error?: unknown }) {
  const label = STATUS_LABEL[status] ?? status;
  const detail =
    error && typeof error === "object"
      ? ((error as { message?: string }).message ??
        (Array.isArray(error)
          ? ((error[0] as { title?: string; message?: string })?.message ??
            (error[0] as { title?: string })?.title)
          : undefined))
      : undefined;
  const Icon =
    status === "read" || status === "delivered"
      ? CheckCheck
      : status === "failed"
        ? AlertCircle
        : status === "pending"
          ? Clock
          : Check;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1",
        status === "read" && "text-primary",
        status === "failed" && "text-destructive",
      )}
      title={detail ?? label}
    >
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

export function formatBytes(n: number | null | undefined) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function AttachmentChip({ a, actions }: { a: CommAttachment; actions?: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      const url = await attachmentUrl(a);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      if (!a.mime_type.startsWith("image/") && a.mime_type !== "application/pdf")
        link.download = a.file_name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  const ready = a.status === "stored";
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-md border bg-background/70 px-2 py-1.5 text-xs">
      {busy ? (
        <Loader2 className="size-4 animate-spin" />
      ) : a.mime_type.startsWith("image/") ? (
        <Paperclip className="size-4" />
      ) : (
        <FileText className="size-4" />
      )}
      <button
        type="button"
        onClick={open}
        disabled={!ready || busy}
        className="min-w-0 truncate text-left font-medium underline-offset-2 hover:underline disabled:no-underline disabled:opacity-70"
        title={a.last_error ?? a.file_name}
      >
        {a.file_name}
        <span className="ml-1 font-normal text-muted-foreground">
          {ready
            ? formatBytes(a.size_bytes)
            : a.status === "pending"
              ? "· fetching…"
              : `· ${a.last_error ?? "unavailable"}`}
        </span>
      </button>
      {actions}
    </div>
  );
}
