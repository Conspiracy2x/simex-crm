import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  ArrowDownToLine,
  ArrowUpDown,
  Eye,
  File as FileIcon,
  FileImage,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Presentation,
  Search,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { assetsOptions, assetViewUrl } from "@/lib/feature-data";
import {
  deleteDocument,
  directionLabel,
  documentDirections,
  downloadDocuments,
  fileActionError,
  fileSize,
  updateDocuments,
  type DocumentDirection,
  type LeadDocument,
} from "@/lib/lead-documents";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AssetPreview } from "./asset-preview";
import { DirectionSelect, DocumentUpload } from "./document-upload";
import { Empty, ErrorState, Loading, fmtDate } from "./common";

const filters = ["all", ...documentDirections] as const;
type Filter = (typeof filters)[number];
const sorting = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Filename A–Z",
  size: "Largest first",
};
type Sort = keyof typeof sorting;
type WithFile<T extends string> = { [K in T]: { kind: K; file: LeadDocument } }[T];
type Action =
  | WithFile<"preview" | "details" | "rename" | "share">
  | { kind: "direction"; files: LeadDocument[] }
  | { kind: "delete"; files: LeadDocument[] };

export function fileType(mime: string) {
  if (mime.includes("pdf")) return { icon: FileText, label: "PDF", color: "text-destructive" };
  if (mime.includes("word")) return { icon: FileText, label: "Word", color: "text-info" };
  if (mime.includes("excel") || mime.includes("spreadsheet") || mime === "text/csv")
    return {
      icon: FileSpreadsheet,
      label: mime === "text/csv" ? "CSV" : "Excel",
      color: "text-success",
    };
  if (mime.includes("powerpoint") || mime.includes("presentation"))
    return { icon: Presentation, label: "PowerPoint", color: "text-warning" };
  if (mime === "application/zip") return { icon: Archive, label: "ZIP", color: "text-primary" };
  if (mime.startsWith("image/")) return { icon: FileImage, label: "Image", color: "text-info" };
  return {
    icon: FileIcon,
    label: mime === "text/plain" ? "Text" : "File",
    color: "text-muted-foreground",
  };
}

function directionName(direction: string) {
  return directionLabel[direction as DocumentDirection] ?? direction;
}

