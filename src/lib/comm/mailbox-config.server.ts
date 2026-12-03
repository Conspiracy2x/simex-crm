const defaultImap = ["premium149.web-hosting.com:993", "imap.gmail.com:993"];
const defaultSmtp = [
  "premium149.web-hosting.com:465",
  "premium149.web-hosting.com:587",
  "smtp.gmail.com:465",
  "smtp.gmail.com:587",
];

function allowed(name: string, defaults: string[], host: string, port: number) {
  const configured = process.env[name]?.split(",").map((entry) => entry.trim().toLowerCase());
  return (configured ?? defaults).includes(`${host.toLowerCase()}:${port}`);
}

export function validateMailboxHosts(
  imapHost: string,
  imapPort: number,
  smtpHost: string,
  smtpPort: number,
) {
  if (
    !allowed("COMM_IMAP_ENDPOINTS", defaultImap, imapHost, imapPort) ||
    !allowed("COMM_SMTP_ENDPOINTS", defaultSmtp, smtpHost, smtpPort)
  ) {
    throw new Error(
      "That mail server is not configured for SIMEX CRM. Ask a Developer to approve the provider.",
    );
  }
}

export function mailboxBinding(
  organizationId: string,
  userId: string | null,
  address: string,
  settings: {
    imap_host: string;
    imap_port: number;
    smtp_host: string;
    smtp_port: number;
    username: string;
  },
) {
  return JSON.stringify([
    organizationId,
    userId,
    address.trim().toLowerCase(),
    settings.imap_host.toLowerCase(),
    settings.imap_port,
    settings.smtp_host.toLowerCase(),
    settings.smtp_port,
    settings.username,
  ]);
}
