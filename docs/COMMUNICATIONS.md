# Communications configuration

## Workspace upgrade

The application expects the managed company communications schema on its target Supabase project.
Review [managed-workspace.sql](./communications/managed-workspace.sql) with the connected Lovable
project. Have Lovable generate the migration according to AGENTS.md and apply it only to an
isolated Supabase environment for the first run. The proposal lives outside the managed migrations
directory. No existing migration should be edited.

Important migration behavior:

- Shared WhatsApp and email grants start at **No Access** for non-Developers. The Developer can set
  View Only or Full Communication separately. Configure grants before handing the workspace to staff.
- Existing personal mailbox accounts are retired and their stored passwords removed. The original owner
  can read their existing personal history if granted email access. Those threads do not become shared.
  Use a distinct company mailbox address. Save a staging snapshot and review the legacy inventory
  before applying the migration. A rollback cannot restore deleted mailbox credentials from the app.
- Existing company conversations remain on their original sender records. A switch disconnects the
  previous account and preserves its history. The inbox's Sender account filter includes historical accounts.
- Assignments are responsibility labels. Lead permissions and conversation restrictions combine with
  channel grants. A Developer may grant someone view access without permitting them to reply.
- Test access, revocation, account switching, sync, follow-ups and delivery receipts with separate
  Developer, Admin and employee sessions in Vercel Preview before requesting production approval.

The local SQL integration fixture uses a disposable PostgreSQL instance. Apply
`tests/integration/communications-workspace-foundation.sql`, both existing communications migrations
(`20261201071851` and `20261201081445`), the workspace proposal above, then
`tests/integration/communications-workspace-roles.sql`. The fixture creates stub platform roles and
simplified tables. Run it in a fresh test database only and use real staging Supabase for full integration.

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
| `META_WHATSAPP_ADDITIONAL_PHONE_IDS` | Optional comma-separated registered numbers in the same WABA, selectable by the Developer. |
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
3. Sign into the CRM as the Developer. Open Communications settings, then connect or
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

The company mailbox uses encrypted IMAP/SMTP. Employees send through the centrally connected
mailbox and sign into the CRM only. Supabase Auth mail is a separate configuration for verification
and reset emails. Verify IMAP 993, SMTP 465/587 and TLS with a dedicated staging mailbox. Use a
provider-supported app password where required. Microsoft 365 OAuth is outside the current
IMAP/SMTP connector.

Existing v1/v2 passwords can still be read with their original keys and an approved provider
endpoint. A newly connected or reconnected mailbox uses v3 and binds its encrypted password to the
organization, owner, mailbox address, username and approved server endpoints. If a v2 service key
must rotate, plan a controlled reconnect or re-encryption with the original key available first.
Never change an approved mail endpoint without checking its ownership and network destination.

## Scheduled synchronization

Inbox refresh syncs the visible company mailbox. The server also provides a dedicated handler for
unattended sync and pending WhatsApp recovery at `/api/internal/communications/sync`. Set a
server-only `CRON_SECRET` of at least 32 characters and configure an approved scheduler to send
`GET` with an `Authorization: Bearer <secret>` header. Add a Vercel Cron entry only after confirming
the deployment plan supports the desired cadence. No schedule is created by default.

## Follow-ups and delivery

The database workspace migration extends the existing hourly CRM reminder job to send one
deduplicated follow-up notice to each eligible assignee. No new database cron schedule is required.
Direct Meta mode switches between configured phone numbers in the same business account. For
Lovable connector mode, change the linked number in Lovable and reconnect from the Developer workspace.
Webhook delivery and SMTP acceptance are distinct from the customer reading a message. Verify live
provider delivery and receipts in staging, including old-account receipts after a switch.

## References

- [Meta WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/)
- [Meta webhook verification](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- [Vercel SMTP transport](https://vercel.com/kb/guide/serverless-functions-and-smtp)
