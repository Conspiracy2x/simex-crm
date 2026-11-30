import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Upload,
  Download,
  Trash2,
  Share2,
  Copy,
  Eye,
  FileText,
  Image as ImageIcon,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  assetsOptions,
  assetUrl,
  uploadAsset,
  ASSET_MIMES,
  IMAGE_MIMES,
  type LeadAsset,
} from "@/lib/feature-data";
import { mapLeadsQueryOptions, leadQueryOptions } from "@/hooks/use-leads";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Empty, Loading, ErrorState, fmtDate } from "./common";
export function AssetWorkspace({
  category,
  leadId,
}: {
  category: "file" | "picture";
  leadId?: string;
}) {
  const qc = useQueryClient();
  const people = usePeopleMap();
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedLead, setSelectedLead] = useState(leadId ?? "all");
  const [direction, setDirection] = useState("incoming");
  const [filterDirection, setFilterDirection] = useState("all");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ asset: LeadAsset; url: string } | null>(null);
  const [sharing, setSharing] = useState<{ asset: LeadAsset; url: string } | null>(null);
  const [deleting, setDeleting] = useState<LeadAsset | null>(null);
  const leads = useQuery(mapLeadsQueryOptions({}));
  const currentId = leadId ?? (selectedLead === "all" ? undefined : selectedLead);
  const q = useQuery(assetsOptions(category, currentId));
  const access = useQuery({ ...leadQueryOptions(currentId ?? ""), enabled: !!currentId });
  const canUpload =
    !!currentId &&
    ["admin", "manager", "owner", "creator", "editor"].includes(access.data?.access ?? "");
  const names = new Map((leads.data ?? []).map((l) => [l.id, l.name]));
  const rows = (q.data ?? []).filter(
    (a) =>
      (filterDirection === "all" || a.direction === filterDirection) &&
      `${a.name} ${names.get(a.lead_id) ?? ""}`.toLowerCase().includes(search.toLowerCase()),
  );
  async function upload(files: FileList | null) {
    if (!files || !currentId) return;
    setBusy(true);
    let count = 0;
    try {
      for (const f of Array.from(files)) {
        await uploadAsset(f, currentId, direction, category);
        count++;
      }
      toast.success(`${count} ${category === "picture" ? "pictures" : "files"} uploaded`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : (e as { message: string }).message);
    } finally {
      setBusy(false);
      await qc.invalidateQueries({ queryKey: ["lead-assets"] });
      if (fileRef.current) fileRef.current.value = "";
    }
  }
  async function open(a: LeadAsset) {
    try {
      setPreview({ asset: a, url: await assetUrl(a) });
    } catch (e) {
      toast.error((e as { message: string }).message);
    }
  }
  async function download(a: LeadAsset) {
    try {
      const { data, error } = await supabase.storage.from("lead-assets").download(a.storage_path);
      if (error) throw error;
      const url = URL.createObjectURL(data);
      const el = document.createElement("a");
      el.href = url;
      el.download = a.name;
      el.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error((e as { message: string }).message);
    }
  }
  async function share(a: LeadAsset) {
    try {
      setSharing({ asset: a, url: await assetUrl(a, true) });
    } catch (e) {
      toast.error((e as { message: string }).message);
    }
  }
  async function nativeShare() {
    if (!sharing) return;
    try {
      const { data, error } = await supabase.storage
        .from("lead-assets")
        .download(sharing.asset.storage_path);
      if (error) throw error;
      const file = new File([data], sharing.asset.name, { type: sharing.asset.mime_type });
      if (navigator.canShare?.({ files: [file] }))
        await navigator.share({ files: [file], title: sharing.asset.name });
      else if (navigator.share)
        await navigator.share({ url: sharing.url, title: sharing.asset.name });
      else {
        await navigator.clipboard.writeText(sharing.url);
        toast.success("Link copied");
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error((e as { message: string }).message);
    }
  }
  async function remove() {
    if (!deleting) return;
    setBusy(true);
    try {
      const { error } = await supabase.storage.from("lead-assets").remove([deleting.storage_path]);
      if (error) throw error;
      const r = await supabase.rpc("delete_lead_asset", { _id: deleting.id });
      if (r.error) throw r.error;
      toast.success("File deleted");
      setDeleting(null);
      await qc.invalidateQueries({ queryKey: ["lead-assets"] });
    } catch (e) {
      toast.error((e as { message: string }).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {!leadId && (
          <div className="space-y-1">
            <Label>Lead / client</Label>
            <Select value={selectedLead} onValueChange={setSelectedLead}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All accessible leads</SelectItem>
                {(leads.data ?? []).map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor={`${category}-search`}>Search</Label>
          <Input
            id={`${category}-search`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="File name or lead"
          />
        </div>
        {category === "file" && (
          <div className="space-y-1">
            <Label>Direction filter</Label>
            <Select value={filterDirection} onValueChange={setFilterDirection}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All directions</SelectItem>
                <SelectItem value="incoming">Incoming</SelectItem>
                <SelectItem value="outgoing">Outgoing</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canUpload && category === "file" && (
          <Select value={direction} onValueChange={setDirection}>
            <SelectTrigger className="w-40" aria-label="Upload direction">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="incoming">Incoming</SelectItem>
              <SelectItem value="outgoing">Outgoing</SelectItem>
            </SelectContent>
          </Select>
        )}
        <input
          ref={fileRef}
          className="hidden"
          type="file"
          multiple
          accept={(category === "picture" ? IMAGE_MIMES : ASSET_MIMES).join(",")}
          onChange={(e) => void upload(e.target.files)}
        />
        <Button disabled={!canUpload || busy} onClick={() => fileRef.current?.click()}>
          <Upload />
          {busy ? "Uploading…" : category === "picture" ? "Upload pictures" : "Upload files"}
        </Button>
      </div>
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : rows.length === 0 ? (
        <Empty
          icon={category === "picture" ? ImageIcon : FileText}
          title={category === "picture" ? "No pictures" : "No files"}
        />
      ) : (
        <div
          className={
            category === "picture"
              ? "grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4"
              : "space-y-2"
          }
        >
          {rows.map((a) => (
            <AssetItem
              key={a.id}
              asset={a}
              leadName={names.get(a.lead_id) ?? "Lead"}
              uploader={personName(people.get(a.uploaded_by))}
              onOpen={() => void open(a)}
              onDownload={() => void download(a)}
              onShare={() => void share(a)}
              onDelete={() => setDeleting(a)}
            />
          ))}
        </div>
      )}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="flex h-[92dvh] max-w-[96vw] flex-col sm:max-w-[96vw]">
          <DialogHeader>
            <DialogTitle className="break-all">{preview?.asset.name}</DialogTitle>
          </DialogHeader>
          {preview &&
            (preview.asset.mime_type.startsWith("image/") ? (
              <img
                src={preview.url}
                alt={preview.asset.name}
                className="min-h-0 flex-1 object-contain"
              />
            ) : preview.asset.mime_type === "application/pdf" ? (
              <iframe
                title={preview.asset.name}
                sandbox=""
                src={preview.url}
                className="min-h-0 w-full flex-1"
              />
            ) : (
              <p className="text-muted-foreground">Preview unavailable for this file type.</p>
            ))}
          <Button onClick={() => preview && void download(preview.asset)}>
            <Download />
            Download
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog open={!!sharing} onOpenChange={(o) => !o && setSharing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share {sharing?.asset.name}</DialogTitle>
            <DialogDescription>
              Anyone with this link can download this file for 15 minutes. Share only with trusted
              recipients.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Button onClick={() => void nativeShare()}>
              <Share2 />
              Share to apps
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(sharing?.url ?? "");
                  toast.success("Link copied");
                } catch {
                  toast.error("Copy is unavailable in this browser");
                }
              }}
            >
              <Copy />
              Copy link
            </Button>
            <Button variant="outline" asChild>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`${sharing?.asset.name ?? ""}\n${sharing?.url ?? ""}`)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                WhatsApp
              </a>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the file. Its audit history is retained.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void remove()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
function AssetItem({
  asset: a,
  leadName,
  uploader,
  onOpen,
  onDownload,
  onShare,
  onDelete,
}: {
  asset: LeadAsset;
  leadName: string;
  uploader: string;
  onOpen: () => void;
  onDownload: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const access = useQuery(leadQueryOptions(a.lead_id));
  const canDelete = ["admin", "manager", "owner", "creator", "editor"].includes(
    access.data?.access ?? "",
  );
  const image = useQuery({
    queryKey: ["asset-thumb", a.id],
    enabled: a.category === "picture",
    queryFn: () => assetUrl(a),
    staleTime: 10 * 60000,
    refetchInterval: 10 * 60000,
  });
  return (
    <article className="min-w-0 rounded-lg border bg-card p-3">
      {a.category === "picture" && (
        <Button
          variant="ghost"
          className="mb-2 h-auto w-full p-0"
          onClick={onOpen}
          aria-label={`Preview ${a.name}`}
        >
          <div className="aspect-square w-full overflow-hidden rounded-md bg-muted">
            {image.data ? (
              <img src={image.data} alt={a.name} className="size-full object-cover" />
            ) : (
              <ImageIcon className="m-auto size-8" />
            )}
          </div>
        </Button>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="break-all text-sm font-medium">{a.name}</p>
          <Link
            to="/leads/$leadId"
            params={{ leadId: a.lead_id }}
            className="text-xs text-primary hover:underline"
          >
            {leadName}
          </Link>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {a.direction} · {(a.size_bytes / 1024).toFixed(1)} KB · {a.mime_type.split("/").at(-1)}
          </p>
          <p className="text-xs text-muted-foreground">
            {uploader} · {fmtDate(a.created_at, true)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="icon" variant="ghost" aria-label={`Preview ${a.name}`} onClick={onOpen}>
            <Eye />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Download ${a.name}`}
            onClick={onDownload}
          >
            <Download />
          </Button>
          <Button size="icon" variant="ghost" aria-label={`Share ${a.name}`} onClick={onShare}>
            <Share2 />
          </Button>
          {canDelete && (
            <Button size="icon" variant="ghost" aria-label={`Delete ${a.name}`} onClick={onDelete}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
