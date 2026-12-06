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
  email history remains private to its original owner. A Developer can explicitly convert a legacy
  registration for a company address.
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

Run `bun run test:db` to load the workspace migrations and role fixtures into a disposable
PostgreSQL database. Use a local or isolated Supabase instance and synthetic accounts for provider
integration testing.

## Convert a private or legacy company address

With the [mailbox conversion migration](../supabase/migrations/20261203102734_company_mailbox_conversion.sql)
in place, open **Communications → Settings → Company mailbox** as a Developer. If a mailbox is
already connected, select **Switch company mailbox**. Enter the address and credentials and choose
**Connect mailbox**. If registrations conflict, review the listed
accounts and select **Convert to Company Mailbox** to verify the provider credentials and authorize
the switch. Cancel leaves the registrations and current sender in place.

The conversion reuses the private registration when it is the only match. When a company record
already exists for the address, it becomes the sender and the other records stay as disconnected
archives. Original messages, attachment paths and conversation IDs stay in place. Private threads
and replies to them remain subject to private access checks. Conversion never grants sharing access.
New company email follows the existing employee permissions.

Converted mailboxes start syncing from a verified IMAP cutoff. Mail already in webmail stays there.
A rebuilt or newly discovered folder establishes a fresh cutoff before the CRM imports new mail.
A conversion or reconnect invalidates the previous worker’s sync checkpoint writes.

Use **Sync** in Communications to fetch new mail while the scheduled sync is being configured.
Give employees **Full Communication** to send or reply, or **View Only** to read. A linked lead
still requires its normal permissions. The **Private history** label identifies pre-conversion
threads that can be read by their original authorized owner. The Developer manages assignments
and restrictions on company conversations. The private label, reply notices, and company controls
use the conversation scope returned by `20261203105350_company_conversation_permissions.sql`.
Apply that migration only after explicit production approval.

## Official office WhatsApp setup

1. In Meta for Developers, use the business-owned SIMEX app with WhatsApp and Facebook Login for
   Business. Create a Login for Business configuration using the **WhatsApp Embedded Signup**
   variation and a system-user access token. Grant `whatsapp_business_management` and
   `whatsapp_business_messaging`. Add `business_management` only if Meta requires it for the
   chosen configuration. Run a role-based test in Development mode. For employees outside app
   roles, put the app in Live mode after completing the applicable business verification,
   Tech Provider/access verification and App Review for Advanced Access. Confirm that the Meta
   business portfolio grants each employee legitimate access to their office number.
2. In **Facebook Login for Business → Settings → Client OAuth settings**, enable Client OAuth,
   Web OAuth, Enforce HTTPS, Embedded Browser OAuth, Strict Mode for redirect URIs and Login with
   the JavaScript SDK. Add the approved HTTPS CRM URL to **Allowed Domains** and **Valid OAuth
   Redirect URIs** as directed by Meta. Use a stable URL and an approved separate Meta app/provider number
   for any test environment. An arbitrary preview origin is not automatically authorized. Set up
   Meta billing for the WABA if required for the intended messaging.
3. In the WhatsApp product configuration, verify the public `/api/public/whatsapp/webhook`
   callback with the same verification token configured in Vercel. Subscribe the WhatsApp Business
   Account object to `messages` and `account_update`. Add `smb_message_echoes`,
   `smb_app_state_sync` and `history` for Coexistence. Keep the existing scheduled worker running
   to recover deferred processing. The CRM checks the app-level callback and required fields, then
   confirms the WABA-level app subscription for each new connection.
4. In **Vercel → Project Settings → Environment Variables**, set the following in the approved
   deployment scope. Keep secrets out of `VITE_*`, client code and repository files. The app ID,
   Signup configuration ID and Graph version are intentionally shared with authenticated employees
   to initialize the official SDK.

   | Variable | Purpose |
   | --- | --- |
   | `WHATSAPP_PROVIDER=meta` | Use official Meta in production |
   | `META_WHATSAPP_APP_ID` | SIMEX Meta App ID |
   | `META_WHATSAPP_SIGNUP_CONFIG_ID` | Facebook Login for Business configuration ID |
   | `META_WHATSAPP_API_VERSION` | Graph API version supported by the Meta app, such as `v26.0` |
   | `META_WHATSAPP_APP_SECRET` | App authentication, code exchange and webhook signing |
   | `META_WHATSAPP_VERIFY_TOKEN` | Secret shared with Meta for webhook verification |
   | `META_WHATSAPP_WEBHOOK_URL` | Exact public HTTPS callback registered in Meta |
   | `COMM_MAILBOX_ENCRYPTION_KEY` | Existing stable 32-byte base64url v3 key, without padding |
   | `SUPABASE_SERVICE_ROLE_KEY` | Existing service credential for encrypted storage and webhook processing |
   | `CRON_SECRET` | Existing scheduler authorization secret |

5. After your manual rollout, open **Communications → Settings → Integration readiness** as a
   Developer. Check the Meta callback and fields, existing Supabase environment and scheduler
   heartbeat. Then have an employee sign in to the CRM and click **Connect WhatsApp**. Select
   their business portfolio and office number in the Meta window. For an eligible number already
   on the Business app, choose the existing app option and follow the handset authorization
   prompts. Select history sharing in Meta if approved. The employee does not need a Lovable
   session or provider credentials.
   In the WhatsApp tab, **Signup diagnostics** shows the Developer the current browser
   attempt's SDK, popup, callback, code exchange and account save status. It records fixed status
   labels without codes, tokens or provider payloads. If the SDK is ready but no popup is observed,
   check the browser's popup permissions and the approved production origin in Meta.
   Embedded Signup v5 enables Business App Coexistence by default and returns v5 session
   information independently of the configured Graph API version.

