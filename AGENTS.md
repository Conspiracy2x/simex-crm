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

## Shared Lovable and Codex workflow

- GitHub is the source of truth. Develop with Codex on `main` and keep the app compatible with Lovable. Refresh from `main` before editing. Review and validate changes before pushing because a push to the configured Vercel production branch can trigger a production deployment.
- Keep the Lovable editor metadata, build wrapper, preview auth and optional connector usable. The deployed application signs in through Supabase and can run WhatsApp through Meta directly. Keep provider selection per environment.
- Prefer the checked-in Bun lockfile in Lovable, CI and Vercel. Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test`, `bun run lint` and the Vercel-targeted build before release.
- Local development and Vercel Preview use isolated Supabase and test provider accounts. Confirm the resolved app and server projects match before passing credentials or starting integration fixtures.
- For SIMEX CRM development on `main`, prepare new database migrations with Codex and the Supabase CLI. Treat this as the repository's exception to the Lovable database workflow above. Keep existing migration files immutable, review RLS and grants, and validate with a disposable local database or an isolated Supabase project before an approved production rollout.
- Store secrets in the platform serving that environment. Production uses server-only Vercel secrets; Lovable preview uses its own Secrets when needed. Keep all non-public values out of `VITE_*`. See [deployment](docs/DEPLOYMENT.md) and [communications setup](docs/COMMUNICATIONS.md).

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
- Communications: new mailbox credentials use a dedicated server-only key and are bound to verified mailbox settings; preserve v1 and v2 reads during migration and keep ciphertext in the no-access table; unlinked email threads are owner-only; WhatsApp deliveries are stored in `whatsapp_webhook_events` before processing; why: admins must not read private mail; no delivery may be lost.
- Communication drafts, read/archive state and alert preferences are per person (author-only RLS); internal notes follow conversation access, written via RPC; why: personal state must not leak; note deletes are audited.
- WhatsApp outgoing files use a 10-minute signed link sent only to Meta; why: neither configured transport uploads media before this send flow.
