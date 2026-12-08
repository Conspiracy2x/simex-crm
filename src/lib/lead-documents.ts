import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { ASSET_MIMES, type LeadAsset } from "./feature-data";

export const documentDirections = ["incoming", "outgoing", "internal"] as const;
export type DocumentDirection = (typeof documentDirections)[number];
export const directionLabel = {
  incoming: "Incoming",
  outgoing: "Outgoing",
  internal: "Internal",
} satisfies Record<DocumentDirection, string>;

const mimeByExtension: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
};
const documentMimes = new Set([...ASSET_MIMES, ...Object.values(mimeByExtension)]);
export const documentAccept = [
  ...documentMimes,
  ...Object.keys(mimeByExtension).map((ext) => `.${ext}`),
].join(",");

export function documentMime(file: File) {
  if (!file.name.trim() || [...file.name.trim()].length > 240)
    throw new Error("Choose a filename between 1 and 240 characters.");
  if (file.size < 1 || file.size > 20 * 1024 * 1024)
    throw new Error("Choose a file between 1 byte and 20 MB.");
  const extension = file.name.includes(".")
    ? file.name.split(".").at(-1)?.toLowerCase()
    : undefined;
  const known = extension ? mimeByExtension[extension] : undefined;
  if (documentMimes.has(file.type) && (!known || known === file.type)) return file.type;
  if (
    known &&
    [
      "",
      "application/octet-stream",
      "application/x-zip-compressed",
      "application/vnd.ms-excel",
      "text/plain",
    ].includes(file.type)
  )
    return known;
  throw new Error("This file type is not supported.");
}

type Public = Database["public"];
type AssetTable = Public["Tables"]["lead_assets"];
export type LeadDocument = LeadAsset & { description?: string | null };
type FileDatabase = Omit<Database, "public"> & {
  public: Omit<Public, "Functions"> & {
    Functions: Public["Functions"] & {
      reserve_lead_document: {
        Args: {
          _lead_id: string;
          _request_id: string;
          _name: string;
          _mime_type: string;
          _size: number;
          _direction: DocumentDirection;
          _description: string;
        };
        Returns: AssetTable["Row"];
      };
      update_lead_documents: {
        Args: { _ids: string[]; _name?: string; _direction?: DocumentDirection };
        Returns: undefined;
      };
    };
  };
};

const db = supabase as unknown as SupabaseClient<FileDatabase>;
const bucket = () => supabase.storage.from("lead-assets");

export async function uploadDocument(
  file: File,
  leadId: string,
  requestId: string,
  direction: DocumentDirection,
  description: string,
) {
  const mime = documentMime(file);
  const { data: asset, error } = await db.rpc("reserve_lead_document", {
    _lead_id: leadId,
    _request_id: requestId,
    _name: file.name,
    _mime_type: mime,
    _size: file.size,
    _direction: direction,
    _description: description,
  });
  if (error) throw error;
  if (!asset) throw new Error("Could not reserve the file upload.");
  if (asset.ready) return;

  const upload = await bucket().upload(asset.storage_path, file, {
    contentType: mime,
    upsert: false,
  });
  // Storage or the completion response may have succeeded before a network failure.
  const complete = await supabase.rpc("complete_lead_asset", { _id: asset.id });
  if (complete.error) throw upload.error ?? complete.error;
}

export async function updateDocuments(
  ids: string[],
  change: { name?: string; direction?: DocumentDirection },
) {
  const result = await db.rpc("update_lead_documents", {
    _ids: ids,
    ...(change.name !== undefined ? { _name: change.name } : {}),
    ...(change.direction ? { _direction: change.direction } : {}),
  });
  if (result.error) throw result.error;
}

export async function deleteDocument(asset: LeadAsset) {
  const stored = await bucket().remove([asset.storage_path]);
  if (stored.error) throw stored.error;
  const result = await supabase.rpc("delete_lead_asset", { _id: asset.id });
  if (result.error) throw result.error;
}

function saveDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function downloadBlob(asset: LeadAsset) {
  const { data, error } = await bucket().download(asset.storage_path);
  if (error) throw error;
  return data;
}

export async function downloadDocuments(assets: LeadAsset[]) {
  const [first] = assets;
  if (!first) return;
  if (assets.length === 1) {
    saveDownload(await downloadBlob(first), first.name);
    return;
  }

  if (assets.reduce((sum, asset) => sum + asset.size_bytes, 0) > 200 * 1024 * 1024)
    throw new Error("Select up to 200 MB per download, or download the files individually.");

  const { Zip, ZipPassThrough } = await import("fflate");
  const chunks: BlobPart[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(Uint8Array.from(chunk));
  });
  const names = new Set<string>();
  for (const asset of assets) {
    // Keep archive entries flat, safe to extract, and unique across case-insensitive filesystems.
    const base =
      Array.from(asset.name, (character) => (character.charCodeAt(0) < 32 ? "_" : character))
        .join("")
        .replace(/[<>:"/\\|?*]/gu, "_")
        .replace(/^[. ]+|[. ]+$/gu, "") || "file";
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const extension = dot > 0 ? base.slice(dot) : "";
    let name = base;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++)
      name = `${stem} (${suffix})${extension}`;
    names.add(name.toLowerCase());
    const contents = await downloadBlob(asset);
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(new Uint8Array(await contents.arrayBuffer()), true);
  }
  zip.end();
  saveDownload(new Blob(chunks, { type: "application/zip" }), "lead-files.zip");
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = bytes < 1024 ** 2 ? 1 : bytes < 1024 ** 3 ? 2 : 3;
  return `${(bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${["B", "KB", "MB", "GB"][unit]}`;
}

export function fileActionError(error: unknown) {
  return error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : "Try again.";
}
