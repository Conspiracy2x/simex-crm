import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, crmTable } from "@/lib/customer-workflows";

export const customerLogoBucket = () => supabase.storage.from("crm-customer-logos");

export function useCustomerLogos(ids: string[]) {
  const list = [...new Set(ids)].sort();
  return useQuery({
    queryKey: ["crm-customer-logos", list],
    enabled: list.length > 0,
    staleTime: 60000,
    queryFn: async ({ signal }) => {
      const paths: Record<string, string> = {};
      for (let start = 0; start < list.length; start += 100) {
        const { data, error } = await crmTable("crm_customer_logos")
          .select("lead_id,storage_path")
          .in("lead_id", list.slice(start, start + 100))
          .abortSignal(signal);
        if (error) throw new Error(error.message);
        for (const row of data ?? []) paths[String(row["lead_id"])] = String(row["storage_path"]);
      }
      return paths;
    },
  });
}

export async function optimizeCustomerLogo(file: File) {
  if (
    !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
    file.size < 1 ||
    file.size > 8 * 1024 * 1024
  ) {
    throw new Error("Choose a PNG, JPEG or WebP image under 8 MB.");
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("This file is not a readable image.");
  });
  try {
    if (Math.min(image.width, image.height) < 8 || Math.max(image.width, image.height) > 4096) {
      throw new Error("Logo dimensions must be between 8 and 4096 pixels.");
    }
    const scale = Math.min(1, 320 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image optimization is unavailable.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) =>
          result && result.size <= 1024 * 1024
            ? resolve(result)
            : reject(new Error("Logo optimization failed.")),
        "image/webp",
        0.9,
      ),
    );
  } finally {
    image.close();
  }
}

export async function saveCustomerLogo(
  org: string,
  lead: string,
  previous: string | null,
  image: Blob | null,
) {
  const path = image
    ? `${org}/${lead}/${crypto.randomUUID()}.${image.type === "image/png" ? "png" : "webp"}`
    : null;
  if (path && image) {
    const { error } = await customerLogoBucket().upload(path, image, { contentType: image.type });
    if (error) throw error;
  }
  let old: string | null;
  try {
    old = await crmRpc<string | null>("crm_set_customer_logo", {
      _lead: lead,
      _path: path,
      _expected: previous,
    });
  } catch (error) {
    if (path) await customerLogoBucket().remove([path]);
    throw error;
  }
  if (old) await customerLogoBucket().remove([old]);
}
