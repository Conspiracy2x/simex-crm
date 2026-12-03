/** Builds RFC 5322 messages for SMTP sending; pure so it can be tested. */
export type MimeAttachment = { filename: string; mimeType: string; content: Uint8Array };
export type MimeInput = {
  from: { name?: string | null; address: string };
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  messageId: string;
  inReplyTo?: string | null;
  references?: string[];
  date?: Date;
  attachments?: MimeAttachment[];
};

const enc = new TextEncoder();

export function base64(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function wrap(b64: string) {
  return b64.replace(/.{1,76}/g, "$&\r\n");
}
export function encodeHeaderWord(value: string) {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${base64(enc.encode(value))}?=`;
}
function cleanHeader(v: string) {
  return v.replace(/[\r\n]+/g, " ").trim();
}
function formatAddress(a: { name?: string | null; address: string }) {
  const name = a.name ? cleanHeader(a.name) : "";
  if (!name) return a.address;
  // eslint-disable-next-line no-control-regex
  const safe = /^[\x20-\x7e]*$/.test(name)
    ? `"${name.replace(/["\\]/g, "\\$&")}"`
    : encodeHeaderWord(name);
  return `${safe} <${a.address}>`;
}
function filenameParam(name: string) {
  const n = cleanHeader(name).replace(/["\\]/g, "_") || "attachment";
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(n) ? `"${n}"` : `"${encodeHeaderWord(n)}"`;
}

export function buildMime(input: MimeInput, boundarySeed: string) {
  const headers = [
    `From: ${formatAddress(input.from)}`,
    `To: ${input.to.join(", ")}`,
    ...(input.cc?.length ? [`Cc: ${input.cc.join(", ")}`] : []),
    `Subject: ${encodeHeaderWord(cleanHeader(input.subject))}`,
    `Date: ${(input.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${input.messageId}`,
    ...(input.inReplyTo ? [`In-Reply-To: ${input.inReplyTo}`] : []),
    ...(input.references?.length ? [`References: ${input.references.join(" ")}`] : []),
    "MIME-Version: 1.0",
    "X-Mailer: SIMEX CRM",
  ];
  const textPart = [
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap(base64(enc.encode(input.text.replace(/\r?\n/g, "\r\n")))),
  ].join("\r\n");
  const atts = input.attachments ?? [];
  if (!atts.length) return `${headers.join("\r\n")}\r\n${textPart}`;
  const boundary = `simex_${boundarySeed.replace(/[^a-zA-Z0-9]/g, "")}`;
  const parts = [
    `--${boundary}\r\n${textPart}`,
    ...atts.map((a) =>
      [
        `--${boundary}`,
        `Content-Type: ${cleanHeader(a.mimeType) || "application/octet-stream"}; name=${filenameParam(a.filename)}`,
        `Content-Disposition: attachment; filename=${filenameParam(a.filename)}`,
        "Content-Transfer-Encoding: base64",
        "",
        wrap(base64(a.content)),
      ].join("\r\n"),
    ),
  ];
  return `${headers.join("\r\n")}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${parts.join("\r\n")}\r\n--${boundary}--\r\n`;
}

/** SMTP DATA transparency: a line starting with "." gets an extra dot. */
export function dotStuff(message: string) {
  return message.replace(/\r\n\./g, "\r\n..").replace(/^\./, "..");
}