export function LeadFileManager({
  leadId,
  leadLabel,
  canEdit,
}: {
  leadId: string;
  leadLabel: string;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const query = useQuery(assetsOptions("file", leadId));
  const people = usePeopleMap();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [grid, setGrid] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [upload, setUpload] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [direction, setDirection] = useState<DocumentDirection>("incoming");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const files: LeadDocument[] = query.data ?? [];
  const uploader = (file: LeadDocument) => personName(people.get(file.uploaded_by));
  const needle = search.trim().toLowerCase();
  const counts = { all: files.length, incoming: 0, outgoing: 0, internal: 0 };
  let bytes = 0;
  for (const file of files) {
    const key = file.direction as DocumentDirection;
    if (key in directionLabel) counts[key]++;
    bytes += file.size_bytes;
  }
  const rows = files
    .filter(
      (file) =>
        (filter === "all" || file.direction === filter) &&
        [file.name, file.description, uploader(file)].some((field) =>
          field?.toLowerCase().includes(needle),
        ),
    )
    .sort((a, b) => {
      if (sort === "name")
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      if (sort === "size") return b.size_bytes - a.size_bytes;
      return sort === "newest"
        ? b.created_at.localeCompare(a.created_at)
        : a.created_at.localeCompare(b.created_at);
    });

  const targets = rows.filter((file) => selected.includes(file.id));
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["lead-assets"] });
    void qc.invalidateQueries({ queryKey: ["lead-detail", leadId] });
    void qc.invalidateQueries({ queryKey: ["leads-log"] });
  };

  function toggle(id: string) {
    setSelected((previous) =>
      previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id],
    );
  }

  function show(next: Action) {
    setActionError("");
    if (next.kind === "rename") setName(next.file.name);
    if (next.kind === "direction")
      setDirection((next.files[0]?.direction as DocumentDirection) || "incoming");
    setAction(next);
  }

  async function download(items: LeadDocument[]) {
    if (!items.length || busy) return;
    setBusy(true);
    try {
      await downloadDocuments(items);
    } catch (error) {
      toast.error(`Download failed. ${fileActionError(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || !action || busy) return;
    setBusy(true);
    setActionError("");
    try {
      if (action.kind === "rename") {
        await updateDocuments([action.file.id], { name: name.trim() });
        toast.success("File renamed");
      } else if (action.kind === "direction") {
        await updateDocuments(
          action.files.map((file) => file.id),
          { direction },
        );
        toast.success("Direction updated");
      }
      refresh();
      setSelected([]);
      setAction(null);
    } catch (error) {
      setActionError(fileActionError(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(items: LeadDocument[]) {
    if (!canEdit || busy) return;
    setBusy(true);
    setActionError("");
    const failed: LeadDocument[] = [];
    const deleted = new Set<string>();
    let failure = "";
    for (const file of items) {
      try {
        await deleteDocument(file);
        deleted.add(file.id);
      } catch (error) {
        failed.push(file);
        failure ||= fileActionError(error);
      }
    }
    setBusy(false);
    refresh();
    if (deleted.size) {
      qc.setQueryData<LeadDocument[]>(assetsOptions("file", leadId).queryKey, (previous) =>
        previous?.filter((file) => !deleted.has(file.id)),
      );
      setSelected((previous) => previous.filter((id) => !deleted.has(id)));
      toast.success(`${deleted.size} ${deleted.size === 1 ? "file" : "files"} deleted`);
    }
    setAction(failed.length ? { kind: "delete", files: failed } : null);
    if (failure) setActionError(`${failed.length} could not be deleted. ${failure}`);
  }

  const body = (
    <>
      <section className="min-w-0 space-y-3" aria-label="Lead files">
        <header className="flex flex-wrap items-center justify-between gap-2">
          {expanded ? (
            <p className="text-sm text-muted-foreground">
              {files.length} {files.length === 1 ? "document" : "documents"} · {fileSize(bytes)}
            </p>
          ) : (
            <div>
              <h3 className="text-lg font-semibold tracking-tight">Files</h3>
              <p className="text-xs text-muted-foreground">
                {files.length} {files.length === 1 ? "document" : "documents"} · {fileSize(bytes)}
              </p>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {!expanded && (
              <Button
                size="icon"
                variant="outline"
                aria-label="Expand file manager"
                title="Expand file manager"
                onClick={() => setExpanded(true)}
              >
                <Maximize2 />
              </Button>
            )}
            {canEdit && (
              <Button size="sm" onClick={() => setUpload(true)}>
                <Upload /> Upload Files
              </Button>
            )}
          </div>
        </header>

        <Tabs
          value={filter}
          onValueChange={(value) => {
            setFilter(value as Filter);
            setSelected([]);
          }}
        >
          <TabsList aria-label="File direction" className="grid h-auto w-full grid-cols-4 gap-0.5">
            {filters.map((value) => (
              <TabsTrigger
                key={value}
                value={value}
                className="min-h-8 gap-1 px-1 text-[11px] min-[400px]:text-xs"
              >
                {value === "all" ? "All" : directionLabel[value]}
                <span className="text-[10px] tabular-nums text-muted-foreground">
                  {counts[value]}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={filter} className="mt-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[8rem] grow">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
                />
                <Input
                  type="search"
                  value={search}
                  placeholder="Search files"
                  aria-label="Search files"
                  onChange={(event) => {
                    setSearch(event.currentTarget.value);
                    setSelected([]);
                  }}
                  className="h-9 pl-8"
                />
              </div>
              <select
                aria-label="Sort files"
                value={sort}
                onChange={(event) => setSort(event.currentTarget.value as Sort)}
                className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-xs focus-visible:outline-2 focus-visible:outline-ring"
              >
                {Object.entries(sorting).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <div
                className="inline-flex rounded-md border p-0.5"
                role="group"
                aria-label="File layout"
              >
                <Button
                  size="icon"
                  variant={grid ? "ghost" : "secondary"}
                  className="size-8"
                  aria-label="List view"
                  aria-pressed={!grid}
                  onClick={() => setGrid(false)}
                >
                  <List />
                </Button>
                <Button
                  size="icon"
                  variant={grid ? "secondary" : "ghost"}
                  className="size-8"
                  aria-label="Grid view"
                  aria-pressed={grid}
                  onClick={() => setGrid(true)}
                >
                  <LayoutGrid />
                </Button>
              </div>
            </div>

            {query.isLoading ? (
              <Loading />
            ) : query.error ? (
              <ErrorState error={query.error} />
            ) : rows.length === 0 ? (
              <Empty icon={FileIcon} title={files.length ? "No matching files" : "No files yet"} />
            ) : (
              <>
                <div className="flex min-h-7 flex-wrap items-center gap-2 px-1 text-xs text-muted-foreground">
                  <Checkbox
                    id="lead-files-select-all"
                    checked={
                      targets.length === rows.length
                        ? true
                        : targets.length
                          ? "indeterminate"
                          : false
                    }
                    onCheckedChange={(value) =>
                      setSelected(value === true ? rows.map((file) => file.id) : [])
                    }
                  />
                  <Label htmlFor="lead-files-select-all" className="text-xs">
                    Select all
                  </Label>
                  <span className="ml-auto tabular-nums">{rows.length} shown</span>
                </div>
                {!!targets.length && (
                  <div
                    className="flex flex-wrap items-center gap-1 rounded-lg border bg-muted/60 p-1.5"
                    role="group"
                    aria-label="Selected file actions"
                  >
                    <span className="mr-1 px-1 text-xs font-semibold">
                      {targets.length} selected
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void download(targets)}
                    >
                      <ArrowDownToLine /> Download
                    </Button>
                    {canEdit && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => show({ kind: "direction", files: targets })}
                        >
                          <ArrowUpDown /> Direction
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          className="text-destructive"
                          onClick={() => show({ kind: "delete", files: targets })}
                        >
                          <Trash2 /> Delete
                        </Button>
                      </>
                    )}
                  </div>
                )}
                <ul
                  className={cn(
                    grid
                      ? "grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-2"
                      : "divide-y overflow-hidden rounded-lg border bg-card",
                  )}
                >
                  {rows.map((file) => {
                    const type = fileType(file.mime_type);
                    const checked = selected.includes(file.id);
                    return (
                      <li
                        key={file.id}
                        className={cn(
                          "grid min-w-0 grid-cols-[auto_auto_minmax(0,1fr)_auto] items-start gap-2 p-2",
                          grid &&
                            "grid-cols-[auto_minmax(0,1fr)_auto] rounded-lg border bg-card p-3",
                          checked && "bg-primary/5",
                        )}
                      >
                        <Checkbox
                          className="mt-2.5"
                          aria-label={`Select ${file.name}`}
                          checked={checked}
                          onCheckedChange={() => toggle(file.id)}
                        />
                        <span
                          className={cn(
                            "grid size-9 place-items-center rounded-md bg-muted",
                            grid && "row-start-2 size-11",
                            type.color,
                          )}
                          title={type.label}
                        >
                          <type.icon className="size-5" aria-hidden="true" />
                          <span className="sr-only">{type.label}</span>
                        </span>
                        <div className={cn("min-w-0 py-0.5", grid && "col-span-3 row-start-3")}>
                          <button
                            type="button"
                            onClick={() => show({ kind: "preview", file })}
                            className="block max-w-full truncate rounded-sm text-left text-sm font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                            title={file.name}
                          >
                            {file.name}
                          </button>
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                              {directionName(file.direction)}
                            </Badge>
                            <span>{fileSize(file.size_bytes)}</span>
                            <time dateTime={file.created_at}>{fmtDate(file.created_at, true)}</time>
                            <span className="min-w-0 break-words">{uploader(file)}</span>
                          </div>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon"
                              variant="ghost"
                              className={cn("size-8", grid && "col-start-3 row-start-1")}
                              aria-label={`Actions for ${file.name}`}
                            >
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => show({ kind: "preview", file })}>
                              <Eye /> Preview
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={busy}
                              onSelect={() => void download([file])}
                            >
                              <ArrowDownToLine /> Download
                            </DropdownMenuItem>
                            {canEdit && (
                              <>
                                <DropdownMenuItem onSelect={() => show({ kind: "rename", file })}>
                                  <Pencil /> Rename
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() => show({ kind: "direction", files: [file] })}
                                >
                                  <ArrowUpDown /> Change direction
                                </DropdownMenuItem>
                              </>
                            )}
                            <DropdownMenuItem onSelect={() => show({ kind: "details", file })}>
                              <FileText /> File details
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => show({ kind: "share", file })}>
                              <Share2 /> Share
                            </DropdownMenuItem>
                            {canEdit && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-destructive"
                                  onSelect={() => show({ kind: "delete", files: [file] })}
                                >
                                  <Trash2 /> Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </TabsContent>
        </Tabs>
      </section>
      {canEdit && (
        <DocumentUpload
          leadId={leadId}
          open={upload}
          onOpenChange={setUpload}
          onUploaded={refresh}
        />
      )}

      <Dialog open={action?.kind === "preview"} onOpenChange={(open) => !open && setAction(null)}>
        <DialogContent className="flex h-[88dvh] max-w-5xl flex-col">
          {action?.kind === "preview" && (
            <DocumentPreview
              key={action.file.id}
              file={action.file}
              busy={busy}
              download={() => void download([action.file])}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={action?.kind === "details" || action?.kind === "share"}
        onOpenChange={(open) => !open && setAction(null)}
      >
        <DialogContent>
          {(action?.kind === "details" || action?.kind === "share") && (
            <>
              <DialogHeader>
                <DialogTitle>{action.kind === "share" ? "Share file" : "File details"}</DialogTitle>
                <DialogDescription className="break-all">{action.file.name}</DialogDescription>
              </DialogHeader>
              {action.kind === "details" ? (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&>dt]:text-muted-foreground [&>dd]:break-words">
                  <dt>Format</dt>
                  <dd>{fileType(action.file.mime_type).label}</dd>
                  <dt>Size</dt>
                  <dd>{fileSize(action.file.size_bytes)}</dd>
                  <dt>Direction</dt>
                  <dd>{directionName(action.file.direction)}</dd>
                  <dt>Uploaded</dt>
                  <dd>{fmtDate(action.file.created_at, true)}</dd>
                  <dt>Uploaded by</dt>
                  <dd>{uploader(action.file)}</dd>
                  {action.file.description && (
                    <>
                      <dt>Description</dt>
                      <dd className="whitespace-pre-wrap">{action.file.description}</dd>
                    </>
                  )}
                </dl>
              ) : (
                <DocumentShare file={action.file} />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={canEdit && (action?.kind === "rename" || action?.kind === "direction")}
        onOpenChange={(open) => !open && !busy && setAction(null)}
      >
        <DialogContent>
          {(action?.kind === "rename" || action?.kind === "direction") && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {action.kind === "rename" ? "Rename file" : "Change direction"}
                </DialogTitle>
                <DialogDescription className="break-all">
                  {action.kind === "rename"
                    ? action.file.name
                    : `${action.files.length} ${action.files.length === 1 ? "file" : "files"} selected`}
                </DialogDescription>
              </DialogHeader>
              <form className="space-y-4" onSubmit={(event) => void save(event)}>
                {action.kind === "rename" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="lead-file-name">Filename</Label>
                    <Input
                      id="lead-file-name"
                      value={name}
                      maxLength={240}
                      required
                      disabled={busy}
                      onChange={(event) => setName(event.currentTarget.value)}
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="lead-change-direction">Direction</Label>
                    <DirectionSelect
                      id="lead-change-direction"
                      value={direction}
                      onChange={setDirection}
                      disabled={busy}
                    />
                  </div>
                )}
                {actionError && (
                  <p role="alert" className="text-sm text-destructive">
                    {actionError}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setAction(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      (action.kind === "rename" &&
                        (!name.trim() || name.trim() === action.file.name))
                    }
                  >
                    Save
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={canEdit && action?.kind === "delete"}
        onOpenChange={(open) => !open && !busy && setAction(null)}
      >
        <AlertDialogContent>
          {action?.kind === "delete" && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle className="break-words">
                  {action.files.length === 1
                    ? `Delete ${action.files[0]?.name}?`
                    : `Delete ${action.files.length} files?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  The selected files will be permanently removed. Their audit history will remain.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {actionError && (
                <p role="alert" className="text-sm text-destructive">
                  {actionError}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void remove(action.files)}
                >
                  {busy ? "Deleting…" : "Delete files"}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return expanded ? (
    <Dialog open onOpenChange={(open) => !open && !upload && !action && setExpanded(false)}>
      <DialogContent className="block h-[min(90dvh,55rem)] max-w-4xl">
        <DialogHeader className="mb-3">
          <DialogTitle>Files</DialogTitle>
          <DialogDescription>{leadLabel}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  ) : (
    body
  );
}

export function DocumentPreview({
  file,
  busy,
  download,
}: {
  file: LeadDocument;
  busy: boolean;
  download: () => void;
}) {
  const supported = [
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
    "text/csv",
  ].includes(file.mime_type);
  const [state, setState] = useState<{ url?: string; error?: unknown }>({});
  useEffect(() => {
    if (!supported) return;
    let alive = true;
    let objectUrl: string | undefined;
    void assetViewUrl(file).then(
      (url) => {
        objectUrl = url;
        if (alive) setState({ url });
        else URL.revokeObjectURL(url);
      },
      (error) => {
        if (alive) setState({ error });
      },
    );
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file, supported]);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-all">{file.name}</DialogTitle>
        <DialogDescription>
          {fileType(file.mime_type).label} · {fileSize(file.size_bytes)}
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto rounded-md border bg-muted/40 p-2">
        {!supported ? (
          <p className="m-auto p-4 text-sm text-muted-foreground">Download this file to open it.</p>
        ) : state.error ? (
          <ErrorState error={state.error} />
        ) : state.url ? (
          <AssetPreview url={state.url} name={file.name} mime={file.mime_type} />
        ) : (
          <Loading />
        )}
      </div>
      <DialogFooter>
        <Button disabled={busy} onClick={download}>
          <ArrowDownToLine /> Download
        </Button>
      </DialogFooter>
    </>
  );
}

function DocumentShare({ file }: { file: LeadDocument }) {
  const url = `${window.location.origin}/leads/${file.lead_id}`;
  const text = `${file.name}\n${url}`;
  async function share(native: boolean) {
    try {
      if (native && navigator.share) {
        const objectUrl = await assetViewUrl(file);
        try {
          const response = await fetch(objectUrl);
          const attachment = new File([await response.blob()], file.name, { type: file.mime_type });
          if (navigator.canShare?.({ files: [attachment] })) {
            await navigator.share({ files: [attachment], title: file.name });
          } else {
            await navigator.share({ url, title: file.name });
          }
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      } else {
        await navigator.clipboard.writeText(url);
        toast.success("Link copied");
      }
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError"))
        toast.error(fileActionError(error));
    }
  }
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        Sharing to apps can send a copy. The lead link requires sign-in and access to the lead.
      </p>
      <Button onClick={() => void share(true)}>
        <Share2 /> Share to apps
      </Button>
      <Button variant="outline" onClick={() => void share(false)}>
        Copy lead link
      </Button>
      <Button variant="outline" asChild>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          WhatsApp
        </a>
      </Button>
    </div>
  );
}
