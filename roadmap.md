# SIMEX CRM roadmap

## GitHub to Vercel deployment
- [x] Check the shared branch, deployment settings and required Supabase configuration without exposing secrets
- [x] Reproduced the Vercel error "Set the browser and server Supabase URL and publishable key": the build reads no Supabase address or public key (empty Vercel variables override the committed file); the error now names the missing settings
- [ ] Set VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_SUPABASE_PROJECT_ID, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and NITRO_PRESET=vercel in Vercel Production and Preview, then redeploy — waits on you; Vercel settings are not reachable from here

## WhatsApp disconnect and missing key
- [x] Check linked connection and key registration; both exist in Lovable
- [x] Put WhatsApp credential reads inside an explicit server-only boundary; repair disconnected-account controls and wait for successful disconnect
- [x] Refresh the existing WhatsApp connector link; key provisioning confirms the Lovable key is registered
- [x] Verify 29 communication unit checks and 228 real-database checks, including disconnected-state persistence, blocked starts/replies and same-account reconnection
- [ ] Verify the user's hosted Connect WhatsApp action — requires a signed-in session unavailable to the agent

Checked rule: disconnecting the CRM must block new chats and replies while preserving old conversations; reconnect must reuse that account, and private keys must stay on the server. Read settings connect/disconnect, inbox account queries, lead quick starts, new-conversation selection, composer reply blocking, connect/history/template server functions, outgoing text/template/file sending, media download, webhook receiver/recovery, and SQL register/disconnect/start/prepare workflows. The settings controls violated the disconnected-state rule and were repaired. New chats, lead buttons, composer and SQL workflows already exclude disconnected accounts; recovery retains incoming deliveries until reconnection and status receipts still reconcile existing sends. Every gateway operation shares the explicit server-only credentials boundary; webhook verification already reads its key inside the request handler. Existing messages, account permissions and user preferences were not changed. The browser's exact hosted missing-key error remains unverified, not claimed fixed.

## December 1 connection errors
- [x] Check mobile helper, linked WhatsApp credentials, durable inbox and hosting TLS; repair confirmed connection-check and error-handling gaps
- [x] Verify 26 communications regression checks; live WhatsApp lookup succeeds and hosting returns the expected sign-in rejection for dummy credentials
- [x] Reported error "COMM_CREDENTIALS_KEY is not configured": hosted app servers did not receive that key, so mailbox passwords could not be saved; passwords now use a key every server has (connect, reconnect, sync and send all share it)
- [ ] Re-enter the mailbox password once and press Connect WhatsApp — waits on you; signed-in testing is unavailable for this user-managed Supabase project

The mobile hook imports React and the preview builds cleanly. WhatsApp responds through both the connector tool and the app's server helper; verified deliveries are in the inbox, but the CRM has no registered WhatsApp account. The mailbox server accepts encrypted connections. SMTP checks now use the same PLAIN/LOGIN and STARTTLS path as sending, reject dropped connections immediately and never include an encoded password in their command labels. WhatsApp preserves upstream errors and successful connection is not misreported when later recovery fails. Mailbox encryption is checked before registration. Real mailbox login, signed-in connection buttons and recipient delivery remain unverified.

## Communications module
- [x] Unified inbox, channel/search/unread filters and responsive conversation workspace
- [x] Organization-scoped accounts, conversations, messages and audited authorization workflows
- [x] WhatsApp Business connection, verified durable webhook inbox, delivery reconciliation and attachments
- [x] Employee mailbox connection (premium149.web-hosting.com), threads, sending and synchronization
- [x] Lead linking, activity references, follow-up tasks, files and notifications
- [x] Account settings, setup instructions and permission verification (27 real-database checks)
- [x] Reported mobile helper error checked: not present in the source; build passes
- [x] Second brief: internal notes, drafts, archive, mark unread, Reply all, Sent/Drafts/Archived views, alert settings, template create/delete, send audit, Gmail option (19 unit tests, 221 real-database checks, signed-in desktop/phone run)
- [ ] Several WhatsApp numbers at once — the connector links one business number per app
- [ ] Microsoft 365 / Outlook mailboxes — Microsoft requires its own app sign-in approval, which isn't set up
- [ ] Publish, then confirm a real incoming WhatsApp message arrives — waits on publishing and the connector's Incoming messages setting
- [ ] Connect a real mailbox — waits on an employee entering their mailbox password
- [ ] Create WhatsApp message templates for first-contact messages — none exist yet; Meta review required

## November 30 additional UI fixes
- [x] Align the Map rail logo, navigation and notification controls
- [x] Separate selected category highlights from active layers
- [x] Reveal matching lead results and replace the previous High/Medium selection
- [x] Stabilize mobile lead tab hide/show without overlap or scroll flicker
- [x] Verify signed-in desktop/mobile interactions and run focused regression tests
- [x] Check all shared entry points for these UI rules without changing permissions or settled records

