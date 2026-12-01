/** WhatsApp Business calls through the Lovable connector gateway (server only). */
const GATEWAY_URL = "https://connector-gateway.lovable.dev/whatsapp";

function credentials() {
  const lovable = process.env["LOVABLE_API_KEY"];
  const whatsapp = process.env["WHATSAPP_API_KEY"];
  if (!lovable) throw new Error("LOVABLE_API_KEY is not configured");
  if (!whatsapp) throw new Error("WHATSAPP_API_KEY is not configured");
  return { lovable, whatsapp };
}

export function waHeaders(extra?: Record<string, string>) {
  const c = credentials();
  return { Authorization: `Bearer ${c.lovable}`, "X-Connection-Api-Key": c.whatsapp, ...extra };
}

export type WaResult = { ok: boolean; status: number; body: unknown; text: string };

export async function waRequest(path: string, init: RequestInit = {}): Promise<WaResult> {
  const res = await fetch(`${GATEWAY_URL}${path}`, {
    ...init,
    headers: { ...waHeaders(), ...(init.headers as Record<string, string> | undefined) },
    signal: init.signal ?? AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) console.error(`WhatsApp gateway request failed [${res.status}] ${path}: ${text.slice(0, 500)}`);
  return { ok: res.ok, status: res.status, body, text };
}

export function waErrorMessage(r: WaResult) {
  const err = (r.body as { error?: { message?: string; error_user_msg?: string; code?: number } } | null)?.error;
  const msg = err?.error_user_msg ?? err?.message ?? r.text.slice(0, 200);
  return `WhatsApp rejected the message (${r.status}${err?.code ? `, code ${err.code}` : ""}): ${msg || "no details"}`;
}

export async function sendWhatsApp(payload: Record<string, unknown>) {
  return waRequest("/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });
}

export async function uploadWhatsAppMedia(bytes: Uint8Array, mimeType: string, filename: string) {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mimeType);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), filename);
  return waRequest("/media", { method: "POST", body: form, signal: AbortSignal.timeout(30000) });
}

/** Reads a response body with a hard byte limit, cancelling as soon as it is exceeded. */
export async function readBounded(res: Response, maxBytes: number) {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("File is larger than the allowed size");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

export async function downloadWhatsAppMedia(mediaId: string, maxBytes: number) {
  const meta = await waRequest(`/media/${encodeURIComponent(mediaId)}`);
  if (!meta.ok) throw new Error(`Media lookup failed (${meta.status})`);
  const info = meta.body as { url?: string; mime_type?: string; file_size?: number } | null;
  if (!info?.url) throw new Error("Media URL missing");
  if (info.file_size && info.file_size > maxBytes) return { tooLarge: true as const, size: info.file_size };
  const res = await fetch(`${GATEWAY_URL}/media_download`, {
    headers: waHeaders({ "X-WhatsApp-Media-URL": info.url }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Media download failed (${res.status}): ${t.slice(0, 200)}`);
  }
  const bytes = await readBounded(res, maxBytes);
  return {
    tooLarge: false as const,
    bytes,
    mimeType: (res.headers.get("content-type") ?? info.mime_type ?? "application/octet-stream").split(";")[0]!.trim(),
    size: bytes.byteLength,
  };
}
