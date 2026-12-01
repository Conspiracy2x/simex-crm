/** AES-GCM encryption for mailbox passwords; the key never leaves the server. */
async function key() {
  const secret = process.env["COMM_CREDENTIALS_KEY"];
  if (!secret || secret.length < 32) throw new Error("COMM_CREDENTIALS_KEY is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
const toB64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
export async function encryptSecret(plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return `v1:${toB64(out)}`;
}
export async function decryptSecret(stored: string) {
  if (!stored.startsWith("v1:")) throw new Error("Unknown credential format");
  const raw = new Uint8Array(Buffer.from(stored.slice(3), "base64"));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, await key(), raw.subarray(12));
  return new TextDecoder().decode(pt);
}
