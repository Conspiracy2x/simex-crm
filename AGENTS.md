<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages in the editor

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## SIMEX CRM development and release

### Mandatory handover reading and upkeep

- Before making any changes, read this file in full, then [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md), [PROJECT_STATUS.md](PROJECT_STATUS.md) and [DEPLOYMENT.md](DEPLOYMENT.md). These root documents preserve the project context across accounts/tools; inspect current source, Git status and migration history rather than relying on chat history.
- After completing each development task, update these three documents with actual changes, settled business rules, test/production evidence, pending work, and migration/deployment instructions as applicable. Update AGENTS.md when project-wide operating rules change. Distinguish implementation, local fixture tests, CI, and verified production behavior; never assume a migration is deployed from its presence in Git.
- Older feature docs are historical when superseded by current source and the root handover documents. Ask the user to confirm missing or conflicting business requirements. Never invent historical records or reveal secrets in logs, documentation, or Git.


### Architecture and repository

- TanStack Start, React, TypeScript and Vite provide the UI, routing and server handlers. Keep routes in `src/routes`, features in `src/components` and `src/hooks`, and shared domain code in `src/lib`.
- Supabase integration lives in `src/integrations/supabase`. Preserve generated files and use the existing authenticated client, server client and database types. SQL migrations and Auth templates live in `supabase/`. Vitest suites live in `src/test`; isolated database fixtures and permission checks live in `tests/integration`.
- GitHub is the source of truth. Codex, Lovable, conventional IDEs and other compatible development tools may use the same Bun and Git workflow. Keep `.lovable/`, the Lovable Vite build configuration and generated integration contracts. Keep tool-specific credentials and runtime dependencies out of core application code.
- Work on `Conspiracy2x/simex-crm` branch `main`. Release through reviewed changes to `boop-lama/simex-crm` with explicit approval. The existing Vercel project releases from upstream and uses the existing production Supabase project.

### Safety and validation

