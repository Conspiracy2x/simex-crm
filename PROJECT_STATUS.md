# SIMEX CRM — Project Status and Handover

**Snapshot: 31 December 2026 (Asia/Dhaka).** This is a read-only application audit plus documentation update, not a new application release. See PROJECT_CONTEXT.md for current product rules and DEPLOYMENT.md for migration/release procedure.

## 1. Baseline and evidence

- GitHub source of truth: both `Conspiracy2x/simex-crm:main` and `boop-lama/simex-crm:main` observed at `735821542b49c1628d00039f3684505db4bff423`; [PR #51](https://github.com/boop-lama/simex-crm/pull/51) merged the office attendance release (`955ac371fb9593c7140c6596f2ec79294ed73312`). The comparison of that fork release to the merge showed no file differences.
- The local workspace's application tree matched validated Git **tree** `4974ae2ac0cb323ecb59224b3d40cdcbc6aba846`; the local checkout itself has an older HEAD and a working-tree overlay. Do not mistake local HEAD for the release or reset the workspace to it. These handover edits are local only, uncommitted and not pushed. In a fresh session clone the current fork and fetch upstream, then verify again.
- GitHub Validate completed successfully for the PR and upstream push; the merged commit reports successful Vercel integration status ([deployment target](https://vercel.com/tash24/simex-crm/577eB5Uv8qSZgJXSqtmCgXeWDcRR)). This is build/status evidence, not independent verification of the production alias, hosted settings, database ledger, or live user workflows.
- No production database queries, changes, auth actions, provider actions, scheduler activation, or live customer communications were performed in this handover audit.
- Historical conversation reports indicate the communications stabilization, company conversation permissions, scheduler lease, and multi-mailbox migrations were applied. The current production migration ledger and actual schema remain **unverified**. Do not infer that later migrations were applied, including office attendance.

### Evidence vocabulary

**Implemented** = present in audited source/SQL. **Local tested** = recorded automated/isolated fixture evidence, not necessarily every branch. **Production verified** = directly observed in the current production environment with approved accounts/data, with date and actual outcome. **Pending** = required evidence/configuration or an unfinished behavior; not a claim that the feature is absent.

## 2. Feature-by-feature matrix

All rows below represent repository implementation unless otherwise noted. Local evidence refers to the prior release tests and feature fixtures, not tests re-executed during this docs-only audit. No production business-flow verification was performed in this audit.

| Domain | Implemented / local evidence | Production status / acceptance still needed |
|---|---|---|
| Auth, registration, pending approval, role/team assignment, profile completion | Login, branded email templates, recovery-specific callback/guards, canonical domain, recovery-validation tests | Verify hosted redirect allowlist/templates and actual approved-account email verification and password recovery across browsers; no live secret or mail access used. |
| Organization, employees, teams, reporting hierarchy | Role checks, explicit manager mapping and legacy fallback, active directory, scoped RPC/permissions fixtures | Verify current role assignments and real separate manager/employee accounts; no live hierarchy data inspected. |
| Leads and customer profiles | Create/edit, mapped/unmapped, original creator/created_at, ownership/collaborators, sources, category settings, customer details, scoped pagination, recent three leads, Leads Log & Audit Log; local workflow/log fixtures | Verify live scope, create/delete/update/realtime and historical creator handling with test records. |
| Map workspace | Leaflet, clustering, filters, categories, member avatars, preferred display names, stable panels, dashboard, mobile controls, location picker; prior fixture browser checks | Inspect actual deployed build at desktop/mobile sizes, long names, varying counts, keyboard/focus and touch; no current production browser regression. |
| Files, pictures, personal notes | Private Storage, metadata reservation, preview and bulk operations, activity audit, author-only personal notes; lead-file fixtures | Test live storage access/revocation, upload/download and preview using synthetic authorized docs. Malware scanning not established. |
| Customer locations, GPS and travel history | Multiple sites, consent/working hours/accuracy, one watcher, sparse route samples, stops/stale states, scoped read and retention RPC; isolated workflows | Physical-device battery/accuracy, foreground/background/permission/connection behavior and real PostGIS geometry unverified; retention schedule not confirmed. |
| Customer visits, meetings, achievements | Geofence/dwell suggestions, manual confirmation, purpose/outcome, scheduled visit integration, persistent relative last-visit labels, custom options; local fixtures | Actual latest visit purpose defaults/labels, real geofence transitions and no duplicate suggestions need production verification after ledger check. |
| Office attendance (latest release) | Configurable office territory, daily check-in/out, reasons, classification, presence and history, manager corrections; 8 focused local unit tests, PGlite isolated fixtures and browser manual reason flow | SQL application not established. Real PostGIS, physical location, configured schedule and consent, device foreground/resume, attendance correction security and monitored pilot pending. |
| Daily tasks | Actual today/yesterday task lists, historical status/date/assignee snapshots, authorized completion/reopen, day rollover; local fixtures | Verify current Dhaka day rollover, cross-account scopes, realtime and prior-day immutable percentage in live settings. |
| Sales and historic supply | Manual item descriptions/suggestions, units/quantity formatting, category settings, approvals/corrections, revenue summaries and explicit historical non-revenue, exports; local DB fixtures | Verify live approved test-sale workflow, visibility, historical data and server totals. Old catalog/delivery workflow is legacy, not active UI. |
| Customer projects and pipeline | Unified opportunities, active remaining value with deductions, top three, lead original project anchor, archived old Lock-In; local migrations/fixtures | Confirm original-project backfill, no duplicate pipeline totals, historical locked values not counted as active; reconcile against real ledger before release. |
| Member retirement and protected Storage | Preview, explicit scope, revision/confirmation, copy/verify/reference transfer via Storage API then Auth deletion, no metadata hack; implementation and local regressions | No live account deletion carried out. Validate with disposable account/shared synthetic file before authorizing actual retirement. Unknown references must block. |
| Corporate email | Multiple mailboxes, default sender, per-mailbox grants, private-history isolation, manual sync, drafts/replies/lead links; local permissions and communication tests | Current account configuration/credentials/IMAP+SMTP connection, live sends/replies and imports not verified. No external communication without separate approval. |
| WhatsApp | Employee-owned official Embedded Signup, diagnostics, callback handling, code exchange, WABA/phone/Coexistence validation, encrypted credentials/webhook; local mocked provider and permission fixtures | Real Meta app configuration/review, live popup and successful approved number onboarding, webhook delivery/send/receive require supervised live verification. Do not replay historical events. |
| Automatic communications scheduler | Worker, lease/checkpoints/heartbeat present, fixture tests | Explicitly paused by owner. Do not activate a scheduler or external service; no current heartbeat or automatic sync claim. |
| Reports, exports, notifications, audit | Existing report ranges, sales export, formula-safe CSV, activity history and reminder infrastructure | Verify live role filtering, reports and existing reminder job health read-only. |

## 3. Recorded local validation

The last audited application tree's recorded validation:

| Check | Result |
|---|---|
| `bun install --frozen-lockfile` | exit 0 |
| `bun run typecheck` | exit 0 |
| `bun run test` | exit 0, 308 tests passing in 50 files |
| `bun run test:db` | exit 0, all seven isolated fixture suites |
| `bun run lint` | exit 0, 13 warnings retained |
| `bun run build` | exit 0, Lovable-compatible default build |
| Vercel-targeted build | exit 0 |
| `bun audit --json` | exit 1; recorded moderate dev-tooling minimatch advisory (GHSA-p9q2-3w37-w9wr); do not claim a clean dependency audit |
| Browser fixture | Chromium desktop 1440×900 and mobile 390×844, attendance UI and manual reason submission |
| GitHub Validate / Vercel | Observed success on merged release; not live acceptance |

Earlier feature documentation and tests are useful but not proof that every later revision remains verified in a physical browser/device. PGlite attendance fixtures use simulated geometry rather than production PostGIS; test real boundary calculations on isolated PostGIS. No new app tests run for the documentation-only handover; use the release suite again for future code changes.

## 4. Unresolved risks and required owner confirmation

1. **Production database / recovery:** obtain a fresh read-only ledger, exact schema signatures and aggregate baselines; verify backup/restore availability (previous rollout reports described no verified database-wide recovery point). Confirm manually executed SQL vs ledger, especially December 22–30 feature migrations and office attendance. Do not auto-repair migration history, replay SQL, or presume missing migrations from filenames alone.
2. **Attendance operating policy:** owner to confirm official polygon, actual work days/hours/overnight rules/holidays, early/late windows, grace and manual exception policy, manager correction scope; defaults are not approved operational settings. Test on Android 13 Chrome, iOS Safari and installed web app where available. Browser GPS is not a guarantee of background tracking or native PWA operation; no tracked manifest/service worker guarantee established by this audit.
3. **Location privacy and reliability:** review tracking consent, retention duration/cleanup scheduling, working hours, offline/resume and battery on real devices. No background or always-on promise. Verify stale markers and revoked consent stop access. No new scheduling without separate approval.
4. **Communication readiness:** confirm live corporate mailbox connection status and provider authorization using approved test accounts, historical privacy and per-mailbox grants. Verify Meta app eligibility, official provider configuration and Coexistence on an explicitly approved office number. Obtain separate authorization to send any test message. Do not change Meta version, regenerate credentials or replay events speculatively.
5. **Scheduling:** user explicitly postponed automatic email sync; do not activate or improve external scheduling until requested. Existing worker infrastructure remains. Existing reminders should remain untouched, current activity not verified.
6. **Authentication:** verify hosted Auth Site URL, allowlist and branded email templates; integration may change Site URL, app callback uses explicit canonical URL. Investigate hosted configuration with authorized access, do not disable integration without approval.
7. **Financial and permissions acceptance:** reconcile actual confirmed sale totals, pipeline conversion deductions, historical supply exclusions, original creation order and authorized aggregate-only exposure. Validate cross-team hierarchy isolation including direct API, storage, realtime, exports and retired access.
8. **Dependency advisory / security:** review current advisory and lockfile with fresh audit; no application dependency remediation was performed here. Do not mistake lint exit 0 for zero warnings. Member deletion and migration rehearsal need isolated recovery tests; no destructive production tests.
9. **Account transition:** owner must ensure new GitHub identity has fork write/PR access and authorized Vercel/Supabase/Lovable/Meta access as applicable. Credentials stay in provider-managed secret stores; never copy them into repository/docs. Confirm which operational settings the new account may access. Do not add a new hosted project or transfer ownership without express approval.

No open requirement was invented merely from an older chat. If requirements conflict (e.g. recent leads count, retired Lock-In, office attendance, catalog-driven sales), use current source and PROJECT_CONTEXT.md; ask the owner before changing established behavior. Keep older docs for historical context rather than reimplement superseded features.

## 5. Next-session startup checklist

- Read AGENTS.md → PROJECT_CONTEXT.md → PROJECT_STATUS.md → DEPLOYMENT.md; read specific source and relevant feature doc before editing.
- Fetch both GitHub mains, compare current branch/tree to this snapshot; check any new commits and migration dependency history.
- Request approval for any pending production changes. Use read-only checks where authorized, record actual evidence and date.
- Run the required validation gates for changes; separately report fixture results, CI and actual production checks.
- Update the root documents and feature notes with every completed development task, including limitations, migration names/order, and any newly approved business rules. Never record secrets or unverifiable success.


## 6. Recent Activity and mandatory sales orders — local update (31 December 2026)

Implemented, not published or production-applied: container-responsive Recent Activity cards; sales order reference and private required document workflow, mandatory status trigger, pending reservations and recovery, history-preserving backfill, order search and filtered CSV. The migration `20261231120000_mandatory_sales_orders.sql` is additive and production status is unverified/unapplied by this task. See [feature release notes](docs/CRM-RECENT-ACTIVITY-SALES-ORDERS.md). The preceding snapshot's remote commit and CI evidence does not cover this task.

Local validation: 311 Vitest tests in 51 files, full disposable fixture suites including the new sales-order permissions and historical backfill, frozen-lockfile install, TypeScript, lint (13 existing warnings), both builds, synthetic API Chromium desktop/tablet/mobile, all Recent Activity action entry points and file download. Dependency audit exit 1 now includes high `js-yaml` and `ws` and moderate/low minimatch-family advisories on the unchanged lockfile; assess before release. Not tested against hosted Storage/PostgREST or physical devices. No production queries, SQL, commits, pushes, merges or deployment.

## 7. Recent Activity history actions — local repair (31 December 2026)

The previous Recent Activity/Sales Order changes were published to fork main as `a26b9552b4c34a4123a6b41a21d5e9c1a6b3ffa0`; upstream merge, production deployment and migration status for that release are not established by the local workspace. This follow-up is local only. The history buttons previously toggled below-card inline content instead of opening a panel. Dedicated portal dialogs now contain paginated visit and meeting timelines, employee/date filters, detail fields, and existing record/meeting correction workflows; no new permission rules, database migration or production writes. Confirmed visit edit/delete and meeting delete are not supported by the existing audited RPCs and remain unavailable. Unit tests cover Dhaka date bounds and unknown-duration handling; additional database fixture asserts scoped employee, manager and Developer reads, unrelated-manager/cross-organization denial, authorized meeting edit and direct edit/delete denial.

Validation: frozen-lockfile install exit 0; 314 Vitest tests in 52 files exit 0; all seven database fixture suites exit 0; added focused history authorization fixture rerun exit 0. TypeScript, lint (0 errors, 13 existing Fast Refresh warnings), Lovable and Vercel builds passed. Dependency audit exit 1 (unchanged advisory-bearing lockfile; see §6). Chromium browser against isolated synthetic API/Storage fixtures verified all eight activity action entry points at 1440×900, 810×1080 and 390×844, record ordering, 15-record pagination, date/employee filtering, modal closure and profile scroll preservation, file download, successful visit recording/scheduling and meeting recording/editing with history refresh. These are local browser/SQL fixture results, not production verification or native-phone testing.
The final rebuilt Chromium run also passed both history dialogs from the map-side customer profile at 1440×900 and 390×844, and a read-only employee fixture saw only its permitted visit records with no recording/edit action. Native mobile browsers and production remain unverified.

### 2026-12-31 — Vehicle management local implementation
New Vehicles navigation/workspace, map availability icons, booking lifecycle and directory management, history, reports, visit-linked reservations, configurable workflow purposes and private fleet invalidation. Migration `20261231140000_vehicle_management.sql` is prepared locally only. See [CRM-VEHICLES.md](docs/CRM-VEHICLES.md) for implementation details, release safety, and outstanding gaps. Production migration, push, deployment, fleet job and live testing remain unapproved/not performed.

Fleet local validation: 317 application tests / 53 files, full database fixture suite and additional fleet-specific tests passed. Strict TypeScript and lint passed (existing warnings); local Chromium viewport checks passed using fixture API data. The same four vulnerable dependency packages and 11 findings from the preceding audit remain; no dependency changes. See feature document for build and release caveats.
Final fleet source checks: latest frozen install, TypeScript, 317 tests, lint, both production builds and diff whitespace checks passed; final migration-specific PGlite fixture including reschedule passed. Audit remains non-zero; no production rollout authorized.
Final Chromium fixture check passed across desktop, tablet, small and standard mobile portrait, and mobile landscape; map quick-view opened and switched via its selector at 1440px and 390px without route navigation. Mocked map background data is not a validation of unrelated task or map services.
