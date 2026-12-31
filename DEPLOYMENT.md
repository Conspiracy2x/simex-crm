# SIMEX CRM — Development, Database and Production Release Runbook

**31 December 2026 (Asia/Dhaka).** Canonical release instructions. [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and individual feature notes retain technical details, but do not override this runbook or AGENTS.md. No action in this document is itself authorization to change production.

## 1. Existing infrastructure and account handover

| Resource | Existing target |
|---|---|
| Development repository | [Conspiracy2x/simex-crm](https://github.com/Conspiracy2x/simex-crm), main |
| Upstream / production source | [boop-lama/simex-crm](https://github.com/boop-lama/simex-crm), main |
| Vercel application | [https://simex-crm.vercel.app](https://simex-crm.vercel.app) |
| Production Supabase project reference | `mmeqyxtliivvxwzrahtd` (public project identifier, not a secret) |
| Lovable | Existing connected project and branch; preserve .lovable, generated files and default build |
| GitHub CI | .github/workflows/validate.yml |

Retain production project, deployment and data. New account must have authorized access to fork/upstream, deployment provider, database and existing Lovable project as appropriate; invite/collaborate through owner-approved provider controls. Do not clone secrets into chat, source, handover files, CI logs or preview deployments. Do not create another hosted DB, reset production, switch deployment to the fork, force push or rebase published history. Separate SIMEX Attendance System repository is never a CRM source.

GitHub release evidence and known limitations are recorded in PROJECT_STATUS.md; refresh before any release.

## 2. Local checkout and mandatory gates

Read AGENTS.md and the other root handover docs first. Inspect the working tree and existing changes; never reset or overwrite a prior agent/user's changes.

```bash
git status --short --branch
git remote -v
git fetch origin main
git fetch upstream main
git log --oneline --decorate -15
git log --left-right --oneline origin/main...upstream/main
git diff --stat upstream/main...HEAD
```

Ensure origin = development fork and upstream = original (if missing, add only after confirming URL). Keep main, integrate upstream by normal reviewed fast-forward/merge, do not rebase published commits. Validate changed paths are CRM-only; no attendance-system contamination, duplicate routes or accidental environment/recovery files. Inspect the complete diff locally with secrets redacted. Do not hand-edit generated route tree/type files; regenerate with the existing tools when necessary.

Use Bun (CI pinned 1.4.5), checked-in lockfile and Node 24 as specified in the current CI workflow. For example:

```bash
bun install --frozen-lockfile
bun run typecheck
bun run test
bun run test:db
bun run lint
bun run build
bun audit --json
NITRO_PRESET=vercel bun run build
```

Record each actual exit code, warnings and test counts; don't suppress failed gates. An audit advisory needs assessment/owner decision, not an assertion of safety. Default build preserves Lovable compatibility; targeted build verifies Vercel. Use `bun run dev` for local browser checks (only isolated test configuration). Current CI builds the Vercel target; run the default Lovable-compatible build and audit separately. No bulk autoformat of unrelated files. Test affected workflows, roles, desktop/mobile and large/empty contents, keyboard/focus, reduced motion and realtime. See PROJECT_STATUS.md for last evidence.

`bun run test:db` invokes PGlite suites communications-local, secured-projects-local, leads-log-local, lead-files-local, customer-workflows-local, daily-task-progress-local, office-attendance-local. These exercise fixtures, not hosted Supabase; simulated geometry is not a real PostGIS validation. Real disposable local Supabase may be used with Docker/CLI as available, never another hosted project. Read `tests/integration/local-target.ts` and integration scripts before targeting a database. Use dedicated synthetic roles, accounts, attachments, communications, not actual employees/customer details. `permissions.e2e.ts` and communications integration tests encode authorization contracts. Regenerate types only against the intended isolated schema, not by disclosing production records.

## 3. Environment and auth

Existing deployment configuration is authoritative; validate variable presence and project matching without printing values. Use `.env.example` and public-config/security guards, never commit actual .env files. Production project is forbidden in local/preview runtimes by existing guard; a trusted production runtime is deliberately recognized. No workaround.

| Purpose | Variable/configuration |
|---|---|
| Browser Supabase public config | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID` |
| Server Supabase config | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`; project must match browser config |
| Privileged server only | `SUPABASE_SERVICE_ROLE_KEY` (or exact existing server contract); never a VITE variable, never expose to preview/local |
| Build/runtime | `NITRO_PRESET=vercel` for Vercel-specific build, Vercel production system metadata; do not hardcode these for preview |
| WhatsApp configuration | `WHATSAPP_PROVIDER=meta`, `META_WHATSAPP_APP_ID`, `META_WHATSAPP_SIGNUP_CONFIG_ID`, `META_WHATSAPP_API_VERSION`, `META_WHATSAPP_WEBHOOK_URL`; preserve existing provider settings |
| WhatsApp secrets | `META_WHATSAPP_APP_SECRET`, `META_WHATSAPP_VERIFY_TOKEN`; server-only |
| Communications encryption | `COMM_MAILBOX_ENCRYPTION_KEY` (existing stable v3 key), legacy `COMM_CREDENTIALS_KEY` and original server service credential for legacy decryption; server-only, preserve decryptability |
| Worker authorization | `CRON_SECRET` server-only; do not activate automatic scheduling |

See docs/COMMUNICATIONS.md and actual environment readers for details. Never print values or replace encryption material without a migration/recovery plan.

Auth email flows are distinct from corporate email. Existing Supabase Auth **Site URL** should be `https://simex-crm.vercel.app`. Required exact permitted production redirects:
- `https://simex-crm.vercel.app/pending`
- `https://simex-crm.vercel.app/reset-password`

Branded hosted templates under `supabase/templates/` use the explicit canonical `https://simex-crm.vercel.app/auth-callback` destination for appropriate token-hash/action types, which routes to pending/reset. Validate against current source before changing; don't introduce broad wildcards or rely on VERCEL_URL or a changing Site URL. App uses canonical URL except supported loopback development redirect. Non-loopback test/preview recovery must be isolated deliberately; don't send test tokens to production. Existing verification/recovery/invitation subjects: Verify your SIMEX CRM account; Reset your SIMEX CRM password; You’re invited to SIMEX CRM. Preserve email-change and verification branding. Hosted Auth settings/templates do not automatically change when Git code changes. Owner-approved manual configuration only; do not disable Supabase–Vercel integration or change roles to fix reset behavior. Test recovery guard, refreshing recovery page and sign-out after password update using approved accounts; never log recovery artifacts.

## 4. Database verification and ordered migration ledger

**No production SQL was executed or read in the 31 Dec handover audit.** A Git file, passing test or successful deployment does not establish that production SQL ran, especially if the owner used SQL Editor manually.

Authorized read-only preflight in the existing project:

```sql
select version, name
from supabase_migrations.schema_migrations
order by version;
```

If ledger is inaccessible, stop and request authorized read-only access. Compare versions with the exact files below, inspect current columns/functions/grants/policies/indexes and compare aggregate counts (leads, sales, opportunities, visits, tasks, attendance, conversation/messages/attachments/mailboxes and encrypted credential counts; do not output records, identifiers or ciphertext). Check actual applied SQL vs ledger, including manually run SQL; never blindly rerun non-idempotent statements or mark a migration as applied to conceal missing DDL. After explicit authorization of link credentials, CLI `supabase migration list --linked` and `supabase db push --linked --dry-run` are possible read-only preparatory checks against the confirmed project. Do not use production reset, automatic bulk push, migration repair or speculative rollback.

The following are the **repository execution order**, not a list of outstanding production migrations. Apply only confirmed missing compatible migrations in dependency order, using a tested release plan and explicit approval. Historical status H = reported applied in previous conversation, not independently verified today. U = application status unknown. SQL files are in `supabase/migrations/`.

| # | Migration file | Scope | Production |
|---:|---|---|---|
| 1 | `20261124113721_b37e9b79-4d72-4bfe-9cbb-59f3176b80bd.sql` | Core organization, profiles, roles, leads, tasks, territories, RLS | U |
| 2 | `20261124114801_4b7d65ff-930f-4871-aac0-381d9a7dc8a9.sql` | Workflow RPCs and hourly reminders | U |
| 3 | `20261126041924_7ca06dac-8dc3-44c9-89f9-33b07364440b.sql` | Organization audit | U |
| 4 | `20261126043622_1674719d-4faf-44aa-b111-a5b8f0b3213c.sql` | Scoped location and territory overlap | U |
| 5 | `20261126055401_e4191587-5e6d-47ea-9a3e-71e382d58f7c.sql` | Lead date | U |
| 6 | `20261129042256_dfb029bd-720d-4c8a-99af-72641b70c339.sql` | Private helpers and duplicate lookup grants | U |
| 7 | `20261130051435_02697483-f0f4-4e08-b7d2-7bc37974b39e.sql` | Developer role, onboarding, progress, attendance, notes/files | U |
| 8 | `20261130051916_c8e6fa7d-bfec-412c-b7af-520ff8629143.sql` | Territory label and progress/attendance guards | U |
| 9 | `20261130052247_bc6f6b8c-31e9-476d-a554-87db1482c3f5.sql` | Asset Storage authorization | U |
| 10 | `20261130071232_5066592b-2dc7-4418-96a9-81f6bad370d2.sql` | Guarded team deletion | U |
| 11 | `20261130090614_f7db6dfc-1fa6-4bb2-8606-7245b8487f5b.sql` | Ownership change guards | U |
| 12 | `20261201071851_2129de70-9aab-4486-a80f-16eedd5a9252.sql` | Communications accounts, messages, secrets, webhooks | U |
| 13 | `20261201081445_c688098f-213f-4ffc-895c-4883617e58da.sql` | Communication notes, drafts and preferences | U |
| 14 | `20261203052610_communications_workspace.sql` | Employee WhatsApp and corporate email workspace | U |
| 15 | `20261203061700_communications_stabilization.sql` | Readiness, paginated inbox, durable receipts | H |
| 16 | `20261203102734_company_mailbox_conversion.sql` | Private-to-company mailbox conversion protections | U |
| 17 | `20261203105350_company_conversation_permissions.sql` | Company conversation and lead-linked permissions | H |
| 18 | `20261205112106_communications_scheduler_lease.sql` | Private communications scheduler lease | H |
| 19 | `20261205120143_communications_company_mailboxes.sql` | Multiple corporate mailboxes, default sender and per-mailbox grants | H |
| 20 | `20261206092157_project_lock_in.sql` | Legacy project Lock-In | U |
| 21 | `20261207083826_leads_log.sql` | Leads Log history | U |
| 22 | `20261207092712_active_project_lock_state.sql` | Active project lock state fix | U |
| 23 | `20261207092750_active_locked_projects_log.sql` | Active Lock-In activity log | U |
| 24 | `20261207102538_company_categories.sql` | Company categories | U |
| 25 | `20261208050953_map_directory_refresh.sql` | Map directory refresh | U |
| 26 | `20261208061330_lead_file_manager.sql` | Lead file manager | U |
| 27 | `20261208064212_lead_file_activity_log.sql` | Lead file activity history | U |
| 28 | `20261222101350_crm_customer_workflows.sql` | Customer sites, GPS, visits, catalog, sales and deliveries | U |
| 29 | `20261222105355_crm_workflow_verification_fixes.sql` | Workflow permission, consent, GPS, import and delivery fixes | U |
| 30 | `20261222113236_customer_sales_supplies_achievements.sql` | Historical supply, meetings, logos and reports | U |
| 31 | `20261223063859_simplify_sales_recording.sql` | Simplify sales recording; legacy catalog/delivery history | U |
| 32 | `20261223111500_daily_task_progress.sql` | Daily task progress history | U |
| 33 | `20261227103303_recent_confirmed_sales.sql` | Recent confirmed sales | U |
| 34 | `20261228054438_map_workspace_pipeline.sql` | Reporting hierarchy and map workspace pipeline | U |
| 35 | `20261228061014_workspace_release_hardening.sql` | Workspace permissions, customizable options, product suggestions | U |
| 36 | `20261228092733_unified_customer_projects.sql` | Unified customer projects, original project anchor, retire Lock-In writes | U |
| 37 | `20261229120000_lead_listing_and_source_options.sql` | Paginated lead listing and sources | U |
| 38 | `20261229123000_lead_creation_and_authorized_task_board.sql` | Creator attribution and authorized task board | U |
| 39 | `20261229130000_member_lifecycle.sql` | Member lifecycle and retirement | U |
| 40 | `20261229133000_member_storage_preservation.sql` | Protected Storage preservation during retirement | U |
| 41 | `20261230103000_expand_visit_purposes.sql` | Expanded configurable visit purposes | U |
| 42 | `20261230162000_office_attendance.sql` | Office attendance and preferred display names | U |
| 43 | `20261231120000_mandatory_sales_orders.sql` | Required order reference/document, private reservation and verified status guard | U |

### Migration risk and specific pre/postflight

- Use existing SQL in `docs/sql/map-workspace-preflight.sql`, `map-workspace-postflight.sql`, `office-attendance-preflight.sql` and `office-attendance-postflight.sql`; inspect them first for compatibility with current applied dependencies. For retirement use `docs/member-lifecycle/SIMEX-member-preflight.sql`, `SIMEX-member-postflight.sql`, `SIMEX-member-storage-preflight.sql` and `SIMEX-member-storage-postflight.sql`. Review reconciliation queries in docs/CRM-SIMPLIFIED-SALES.md and docs/CRM-CUSTOMER-PROFILE-REWORK.md. Run read-only probes only with authorized project access; state-changing fixture tests must be isolated/rolled back, not live.
- Rehearse exact pending migrations in order with disposable local data and real PostGIS where available. Capture preflight definitions/function ownership, grants, RLS, constraints, row counts, existing job/schema configuration, checksums, and expected data backfill. Historical migrations immutable; new fix via new migration. Never blindly reverse a migration that changes historical or newly entered records.
- Communications conversion preserves private history; multi-mailbox existing registration IDs/legacy access/default sender preserved. Scheduler lease SQL is infrastructure only; do not enable scheduler, pg_net or Vault. Never expose credentials or raw email history.
- Simplified sales archives old records and restricts old writes. Unified projects backfill original project anchor and reject ambiguous duplicate candidates; do not auto-collapse projects or erase history. App rollback alone may not be safe when old RPCs have been revoked; use a coordinated compatible fix.
- Member retirement uses supported Storage operations; never SQL-update internal Storage ownership or delete shared files. Require complete isolated verification and owner approval for actual employee deletion.
- `20261230103000_expand_visit_purposes.sql`: preserves existing custom/archived labels; no overwrite of prior history.
- `20261230162000_office_attendance.sql`: office attendance migration, expected SHA-256 `28b9dd34f528504e068f30315cc0a92d198ec781b21e5b48d77502fb9bf36948`. Verify the file checksum again before use. Extends attendance sessions, adds organization office configuration, transient presence and idempotency, wraps GPS RPC, replaces legacy record_attendance with fail-closed refresh behavior. Coordinate with compatible app deployment; no payroll or default automatic recording activation. Test real geography, scope, legacy counts, server timestamps, unique daily rows, manual reasons, corrections, overnight/closing and consent. Review docs/CRM-OFFICE-ATTENDANCE.md. No automatic tracking until company settings/office polygon configured and employees consent.

- `20261231120000_mandatory_sales_orders.sql`: current latest migration. Use [sales-order-preflight.sql](docs/sql/sales-order-preflight.sql) and [sales-order-postflight.sql](docs/sql/sales-order-postflight.sql). See [feature release notes](docs/CRM-RECENT-ACTIVITY-SALES-ORDERS.md). Additive; no historical row updates. Coordinate migration with new application, because the existing frontend cannot submit/approve missing-order sales after the trigger is applied. Do not remove historical documents to roll back. Verify backup and the actual ledger before an approved release.

Before every approved production migration, verify backup and restore availability with owner, retention and a targeted recovery plan. No verified database-wide recovery point is recorded for this handover. If unavailable, explicitly disclose residual risk and stop for owner decision; do not transfer approval from an older unrelated migration. Review locks/maintenance window and use transactions where compatible, timeouts and safe abort on mismatch. Exact migration checksum, intended data changes and approval must be recorded. Use the established authorized CLI workflow or approved manual SQL Editor execution (manual SQL may not update ledger; reconcile exact schema and ledger separately with approval). Do not expose actual contents of protected records. Verify schema/RPC availability (reload PostgREST cache if explicitly warranted), ledger and aggregate changes after application, RLS/grants and service-only functions, cross-org denial, existing connections and relevant fixture/manual acceptance. If mismatch stop rollout; investigate before any retry/rollback. Record actual success, not intent.

## 5. Release sequence (separate approvals)

1. Verify current fork/upstream history and clean intended CRM tree; run validation gates in §2; inspect full diff for secrets or unrelated changes.
2. Verify production migration ledger and schema compatibility. If SQL is needed, prepare precise migration order, preflight/checksums/recovery and get explicit approval before executing. Coordinate changes with app when backward compatibility is limited (particularly sales, unified projects, office attendance). Do not enable features or create data the old app cannot interpret before compatible release.
3. Obtain approval to publish code. With normal fast-forward updates, push validated commits to fork main. Create a PR from fork main into upstream main, with detailed summary, migration/rollback considerations, test results and limitations. Wait for CI and Vercel preview. Merge only with explicit approval and repository permission (otherwise give PR link for owner). No force push, unnecessary permanent branches or history rewriting.
4. Verify Vercel production project is sourced from intended upstream branch and deployed commit, correct existing production project and environment variable presence, successful build/runtime, production alias and no startup/API errors. Confirm Lovable sync of intended CRM tree, no accidental Attendance System code or shared project contamination. Preview success does not by itself imply successful production deployment.
5. Run controlled acceptance tests below. Stop on security/data issue; preserve evidence, isolate and roll forward or recover only with explicit authorization. Use previous compatible app release for frontend-only rollback when safe; coordinate database recovery for schema-dependent releases. Never blindly reverse already used migrations or delete records to revert.

## 6. Communications and reminders — explicitly paused scheduling

Keep current multiple mailbox architecture and employee-specific WhatsApp onboarding. Provider settings and secret names are documented in docs/COMMUNICATIONS.md (older single-mailbox and activation sections are historical; not authority to change production). Use official Meta App ID/config ID/current *configured* Graph API version, official Facebook Login for Business Embedded Signup and Coexistence session options, exact allowed domains/JS SDK and OAuth settings, App Review/business verification and webhook subscriptions (`messages`, `account_update`, and eligible Coexistence events `smb_message_echoes`, `smb_app_state_sync`, `history`). Review official current documentation before config changes. Never log authorization codes/tokens, share office credentials or regenerate without cause. Use Developer diagnostics and sanitized provider details only. Supervised Meta authentication requires owner's operation; connection and messaging tests require separate explicit permission. Do not replay old webhook events.

Corporate IMAP/SMTP: verify host/port/TLS/security and existing registration, default sender and mailbox grants, UID checkpoints/duplicate prevention; preserve shared and previously private threads. Keep encryption v3 stable and legacy v1/v2 decryptability, no secret rotation without plan. No outgoing customer messages automatically.

**Do not configure automatic email synchronization, Vercel Cron, Supabase Cron, pg_net, Vault, Cloudflare Workers or any scheduler with this handover.** Existing lease/checkpoint/heartbeat infrastructure should remain. Existing hourly `simex-reminders` job is separate: check read-only if authorized, do not change it. Worker endpoint `/api/internal/communications/sync`: authenticated HEAD check is nonmutating; GET actually executes recovery/sync and can change records, only with approval. No background sync success claims until explicitly approved, enabled and verified. If scheduling is later authorized, use exactly one schedule, secure existing secret, HTTPS, runtime margin and no overlapping execution; measure heartbeat, leases and retries and stop on repeated failures. No secrets in URLs/job text/logs. GPS retention function existence does not establish an active cleanup schedule.

## 7. Production acceptance (approved test identities and records only)

- Authentication: verification/pending approval, login/logout, valid/expired/used recovery, redirect canonical domain, refresh on reset and old-password rejection; employee role restrictions persist.
- Data: create mapped/unmapped customer with multiple sites, update leads, creator vs assignee, current recent-lead widget limit is three, recent created_at and archive/deletion; cross-hierarchy scope, collaborators, audit and Leads Log, export, private file and photo access/revocation. Do not delete business records.
- Map: desktop 2560×1440, 1920×1080, 1600×900, 1440×900, 1366×768, mobile 320/360/375/390/414/430px and landscape; dashboard fit and actual tasks, long values, no overflow, role groups/avatar failures, bottom toolbar, dynamic filters, search and location picker preserves input, stable panel transitions; attribution visible.
- Sales/projects: manual item suggestions and units, BDT/quantity formatting, approval/reject/correction/cancellation, historical supply not revenue, all authorized aggregate and top-three remaining pipeline value, sale deductions, original project uniqueness, role isolation and exports.
- Tasks/visits: same shared purpose choices, scheduled confirmation, no duplicate visits/tasks, today/yesterday in Asia/Dhaka, past completion immutable, cross-employee realtime.
- Recent Activity: open visit/meeting history from both the full profile and map-side detail; on desktop/tablet/phone verify modal focus/close, timeline fields, filters/pagination, preserved profile scroll, history refresh after recording/editing, existing scheduling and file preview/download/navigation. Verify existing RLS and meeting edit permission using approved accounts; confirmed visit and meeting deletion are intentionally unavailable. This repair introduces no migration, environment change or production data update.
- Office attendance and GPS physical checklist: test on Android 13 Chrome, iOS Safari, installed PWA if available; permissions off/on or revoke, poor accuracy/edge/dwell, indoor/outdoor stationary/moving and sparse route, repeated start/stop, resume/refresh/network loss/restore, working-hour and extended attendance window, stale state and battery use over a normal work period, no duplicate watchers, map visibility and history isolation. Configure test office polygon/hours only after approval. Verify inside arrival/outside manual reason, early/late, checkout outside, closing inside then exit, missing checkout, overnight and holidays, scoped corrections with audit; confirm no after-hours route history or fabricated historical presence. Record actual browser/device versions and do not assume background availability.
- Communications: with authorized accounts, check mailbox visibility/history isolation, View Only and Full reply permission, draft/attachment/lead link, manual sync and no duplicate import. Meta diagnostics and actual popup then supervised authorized connection; controlled messaging separate approval. No real customer communications.
- Member retirement: do not delete live users as test. Disposable role with protected shared file: prove copy content/reference integrity and authorized download after retirement, Auth removed, directory invalidated, and blocked unknown dependency safe.
- Non-destructive permissions: role A vs different manager team B, explicit collaboration, employee self scope, organization isolation, direct API/RPC and Storage, realtime and export access, author-only notes and no browser secrets. Compare aggregate counts to authorized baseline. Record screenshots without personal/confidential details.

After release update PROJECT_STATUS.md with actual migration ledger status, tests, deployment commit, observed production checks and still-pending items. Keep PROJECT_CONTEXT.md and AGENTS.md aligned with settled rules. Do not claim implementation or deployment means all integrations function live.

### Vehicle management (pending, 2026-12-31)
Review [fleet release instructions](docs/CRM-VEHICLES.md), run [read-only preflight](docs/sql/vehicle-management-preflight.sql), verify earlier CRM migrations and recovery availability, then apply only `20261231140000_vehicle_management.sql` transactionally after approval and record the ledger. Run [read-only postflight](docs/sql/vehicle-management-postflight.sql) before code deployment. Fleet background sweep is optional and requires separate approval; never change Communications or reminders scheduling for it. Do not deploy until outstanding acceptance tests are resolved.