- Read repository instructions and inspect Git status before editing. Preserve existing user changes and working workflows. Identify the root cause, prefer existing strongly typed interfaces, and reuse code before adding dependencies or parallel implementations. Add regression coverage for behavior and authorization changes.
- Use Bun and the checked-in lockfile. Follow existing TypeScript and Prettier conventions and keep source text in LF via `.gitattributes`. Review the entire diff, including generated output and configuration changes, and report unresolved issues and test limitations.
- Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test`, `bun run test:db`, `bun run lint`, `bun run build`, `bun audit --json` and the Vercel-targeted build. Exercise affected user flows in a browser against isolated fixtures.
- Use local fixtures and test provider accounts. The production Supabase endpoint is guarded at build time and server runtime. Store privileged keys only in trusted server runtimes and keep them out of `VITE_*`, Git and local or preview environments.
- Prepare SQL migrations with the Supabase CLI and keep historical migrations immutable. This is the repository's exception to the Lovable database workflow above. Verify migration order, dependency signatures and RLS with isolated tests. Obtain explicit approval before production migrations, scheduler or Auth changes, provider reconfiguration, pushes, upstream merges, deployments, historical linking or event replay.
- Enforce session, organization and role checks in the server and database. Authorize direct API access with the same rules as the UI. Review service-role use and privileged RPC grants during permission changes. See [deployment](DEPLOYMENT.md) and [Communications](docs/COMMUNICATIONS.md).

### Communications

- Keep corporate email mailboxes Developer-managed, with an optional default sender and per-mailbox employee grants (new mailboxes default No Access). Enforce employee grants and conversation restrictions server-side and under RLS. Preserve private historical email unless an authorized sharing workflow explicitly changes access.
- Keep each employee's WhatsApp Business account, Meta credentials and delivery history scoped to that employee. Use official Meta Embedded Signup, webhook signature verification and durable retry processing.
- Automatic Communications scheduling is explicitly postponed. Do not activate or configure Vercel Cron, Supabase Cron, pg_net, Vault, Cloudflare Workers or any external scheduler without fresh explicit approval; preserve the reminders job. If scheduling is later approved, use only one production schedule for the existing Communications worker. Preserve the worker lease, mailbox lease and UID checkpoint behavior. Use the foreground Realtime doorbell and read-only catch-up for UI updates. Keep manual sync available and verify schedule health using recorded HTTP results and heartbeats.

## Project rules (SIMEX CRM)
- Sensitive workflows (approval, role/team changes, assign/transfer, status change, collaborators, territories, CSV import) go through `SECURITY DEFINER` SQL functions called with `supabase.rpc`; why: one place enforces permissions and writes audit/history rows.
- Permission helpers live in the non-exposed `private` schema and every business table is filtered by `organization_id` under RLS; why: the API can't call helpers directly and data stays org-scoped.
- Roles live only in `user_roles`, never on `profiles` or auth metadata; why: prevents privilege escalation.
- Territories never change lead ownership; leads only get a computed `territory_id` label; why: ownership changes must be explicit and audited.
- Leaflet code lives in `src/components/map/` and is lazy-loaded behind ClientOnly; why: Leaflet touches `window` and breaks server rendering.
- No Supabase Edge Functions or paid map/geocoding APIs; reminders run via `pg_cron`; why: keeps the stack on Postgres + free OSM tiles.
- `tests/integration/permissions.e2e.ts` is the source of truth for role permissions; update it when a rule changes.

- Keep crawler directives centralized in `src/lib/search-privacy.ts`, inherited root metadata, and response/deployment headers; why: private pages and errors need consistent search exclusion.
- Map controls stay inside an isolated workspace below portal dialogs; compact map panels use sheets; why: Leaflet panes and multiple fixed-width columns otherwise overlap on narrow screens.

- Serialize lead exports through the formula-safe CSV helper; why: untrusted lead values must remain text when opened in spreadsheets.
- Enforce location-sharing revocation in table access policies and recent-location reads, and scope overlap lookups inside the privileged SQL function; why: hiding rows only in the UI does not revoke access.
- Address suggestions use the browser-safe Photon client with debouncing, cancellation, bounded results and OSM attribution; selected coordinates flow through the existing lead save and map layers so territory and ownership logic remain unchanged.
- Member marker expiry is presentation-only and uses a live clock independent of query polling; why: markers must expire even when cached location rows do not change, without altering historical records.

- Keep administrative role values as developer while leaving lead-owner access labels and legacy private helper names unchanged; why: renaming must not change ownership or permission semantics.
- Lead assets use private buckets and reserved metadata, with lead-scoped storage policies; sharing sends a file copy or an in-app lead link that needs sign-in and current access; no signed bearer links.
- Attendance and progress writes use authenticated SQL workflows with server timestamps, audit entries and row locks; why: clients cannot forge times or bypass duplicate-session rules.
- Personal notes are author-only under RLS with no administrative exception; why: personal privacy is independent of role hierarchy.
- New approved accounts complete profile setup before the app shell shows content; existing active profiles are migrated as complete, and profile writes never accept roles or teams.
- Map toolbar state shares existing layer switches; site visits partition task kinds and toolbar priorities replace one another using the existing normal value for Medium, while the full priority selector still supports OR; why: switching toolbar priorities must not retain the previous selection or rewrite data.
- Team deletion uses an organization-scoped admin-only RPC with a row lock and rejects any current or historical reference; why: deleting a team must never implicitly unassign people or erase relationships.
- Browser PDF previews use lazy PDF.js canvas rendering and text previews render as plain text; why: mobile viewers need no plugins and uploaded content must not execute as HTML.
- Map toolbar categories open record panels built from already-scoped queries; a click on an active category with its panel open turns the layer off, while closing the panel or hiding a territory never changes stored data; why: panels must not widen access or reset other filters.
- Polygon drawing restarts itself on geoman `pm:drawend` while the page is still in draw mode, and selection only swaps marker icons; why: undoing the first point otherwise ends drawing silently, and rebuilding cluster layers cancels fly-to.
- The desktop sidebar is icon-only on /map and shows labels elsewhere; why: the map needs the room.
- Only an open map panel uses the toolbar's primary selected style; active layers use a secondary indicator and priority clicks reveal shared lead results; why: enabled layers and the current panel are distinct states.
- Lead tabs on phones shrink (never hide) while scrolling; tab compaction is shared by map details and the full lead page, with directional hysteresis and layout-scroll suppression; keep the clipped tab bar outside the reading pane; why: animation must not overlay details or trigger scroll feedback.
- Profile photos and in-app lead file previews download through the signed-in session; why: removed access must stop working immediately.
- Managers cannot become lead owner or approve their own transfer requests; only Developers/Admins can (guard in private.apply_owner_change); why: ownership changes need independent approval.
- Communications: new mailbox credentials use a dedicated server-only key and are bound to verified mailbox settings; preserve v1 and v2 reads during migration and keep ciphertext in the no-access table; historically private unlinked email threads are owner-only; company-scope mail uses explicit mailbox and conversation grants; WhatsApp deliveries are stored in `whatsapp_webhook_events` before processing; why: admins must not read private mail; no delivery may be lost.
- Communication drafts, read/archive state and alert preferences are per person (author-only RLS); internal notes follow conversation access, written via RPC; why: personal state must not leak; note deletes are audited.
- WhatsApp outgoing files use a 10-minute signed link sent only to Meta; why: neither configured transport uploads media before this send flow.
