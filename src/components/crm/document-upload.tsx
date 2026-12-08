import { useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Building2, FilePlus2, X } from "lucide-react";
import { toast } from "sonner";
import {
  documentAccept,
  documentDirections,
  documentMime,
  directionLabel,
  fileActionError,
  fileSize,
  uploadDocument,
  type DocumentDirection,
} from "@/lib/lead-documents";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";

export function DirectionSelect({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: DocumentDirection;
  onChange: (value: DocumentDirection) => void;
  disabled?: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.value as DocumentDirection)}
      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
    >
      {documentDirections.map((direction) => (
        <option key={direction} value={direction}>
          {directionLabel[direction]}
        </option>
      ))}
    </select>
  );
}

const uploadDirections = {
  incoming: {
    Icon: ArrowDownLeft,
    accent: "hover:bg-info/10 peer-checked:border-info peer-checked:bg-info/10 [&>svg]:text-info",
  },
  outgoing: {
    Icon: ArrowUpRight,
    accent:
      "hover:bg-success/10 peer-checked:border-success peer-checked:bg-success/10 [&>svg]:text-success",
  },
  internal: {
    Icon: Building2,
    accent:
      "hover:bg-muted peer-checked:border-muted-foreground peer-checked:bg-muted [&>svg]:text-muted-foreground",
  },
};

type QueuedFile = { file: File; id: string; error?: string; uploaded?: boolean };

function fingerprint(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

export function DocumentUpload({
  leadId,
  open,
  onOpenChange,
  onUploaded,
}: {
  leadId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUploaded: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [direction, setDirection] = useState<DocumentDirection>("incoming");
  const [description, setDescription] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const uploaded = queue.filter((item) => item.uploaded).length;
  const retry = queue.some((item) => item.error);
  const settingsLocked = !!current || retry || uploaded > 0;

  function addFiles(files: FileList | null) {
    if (!files) return;
    const names = new Set(queue.map((item) => fingerprint(item.file)));
    const rejected: string[] = [];
    const accepted: QueuedFile[] = [];
    for (const file of files) {
      const key = fingerprint(file);
      try {
        documentMime(file);
        if (names.has(key)) {
          rejected.push(`${file.name} is already in this upload.`);
          continue;
        }
        names.add(key);
        accepted.push({ file, id: crypto.randomUUID() });
      } catch (error) {
        rejected.push(`${file.name} · ${fileActionError(error)}`);
      }
    }
    setMessages(rejected);
    setQueue((previous) => [...previous, ...accepted]);
  }

  function reset() {
    setQueue([]);
    setDirection("incoming");
    setDescription("");
    setMessages([]);
  }

  function close() {
    if (running.current) return;
    // Keep failed request IDs available if the user closes and reopens this dialog.
    if (!retry) reset();
    onOpenChange(false);
  }

  async function upload() {
    if (running.current || uploaded === queue.length) return;
    running.current = true;
    let success = 0;
    let failed = 0;
    for (const item of queue) {
      if (item.uploaded) continue;
      setCurrent(item.id);
      setQueue((previous) =>
        previous.map((entry) =>
          entry.id === item.id ? { file: entry.file, id: entry.id } : entry,
        ),
      );
      try {
        await uploadDocument(item.file, leadId, item.id, direction, description);
        success++;
        setQueue((previous) =>
          previous.map((entry) => (entry.id === item.id ? { ...entry, uploaded: true } : entry)),
        );
      } catch (error) {
        failed++;
        setQueue((previous) =>
          previous.map((entry) =>
            entry.id === item.id ? { ...entry, error: fileActionError(error) } : entry,
          ),
        );
      }
    }
    running.current = false;
    setCurrent(null);
    if (success) {
      toast.success(`${success} ${success === 1 ? "file" : "files"} uploaded`);
      onUploaded();
    }
    if (!failed) {
      reset();
      onOpenChange(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload files</DialogTitle>
          <DialogDescription>Choose one or more documents up to 20 MB each.</DialogDescription>
        </DialogHeader>
        <input
          ref={picker}
          type="file"
          multiple
          accept={documentAccept}
          hidden
          aria-label="Choose files"
          onChange={(event) => {
            addFiles(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
        />
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          disabled={!!current}
          onClick={() => picker.current?.click()}
        >
          <FilePlus2 /> Select files
        </Button>
        {messages.length > 0 && (
          <ul role="alert" className="max-h-24 space-y-1 overflow-auto text-xs text-destructive">
            {messages.map((message, index) => (
              <li key={index} className="break-all">
                {message}
              </li>
            ))}
          </ul>
        )}
        {queue.length > 0 && (
          <ul
            className="max-h-48 divide-y overflow-auto rounded-md border"
            aria-label="Upload queue"
          >
            {queue.map((item) => (
              <li key={item.id} className="flex items-center gap-2 px-2 py-1.5">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {fileSize(item.file.size)}
                    {item.uploaded ? " · Uploaded" : item.id === current ? " · Uploading…" : ""}
                  </p>
                  {item.error && (
                    <p className="break-words text-xs text-destructive">{item.error}</p>
                  )}
                </div>
                {!item.uploaded && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={!!current}
                    aria-label={`Remove ${item.file.name} from queue`}
                    onClick={() =>
                      setQueue((previous) => previous.filter((entry) => entry.id !== item.id))
                    }
                  >
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        <fieldset className="space-y-1.5" disabled={settingsLocked}>
          <legend className="text-sm font-medium">Direction</legend>
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            {documentDirections.map((option) => {
              const { Icon, accent } = uploadDirections[option];
              return (
                <label key={option} className="relative min-w-0">
                  <input
                    type="radio"
                    name="lead-upload-direction"
                    value={option}
                    checked={direction === option}
                    onChange={() => setDirection(option)}
                    className="peer sr-only"
                  />
                  <span
                    className={cn(
                      "flex min-h-12 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border px-1 py-1.5 text-xs font-medium",
                      "peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:cursor-default peer-disabled:opacity-65",
                      accent,
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    {directionLabel[option]}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="lead-upload-description">
            Description <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id="lead-upload-description"
            value={description}
            maxLength={1000}
            disabled={settingsLocked}
            onChange={(event) => setDescription(event.currentTarget.value)}
            rows={2}
          />
        </div>
        {(current || uploaded > 0 || retry) && (
          <div className="space-y-1.5" role="status">
            <Progress
              value={queue.length ? (uploaded / queue.length) * 100 : 0}
              aria-label="Upload progress"
            />
            <p className="text-xs text-muted-foreground">
              {uploaded} of {queue.length} files uploaded.
            </p>
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={!!current} onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!!current || uploaded === queue.length}
            onClick={() => void upload()}
          >
            {current ? "Uploading…" : retry ? "Retry remaining files" : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