6. With an authorized test employee and office number, cancel the popup and check that existing
   settings are preserved. Connect in a standard browser, then reconnect from an incognito browser
   with popups allowed. Verify inbound and outbound messages, delivery/read status, attachments
   and an approved template. For Coexistence, send on the handset and check for one CRM echo;
   send from the CRM and verify the message on the phone. Check the import status and received
   batches. With a second employee, confirm the first account cannot be claimed or used. Check that
   a Developer sees only connection status and lead-linked history. Finally disconnect or switch
   and verify that the historic messages, attachments and sender remain on the original lead.

The CRM exchanges each authorization code with Meta on the server. The existing v3 ciphertext in
the server-only Supabase secret table binds the token to its organization, employee, WABA and
phone. Keep the existing encryption key. For eligible standard Cloud API registrations, the server
derives a stable two-step verification PIN from that key and the verified app/phone identity. If
Meta requires a pre-existing PIN, resolve it through WhatsApp Manager. Existing manual connections
continue using their current v3 tokens until disconnected or reauthorized. `COMM_CREDENTIALS_KEY`
is only for legacy v1 mailbox records. Legacy v2 still uses its original service-role key.

Meta accepts history requests asynchronously and is the source of eligibility, consent, supported
message types and import limits. The CRM requests contacts and eligible message history, then shows
whether Meta accepted the request and when the existing worker last saved a history batch. The CRM
does not create leads from the phone contact directory. Historical media may arrive as placeholders.
CRM disconnect disables access and removes the stored credential while preserving history. Use
Meta's business settings if you need to offboard Coexistence or revoke the external app connection.
If Lovable-forwarded legacy receipts are still needed during cutover, retain their archive settings.
Employee connection, sending and receiving use Meta directly.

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

The worker is `GET https://simex-crm.vercel.app/api/internal/communications/sync`. The CRM uses
one production scheduler. Its application lease prevents overlapping scheduled work across server
instances. Manual sync is still protected by the mailbox lease. Realtime prompts active inboxes
to refresh, and a visible page periodically checks for changes if the broadcast was missed.

### Approval and prerequisites

1. Compare the production migration ledger and approve application of
   `20261203105350_company_conversation_permissions.sql`, then
   `20261205112106_communications_scheduler_lease.sql`. Apply each via the normal migration
   tooling and confirm PostgREST can resolve the new service-only scheduler RPCs. Verify current
   company and historical private email access with controlled users.
2. Release the worker after the lease migration. It requires its lease RPCs and will return
   503 without them. Set Vercel Production's server-only `CRON_SECRET` to a random value at least
   32 characters long. Confirm the deployed function's duration cap is below the 15-minute lease.
3. Inventory Supabase Cron, Vercel Cron and any external scheduler before enabling another. The
   reminders job is separate. Use a one-minute schedule initially only after a supervised call
   completes comfortably within the configured HTTP timeout. Check subsequent runs for failures,
   partial imports, busy responses, heartbeat freshness and queue growth.

### Scheduler configuration and verification

Use an approved scheduler that keeps the worker bearer in its private runtime secret store.
On a Vercel plan that supports minute scheduling, use the existing Vercel project and add a
single Cron Job for `/api/internal/communications/sync`. Vercel sends the configured Production
`CRON_SECRET` as a bearer header. If the plan cannot run minute schedules, use an approved
external HTTPS scheduler that supports a private secret and never logs authorization headers.
Supabase documents that pg_net queues plaintext authorization headers and its managed grants
cannot be reconfigured per project. Vault encryption does not cover the queued header, so do
not route the dedicated production bearer through that queue.
[Supabase pg_net queue security](https://supabase.com/kb/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357)

- Confirm the existing Vercel Production secret is configured without copying it to source or
  diagnostics. An authenticated `HEAD` returns 204 without mail retrieval, leasing or heartbeat
  writes. An unauthorized request returns 401.
- After approval, start with a supervised authenticated `GET` and measure the worker's
  `elapsedMs` against the caller's timeout and the Vercel execution cap. Enable a single
  schedule at 60 seconds only if the measured budget is sufficient. Use two minutes when
  a longer cadence is needed and supported. Preserve the hourly reminders job.
- Confirm consecutive results and advancing heartbeats. The response distinguishes checked,
  completed, busy, partial and deferred mailboxes from the number of imported messages.
  A 200 response can include partial progress or zero new messages. A 409 indicates an active
  worker lease. A 503 indicates a worker or heartbeat failure. Check each connected mailbox's
  last attempt, last completed scan and error status.
- Test with an approved email while CRM tabs are closed and again while an authorized inbox is
  open. Check the mailbox checkpoint, inbox, unread count, notifications and deduplication.
  Pause only the Communications scheduler if authorization or integrity checks fail.

## Stabilization rollout

Apply `20261203061700_communications_stabilization.sql` only after production schema approval, then
release the application through upstream. It adds the paginated inbox, organization settings RPC,
readiness and history-review functions, and durable Meta claims. Keep the prior application deployed
until the migration is recorded. Run `bun run test:db` for a disposal-only check with no credentials.


## Provider references

- [Meta Embedded Signup setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation/)
- [Meta Embedded Signup versions](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions)
- [Meta WhatsApp Business Platform](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview)
- [Meta Tech Provider requirements](https://developers.facebook.com/docs/development/release/tech-providers/)

- [Meta Cloud API phone numbers](https://www.postman.com/meta/whatsapp-business-platform/request/e9ady51/get-phone-numbers)
- [Meta WABA subscriptions](https://www.postman.com/meta/whatsapp-business-platform/request/26gui66/subscribe-to-a-waba)
- [Vercel Cron security](https://vercel.com/docs/cron-jobs/manage-cron-jobs)
