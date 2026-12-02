/**
 * AES-GCM encryption for mailbox passwords; keys never leave the server.
 * v2 (current): key derived with HKDF from the backend's server-only service key, which every
 * server runtime already needs, so hosted previews and the published site can always store passwords.
 * v1 (legacy, read-only): key from COMM_CREDENTIALS_KEY, which some hosted runtimes do not receive.
 */
const enc = new TextEncoder();

async function v2Key() {
  const base = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!base)
    throw new Error(
      "Secure password storage is not available on this server: set SUPABASE_SERVICE_ROLE_KEY",
    );
  const material = await crypto.subtle.importKey("raw", enc.encode(base), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: enc.encode("simex-crm/comm-credentials"),
      info: enc.encode("v2"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function v1Key() {
  const secret = process.env["COMM_CREDENTIALS_KEY"];
  if (!secret || secret.length < 32)
    throw new Error(
      "This mailbox needs its password again. Reconnect it in Communication settings.",
    );
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

const toB64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

export async function encryptSecret(plain: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await v2Key(), enc.encode(plain)),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return `v2:${toB64(out)}`;
}

export async function decryptSecret(stored: string) {
  const version = stored.slice(0, 3);
  if (version !== "v1:" && version !== "v2:") throw new Error("Unknown credential format");
  const raw = new Uint8Array(Buffer.from(stored.slice(3), "base64"));
  const key = version === "v2:" ? await v2Key() : await v1Key();
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.subarray(0, 12) },
    key,
    raw.subarray(12),
  );
  return new TextDecoder().decode(pt);
}

// Bind newly saved passwords to the provider settings that were verified at connection time.
async function mailboxKey() {
  const value = process.env["COMM_MAILBOX_ENCRYPTION_KEY"]?.trim();
  const key = value && /^[A-Za-z0-9_-]{43}$/.test(value) ? Buffer.from(value, "base64url") : null;
  if (!key || key.length !== 32)
    throw new Error("Secure mailbox storage needs a server encryption key.");
  return crypto.subtle.importKey("raw", new Uint8Array(key), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptMailboxSecret(plain: string, binding: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(binding) },
    await mailboxKey(),
    enc.encode(plain),
  );
  return `v3:${Buffer.concat([iv, new Uint8Array(ciphertext)]).toString("base64")}`;
}

export async function decryptMailboxSecret(stored: string, binding: string) {
  if (!stored.startsWith("v3:")) return decryptSecret(stored);
  const raw = new Uint8Array(Buffer.from(stored.slice(3), "base64"));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.subarray(0, 12), additionalData: enc.encode(binding) },
    await mailboxKey(),
    raw.subarray(12),
  );
  return new TextDecoder().decode(plain);
}
