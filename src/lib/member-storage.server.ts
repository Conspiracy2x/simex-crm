import type { SupabaseClient } from "@supabase/supabase-js";

export type PreservedFile = {
  id: string;
  bucket: "lead-assets" | "crm-customer-logos";
  source: string;
  destination: string;
  state: string;
};
type StorageStep = (id: string, action: "check" | "switch" | "removed") => Promise<string>;

// A failed copy or byte mismatch never removes the original. The durable SQL
// manifest makes an interruption after the reference switch safe to resume.
export async function preserveMemberFile(
  db: Pick<SupabaseClient, "storage">,
  org: string,
  file: PreservedFile,
  step: StorageStep,
) {
  const validPath = (path: string) =>
    path.startsWith(org + "/") &&
    /^[a-f0-9-]{36}\/[a-f0-9-]{36}\/[a-f0-9-]{36}(\.(png|jpg|webp))?$/.test(path);
  if (
    !["lead-assets", "crm-customer-logos"].includes(file.bucket) ||
    !validPath(file.source) ||
    !validPath(file.destination) ||
    file.source === file.destination ||
    file.source.split("/")[1] !== file.destination.split("/")[1]
  )
    throw new Error("Invalid preservation manifest");
  const bucket = db.storage.from(file.bucket);
  let state = await step(file.id, "check");
  if (state === "pending") {
    try {
      const original = await bucket.download(file.source);
      if (original.error || !original.data || original.data.size > 21 * 1024 * 1024)
        throw new Error("Original file unavailable or exceeds verification limit");
      // Copy preserves content type and cache metadata using the supported API.
      // If an earlier request already copied the object, verify that copy.
      const copy = await bucket.copy(file.source, file.destination);
      const saved = await bucket.download(file.destination);
      if (saved.error || !saved.data || saved.data.size !== original.data.size)
        throw new Error(copy.error ? "Storage copy failed" : "File verification failed");
      const originalHash = await crypto.subtle.digest("SHA-256", await original.data.arrayBuffer());
      const savedHash = await crypto.subtle.digest("SHA-256", await saved.data.arrayBuffer());
      if (new Uint8Array(originalHash).some((value, i) => value !== new Uint8Array(savedHash)[i]))
        throw new Error("File verification failed");
      if (original.data.type !== saved.data.type)
        throw new Error("File metadata verification failed");
      state = await step(file.id, "switch");
    } catch (error) {
      // Another retry may already have completed the copy while this request was active.
      state = await step(file.id, "check");
      if (state !== "switched" && state !== "removed") throw error;
    }
  }
  if (state === "switched") {
    const { error } = await bucket.remove([file.source]);
    if (error) {
      // An ambiguous network response may follow a completed removal.
      if ((await step(file.id, "removed")) !== "removed") throw error;
    } else if ((await step(file.id, "removed")) !== "removed") {
      throw new Error("Source removal not verified");
    }
  } else if (state !== "removed") {
    throw new Error("File preservation incomplete");
  }
}
