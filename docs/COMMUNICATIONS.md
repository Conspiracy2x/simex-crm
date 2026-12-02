# Communications configuration

## Deployment and provider selection

SIMEX CRM uses a Supabase session on the published hostname. Provider keys are read at call time
from the server. The Lovable editor can use its preview auth broker and connector. Vercel can use
direct Meta and does not need a Lovable session or Lovable key for that mode.

Configure the following per environment. Use the public and server Supabase variables from
[Deployment](./DEPLOYMENT.md). Keep the service-role key and the following credentials server-only.

| Setting | Purpose |
| --- | --- |
| `WHATSAPP_PROVIDER` | `meta` (default) for direct Cloud API or `lovable` for the existing connector. |
| `WHATSAPP_ORGANIZATION_ID` | UUID of the SIMEX organization in the environment's Supabase project. Required for either provider. |
| `META_WHATSAPP_API_VERSION` | Supported Graph API version for your Meta app, in the format `v<number>.0`. |
| `META_WHATSAPP_WABA_ID`, `META_WHATSAPP_PHONE_NUMBER_ID` | WhatsApp Business Account and phone resource IDs in Meta. The runtime and webhook identity are scoped to these IDs. |
| `META_WHATSAPP_ACCESS_TOKEN` | Server token for the approved business account, with permissions for the message and template operations you use. |
| `META_WHATSAPP_APP_SECRET`, `META_WHATSAPP_VERIFY_TOKEN` | Meta app secret used to verify signed deliveries and a distinct secret you choose for callback verification. |
| `META_WHATSAPP_COEXISTENCE` | Optional. Set `true` only after confirming the number supports phone-app coexistence. |
| `LOVABLE_API_KEY`, `WHATSAPP_API_KEY` | Required only in connector mode. Configure them on the backend serving that preview. The connector connection key also verifies its forwarded deliveries. |
| `COMM_MAILBOX_ENCRYPTION_KEY` | A stable 32-byte random key encoded as unpadded base64url. Use it for new mailbox credentials, and keep a secure recovery copy. |
| `COMM_CREDENTIALS_KEY` | Original v1 mailbox key if v1 records still exist. v2 passwords continue to use the exact original `SUPABASE_SERVICE_ROLE_KEY` for decryption. |
| `COMM_IMAP_ENDPOINTS`, `COMM_SMTP_ENDPOINTS` | Optional comma-separated allowlists of approved exact `host:port` pairs. The defaults cover the configured SIMEX hosting mailbox and Gmail. Setting an override replaces that list for its protocol. |

### Direct Meta setup and verification

1. Start with a test WABA/number and isolated Supabase. Set the direct Meta values in Vercel
   Preview. Use the app's approved API version and server token.
2. Register `https://<preview-host>/api/public/whatsapp/webhook` as the Meta callback, set the
   verification token, and subscribe the app to the intended WABA events. The GET challenge
   and POST signature are separate. If Preview has deployment protection, use an approved
   staging callback that Meta can reach.
3. Sign into the CRM as a Developer or Admin. Open Communications settings, then connect or
   refresh the configured business number. The existing registration is reused when its address
   matches. Keep the provider identity and organization aligned if you migrate a number.
4. Receive a real message, send a reply and a test template, review delivery receipts and media,
   and try a repeated delivery. Verify phone-app echoes and history separately if the number is
   eligible for coexistence. Verify the same published hostname from a fresh browser profile.
5. Promote only after those checks pass. Preserve the Lovable test connection for editor work.
   If rollback is needed, select `lovable`, restore that environment's connector variables and
   point the connector at the appropriate callback. Coordinate active subscriptions during cutover.

The literal legacy error `LOVABLE_API_KEY is not configured` indicates the server selected
connector mode and lacks its runtime key. A fresh private window needs a CRM sign-in. Direct Meta
production uses its own server variables and reports missing Meta config separately.

### Mailboxes

The current schema supports personal work mailboxes. Linking a thread shares reading according
to lead access. The owner remains the sender. CRM email uses encrypted IMAP/SMTP. Supabase Auth
mail is a separate configuration for verification and reset emails. Verify IMAP 993, SMTP 465/587
and TLS against a dedicated mailbox in the deployed staging runtime. Use supported app passwords
where required. Microsoft 365 OAuth is not implemented.

Existing v1/v2 passwords can still be read with their original keys and an approved provider
endpoint. A newly connected or reconnected mailbox uses v3 and binds its encrypted password to the
organization, owner, mailbox address, username and approved server endpoints. If a v2 service key
must rotate, plan a controlled reconnect or re-encryption with the original key available first.
Never change an approved mail endpoint without checking its ownership and network destination.

## Deferred database workflows

This stabilization change uses the checked-in schema and does not require a new database
migration. Before expanding beyond current personal email and one configured WhatsApp number:

- Add an atomic, authorization-checked registration transaction that commits the verified account,
  secret and audit together. Separate registration of verified provider accounts from the current
  direct authenticated RPC and resolve same-address races without updating another owner's account.
- Add an explicit model for organization-owned shared mailboxes and employee channel permissions.
  Enforce Developer-only shared connection management in SQL and add positive and negative
  cross-organization tests. Preserve current personal mailbox privacy.
- Scope provider status reconciliation to the registered account in SQL, including receipts that
  arrive before the outbound record. Add a durable worker claim and retry schedule if guaranteed
  progress during idle periods is required. Current webhook batches are stored before bounded
  request-driven processing.

Generate and review these changes through the shared migration workflow in AGENTS.md. Validate
a fresh staging migration and upgrade from existing staging data before proposing production work.

## References

- [Meta WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)
- [Meta webhook verification](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- [Vercel SMTP transport](https://vercel.com/kb/guide/serverless-functions-and-smtp)
