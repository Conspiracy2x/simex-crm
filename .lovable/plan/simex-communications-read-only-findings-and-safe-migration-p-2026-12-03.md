# SIMEX Communications: read-only findings and safe migration plan

## Direct answers


| Question                                                                      | Verified answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can this project generate a **managed migration file without executing SQL**? | **Not with the available Lovable migration tool.** Its operation executes SQL against the attached database and generates the managed migration file as part of that operation. The tool exposes no file-only/dry-run option or target-project parameter. Project instructions also prohibit manually creating, editing, or copying files into `supabase/migrations/`. An unexecuted SQL proposal outside that directory is possible in a separately authorized turn, but is not a managed migration.                         |
| Can migration creation avoid a production-connected Git push?                 | SQL execution and Git sync are separate, but generating a managed migration changes project files. I cannot guarantee those files stay out of a configured production-connected branch once changes are saved/synced. Isolation must be established **before** generation. Git sync itself does not apply migration files to Supabase; a Git push may nevertheless trigger Vercel or other configured automation.                                                                                                             |
| Which Supabase project is attached?                                           | `mmeqyxtliivvxwzrahtd`, matching the production ref you supplied. Lovable connection metadata, `supabase/config.toml`, checked-in public configuration, and the current environment's browser/server URL refs agree. This project is therefore not a safe target for staging migration execution.                                                                                                                                                                                                                             |
| Is this project connected to `Conspiracy2x/simex-crm`, branch `main`?         | **Not verifiable from the available agent tools.** The checkout uses Lovable internal remotes; the local branch is `edit/ast-NTV6D6E6`, not proof of the configured synced branch. Documentation says to use `main`, but does not prove the connection. The repository, synced branch, and sync status must be checked in **Lovable → Project settings → Git**. Also confirm Vercel's repository and Production Branch independently. `Conspiracy2x/simex-crm main` is the desired source, not a verified current connection. |


## What the inspected files establish

- `docs/communications/managed-workspace.sql` is an **862-line proposal**, wrapped in `BEGIN` / `COMMIT`; it is not present as a corresponding workspace migration under `supabase/migrations/`.
- The migration directory contains **13 files**, including the required Communications baselines `20261201071851` and `20261201081445`. Earlier files provide the CRM foundation, lead access helpers, Developer role rename, notifications and hourly reminders.
- The proposal is not merely additive: it drops/replaces constraints and indexes, changes account ownership rules and access policies, disconnects legacy account categories, backfills attribution, replaces workflows, and renames/wraps the reminder function. Re-running it blindly is unsafe.
- **Submission blocker:** the proposal creates five public tables—`comm_lead_contacts`, `comm_channel_access`, `comm_target_rules`, `comm_reusable_replies`, and `comm_follow_up_notices`—without explicit table `GRANT` statements. Function execution grants do not satisfy the migration tool's table-grant requirement. Preserve RPC-only browser access, but review and explicitly grant the intended server role access. The tool requires a referenced SQL file to be submitted unchanged, so this conflict must be resolved through a separately approved proposal revision, not silent rewriting during submission.
- `docs/COMMUNICATIONS.md` documents a disposable PostgreSQL fixture path and an isolated Supabase integration-test path. The foundation fixture creates substitute `auth`, `storage`, and `realtime` schemas/functions: it belongs **only in an empty disposable PostgreSQL instance**, not in any real Supabase project.
- `tests/integration/permissions.e2e.ts` creates/deletes users and records and selects the managed Communications checks when the workspace RPC exists. Its environment inputs do **not** hard-block the production ref. An isolated organization inside production is not an isolated database.
- File inspection does **not** establish the live migration ledger or whether equivalent SQL has already been applied manually. No database queries or tests were run in this turn.

## Proposed workflow — separate non-production database

### 1. Establish isolation before any implementation

- Have the project owner verify Lovable's Git connection against `**Conspiracy2x/simex-crm` / `main**`, and verify Vercel's actual Production Branch and deployment automation.
- Use a separate non-production Supabase project with a **different ref**. For Lovable-managed generation, use a separate staging Lovable project attached to that database, with Git sync disconnected or connected to a dedicated non-production repository. Do not repoint this production-attached project as an incidental workaround.
- Use a reviewed snapshot of the intended GitHub source. No push to `main`, branch creation, service connection, or database provisioning is authorized by this plan alone.
- Verify the staging attachment, browser URL, server URL, CLI/database target and private service-role binding all resolve to the same **non-production** ref. Add an explicit refusal gate for `mmeqyxtliivvxwzrahtd` before any future write/test command. Do not rely only on an environment named “Preview.”

### 2. Verify the baseline and revise the proposal

- Compare the staging migration ledger and actual schema with the 13 checked-in migrations. Apply only missing baseline migrations, in order, against staging after approval. Do not mark migrations applied without verifying schema equivalence.
- Keep production data and provider credentials out of staging; use synthetic records. Check required extensions, reminder scheduling, Auth, Realtime and private storage separately.
- In a separately authorized code-review step, correct explicit table grants and review RLS, RPC authorization, account/history preservation, legacy ciphertext compatibility, unique-index conflicts and transaction handling.
- Keep existing managed migrations immutable. Review the proposal revision before generating the new migration.

### 3. Generate and validate in staging only

- After explicit approval and target verification, run the Lovable migration operation **in the isolated staging project**. It will execute SQL there and produce the managed file; do not describe this as file-only generation.
- Review the returned execution result, generated migration and schema/types changes. If validation fails, stop; do not retry against production.
- Validate clean baseline-to-workspace upgrade and representative synthetic legacy data. Check private mailbox history, archived shared WhatsApp history, sender attribution, disconnect/reconnect, cross-organization isolation, grants/revocation, duplicate replies, delivery reconciliation and reminders.
- Run the real Supabase permission suite against staging. The disposable PostgreSQL fixture is a complementary SQL check, not a replacement for Supabase Auth/RLS/storage/Realtime tests.
- Run unit, lint, type and Vercel-target validation in an authorized release-validation environment. Provider tests, if later authorized, use separate test assets and callbacks only.

### 4. Review without releasing

- Have an authorized maintainer transport the **tool-generated** migration and associated reviewed changes into a non-production review branch through the shared GitHub workflow; do not hand-edit managed files in this production-attached Lovable project.
- Review compatibility between application code and schema, test evidence, deployment automation, backups and recovery/cutover steps. A Vercel Preview must use staging Supabase and test provider credentials.
- Keep merge/push to `main`, production SQL execution, webhook cutover and production deployment behind a separate explicit release approval. A repository merge is not evidence that the database migration was applied.

## Scope and approval boundary

This turn performed file/configuration inspection only and wrote this planning document. No application code, schema, services, branches, deployments or Git history were changed; no SQL was executed and no credentials were disclosed.

Approving this plan does **not** authorize production changes or automatic migration execution. The next gate is confirmation of the Git settings and provision/verification of an isolated staging project and database; until those exist, work remains read-only.