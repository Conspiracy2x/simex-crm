import { queryOptions } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** Only cache image bytes obtained through the current viewer's authenticated storage session. */
export function avatarAccessFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  return (
    [400, 401, 403, 404].includes(Number(e.statusCode ?? e.status)) ||
    /unauthorized|forbidden|not found|access denied|row.level security/i.test(
      String(e.message ?? ""),
    )
  );
}

async function readAvatar(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from("profile-pictures").download(path);
  // A denied or removed object must replace any previously cached bytes.
  // Transient errors, by contrast, preserve the last successfully loaded photo.
  if (error && avatarAccessFailure(error)) return null;
  if (error) throw error;
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read profile picture"));
    reader.readAsDataURL(data);
  });
  // Reject invalid/corrupt responses before caching them as successful images.
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Could not load profile picture"));
    image.src = url;
  });
  return url;
}

export function profileAvatarOptions(viewer: string | null, path?: string | null) {
  return queryOptions({
    queryKey: ["profile-avatar", viewer, path ?? null],
    enabled: !!viewer && !!path,
    queryFn: () => readAvatar(path!),
    staleTime: 60_000,
    retry: (attempt, error) => attempt < 2 && !avatarAccessFailure(error),
    refetchInterval: (query) =>
      query.state.status === "error" && !avatarAccessFailure(query.state.error) ? 30_000 : false,
  });
}

export function visibleProfileAvatar(
  path: string | null | undefined,
  legacy: string | null | undefined,
  query?: { data?: string | null | undefined; error?: unknown },
): string | undefined {
  // Never bypass a denied private storage download with an older legacy URL.
  if (path) return avatarAccessFailure(query?.error) ? undefined : (query?.data ?? undefined);
  return legacy || undefined;
}
