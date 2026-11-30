import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/lib/crm";
export type LeadAsset = Tables<"lead_assets">;
export const ASSET_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
export const IMAGE_MIMES = ASSET_MIMES.slice(0, 3);
export const SHARE_SECONDS = 15 * 60;
export function validateUpload(file: File, picture = false, avatar = false) {
  if (!(picture ? IMAGE_MIMES : ASSET_MIMES).includes(file.type))
    throw new Error("This file type is not supported");
  if (file.size < 1 || file.size > (avatar ? 5 : 20) * 1024 * 1024)
    throw new Error(`Choose a file between 1 byte and ${avatar ? 5 : 20} MB`);
}
export const assetsOptions = (category: "file" | "picture", leadId?: string) =>
  queryOptions({
    queryKey: ["lead-assets", category, leadId ?? "all"],
    queryFn: async () => {
      let q = supabase
        .from("lead_assets")
        .select("*")
        .eq("category", category)
        .eq("ready", true)
        .order("created_at", { ascending: false });
      if (leadId) q = q.eq("lead_id", leadId);
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
  });
export const notesOptions = queryOptions({
  queryKey: ["personal-notes"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("personal_notes")
      .select("*")
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return data ?? [];
  },
});
export const attendanceOptions = queryOptions({
  queryKey: ["attendance"],
  refetchInterval: 60000,
  queryFn: async () => {
    const { data, error } = await supabase
      .from("attendance_sessions")
      .select("*")
      .order("checked_in_at", { ascending: false })
      .limit(2000);
    if (error) throw error;
    return data ?? [];
  },
});
export function localDay(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}
export function attendanceTime(iso: string | null, timezone: string) {
  return iso
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: timezone,
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(iso))
    : "—";
}
export function workingDuration(start: string, end: string | null, now = Date.now()) {
  const minutes = Math.max(
    0,
    Math.floor(((end ? Date.parse(end) : now) - Date.parse(start)) / 60000),
  );
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export async function assetUrl(a: LeadAsset, download = false) {
  const { data, error } = await supabase.storage
    .from("lead-assets")
    .createSignedUrl(a.storage_path, SHARE_SECONDS, download ? { download: a.name } : {});
  if (error) throw error;
  return data.signedUrl;
}
/** In-app viewing: downloads with the signed-in session, so removed access stops working immediately. */
export async function assetViewUrl(a: LeadAsset) {
  const { data, error } = await supabase.storage.from("lead-assets").download(a.storage_path);
  if (error) throw error;
  return URL.createObjectURL(data);
}
export async function uploadAsset(
  file: File,
  leadId: string,
  direction: string,
  category: "file" | "picture",
) {
  validateUpload(file, category === "picture");
  const { data: a, error } = await supabase.rpc("reserve_lead_asset", {
    _lead_id: leadId,
    _name: file.name,
    _mime_type: file.type,
    _size: file.size,
    _direction: direction,
    _category: category,
  });
  if (error) throw error;
  const { error: uploadError } = await supabase.storage
    .from("lead-assets")
    .upload(a.storage_path, file, { contentType: file.type, upsert: false });
  if (uploadError) {
    await supabase.rpc("delete_lead_asset", { _id: a.id });
    throw uploadError;
  }
  const { error: completeError } = await supabase.rpc("complete_lead_asset", { _id: a.id });
  if (completeError) {
    await supabase.storage.from("lead-assets").remove([a.storage_path]);
    await supabase.rpc("delete_lead_asset", { _id: a.id });
    throw completeError;
  }
}