Checked rule: only the current open map panel has the main selection highlight; priority lists and pins agree; phone navigation never overlays lead details. Read the shared app shell (desktop rail and mobile header), seven-icon toolbar, five-category panel, map results/filters/layers, shared query filters, marker renderer, map detail sheets, full lead page and shared tabs. Fixed the shared selection and scroll behavior. Read the Leads list/export and Territories map: their independent multi-select/territory filters already use their own matching query data and do not use the affected toolbar or hide/show navigation, so they remain unchanged. These UI interactions do not invoke a background job or database workflow; no schema, permissions or settled records changed.

Verified signed in at 1189×858 and 320/390/768×760: rail center alignment, all five category switches, retained active layers, High→Medium with hidden desktop/phone lists, matching markers, and non-overlapping stable tabs in both map sheets and full lead pages. 78 unit tests and 81 fixture permission checks passed; changed-file lint has no errors; preview build OK. Isolated test organization and records removed.

## November 30 UI/UX review
- [x] Shared navigation, forms, dialogs, lead details and desktop/mobile section layouts
- [x] Expandable seven-icon map toolbar, independent layers and priority filters
- [x] Browser-supported file and picture previews
- [x] Permission-safe team deletion and relationship checks
- [x] Male/Female selection without changing stored profiles
- [x] Signed-in desktop/mobile verification and regression tests

Verified: 66 unit checks and 175 real-database permission checks passed; 18 sections checked at 320/390/768/1440px without page overflow. Isolated signed-in flows verified map toggles, task selection and creation, two-page PDFs, images, team deletion, phone territory drawing/save/reload, attendance and legacy profile saving. Changed-file lint passed and preview build is clean. The authenticated SECURITY DEFINER warning is intentional for the guarded deletion RPC, matching existing workflows. Existing password-protection warnings and live deployment remain unchanged.

- [x] Database: schema, PostGIS (extensions schema), RLS, permission helpers, workflow RPCs, triggers, audit, notifications
- [x] Hourly reminder job (overdue tasks / upcoming follow-ups) via pg_cron
- [x] Auth: register, login, verify email, forgot/reset password, logout, pending approval screen
- [x] App shell with role-based navigation + notifications bell
- [x] Map dashboard (Leaflet, clusters, layers, filters, search, draw territories, click-to-add lead, side panel)
- [x] Leads list (filters, pagination, CSV import/export, duplicates) + lead details (activities, tasks, history, actions)
- [x] Ownership: assign, transfer, transfer requests + approval, collaborators
- [x] Teams, Territories, Employees (+ detail, location sharing), Tasks
- [x] Reports, Notifications, Profile, Settings, Approvals, Members, Roles, Audit logs, Organization settings
- [x] Docs: README, .env.example, vercel.json, docs/BOOTSTRAP_OWNER.md, docs/DEPLOYMENT.md
- [x] Tests for permission rules + end-to-end check with test accounts

## November 26 review
- [x] Review and update mobile map and all section layouts (signed-in browser verification unavailable)
- [x] Add search-exclusion directives throughout the app and deployment
- [x] Review old warnings and fix spreadsheet export, location revocation, and territory scope findings (20 unit tests, 81 real permission checks passed)
- [ ] Enable leaked password protection — requires the user’s Supabase dashboard setting on Pro or above
- [x] Confirm SIMEX CRM naming throughout the app and rename the project

## Mobile review 2
- [x] Territory form after drawing, Add Lead (+date), New Task, Teams, Employees, Lead details, Ownership "Assigned to", Map filters & leads list

## November 28 address and date filters
- [x] Align and enlarge mobile Created from / Created to controls
- [x] Add Photon address suggestions with saved coordinates and existing CRM pins (signed-in mobile selection, database readback, pin click and computed territory verified)
- [x] Hide member map markers after 12 hours without deleting accounts or location history (exact-cutoff timer test and real fresh/13-hour-old markers verified; 33 tests passed)

## November 30 enhancements
- [x] Private lead files, sharing, and picture galleries
- [x] Independent audited lead progress
- [x] Profile pictures, optional employee fields, and first-login setup
- [x] Developer role naming without permission changes
- [x] Manager and scheduled-task map layers
- [x] Scoped attendance with timezone and optional office geofence
- [x] Strictly private personal notes
- [x] Permission, persistence, regression, and mobile checks

Verification: 58 unit tests; 81 original and 81 new real-database checks passed. Signed-in upload, download, preview, copied-link, progress, attendance, note, profile and map checks completed; 320/390/768 layouts checked. Native messaging delivery and Vercel deployment remain unverified. New feature lint passed; repository-wide lint exceeded the available timeout.

## November 30 UI/UX & map toolbar brief (second pass)
- [x] Icon-only sidebar on Map, labels elsewhere
- [x] Floating map controls replace the top toolbar; animated Show/Hide map icons; equal 40px controls
- [x] Seven icons open real-record panels (employees, managers, site visits, territories, tasks) and High/Medium filters with chips
- [x] Territory undo fixed at the drawing-state level (desktop and phone), with save and cancel verified
- [x] Phone lead details hide tabs on scroll down, show on scroll up
- [x] Consistent form labels, aligned task actions, tidy member emails
