# Lead-centric communications

## Staging and migration

The [Communications workspace migration](../supabase/migrations/20261203052610_communications_workspace.sql)
requires the existing communications migrations `20261201071851` and `20261201081445` and the existing
lead and reminder schema. Apply it once through the Supabase migration workflow. Before a production
rollout, verify the migration history and target project, confirm a current backup, and obtain explicit
approval for the production schema change.

- Historical shared WhatsApp senders are archived with their original messages, lead links, timestamps,
  and attachments. A verified employee can reconnect the number to a separate employee-owned account.
  Unlinked legacy conversations are withheld from developer and employee inboxes.
- Private legacy email accounts are disconnected. Credentials and messages are retained, and personal
  email history remains private to its original owner. Connect a distinct corporate mailbox.
- Employee WhatsApp account rows survive employee removal. The employee name on account history
  and the sender on existing and new messages are preserved. Suspended employees cannot use their
  connection. Begin employee onboarding after the schema is in place.
- The existing lead-transfer workflow remains the authority for ownership, team and collaborator
  access. It already reassigns applicable open tasks and preserves completed work. Communications
  history uses the same live access checks. Realtime sends an organization-scoped invalidation
  signal without publishing messages or lead details.
- Email grants remain Developer-managed and start at No Access for non-Developers. A Developer can
  restrict corporate email conversations. A lead-linked conversation also follows lead access.
- Additional normalized phone numbers and email addresses are scoped to the lead. Multiple leads can
  share an address. Ambiguous matches remain unlinked until corrected by an authorized user.

The local PostgreSQL fixture is loaded in this order: the disposable foundation fixture
(`tests/integration/communications-workspace-foundation.sql`), the two existing communications
migrations, the workspace migration, then `tests/integration/communications-workspace-roles.sql`.
Use an empty test database. Run the real application integration suite with a local or isolated
Supabase instance and synthetic accounts.

## Official office WhatsApp setup

1. Set the SIMEX Meta app's server-only `META_WHATSAPP_APP_ID`, `META_WHATSAPP_APP_SECRET`,
   `META_WHATSAPP_API_VERSION`, and `META_WHATSAPP_VERIFY_TOKEN` in the deployment environment.
   Configure the verified callback at `/api/public/whatsapp/webhook` and subscribe to WhatsApp
   message and delivery events. Enable supported coexistence events in Meta as appropriate.
2. Register each office number with Meta Cloud API. For Business Coexistence, complete Meta's eligible
   WhatsApp Business app onboarding. This workspace connects already authorized numbers. It does not
   enroll phone numbers or run Embedded Signup from the CRM.
3. The employee signs in to SIMEX CRM and enters their Meta Phone Number ID, WhatsApp Business Account
   ID and a token authorized for the CRM's Meta app. Limit token access to that employee's legitimate
   business assets. The server checks the number and WABA through Meta, subscribes the app, and
   accepts the connection only after it sees the configured app subscription.
4. Test inbound messages, outbound sends, read/delivery updates, media, and approved templates.
   For Coexistence, explicitly check CRM sends and mobile message echoes for the same number.
   History import availability and coverage depend on Meta's onboarding and policy.
5. Use a fresh browser profile, sign in to the CRM, and repeat the connection and send test on
   the Vercel preview domain. The employee flow calls official Meta endpoints using the validated
   per-account token. It does not require Lovable to supply a key or an editor session.

The browser submits credentials over HTTPS. Only encrypted per-account ciphertext is kept in the
server-only Supabase secret table. Set `COMM_MAILBOX_ENCRYPTION_KEY` to the stable 32-byte base64url
key used by v3 encryption. WhatsApp binds ciphertext to organization, employee, WABA and phone;
corporate email binds it to the mailbox settings. Keep the key out of browser build variables.
`COMM_CREDENTIALS_KEY` is only for legacy v1 mailbox records. Legacy v2 still uses its original
service-role key for decoding.

If Lovable-forwarded legacy receipts are still needed during cutover, retain its existing archive
settings for those deliveries only. Lovable editor preview and the Vercel deployment can both use
direct Meta for employee accounts. Never reuse a production credential in a preview environment.

## Corporate email

Only the Developer connects or switches the corporate sender and manages email grants. Authorized
employees sign in to SIMEX CRM and use the connected sender. The employee who sent each outgoing
message is recorded. Provide the company IMAP/SMTP server and supported password or app password.
Microsoft 365 OAuth is outside the existing IMAP/SMTP connector. Supabase Auth mail for login links
and password resets is configured independently.

## Readiness and historical review

Open Communications settings as a Developer to see missing server variable names, connected account
counts, scheduler heartbeat and queued delivery totals. Check the heartbeat for freshness after
configuring the scheduler. A saved connection is separate from a verified send or receive test.
Existing v1/v2 ciphertext still needs its original key material. Re-encrypt or reconnect those
mailboxes in an approved operation before rotating the old key. Retain the current v3 encryption key.

The historical review previews exact company matches and shows masked references for unmatched or
ambiguous archived company WhatsApp threads. Verify the client before pasting a lead URL for a manual
link. Confirm each association explicitly. Private mail and employee-owned inboxes remain outside
this workflow. No historical link runs with the migration.

## Scheduled sync

For unattended sync, set a server-only `CRON_SECRET` of at least 32 characters and configure an
approved scheduler to send GET with `Authorization: Bearer <secret>` to
`/api/internal/communications/sync`. The endpoint handles corporate email and durable WhatsApp
recovery and records its last completion and failure count in Communications settings. Configure one
scheduler in the existing hosting environment after approval. Only queued Meta deliveries are
automatically retried. They use a claim lease and stop automatic retries after ten failures. Legacy
gateway deliveries remain stored for operator review. Do not replay them as a batch or reroute them
to an employee-owned account. Record the original account and disposition of each legacy delivery.

## Stabilization rollout

Apply `20261203061700_communications_stabilization.sql` only after production schema approval, then
release the application through upstream. It adds the paginated inbox, organization settings RPC,
readiness and history-review functions, and durable Meta claims. Keep the prior application deployed
until the migration is recorded. Run `bun run test:db` for a disposal-only check with no credentials.


## Provider references

- [Meta Cloud API phone numbers](https://www.postman.com/meta/whatsapp-business-platform/request/e9ady51/get-phone-numbers)
- [Meta WABA subscriptions](https://www.postman.com/meta/whatsapp-business-platform/request/26gui66/subscribe-to-a-waba)
- [Vercel Cron security](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
