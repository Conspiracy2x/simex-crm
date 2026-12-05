# SIMEX CRM

Map-first CRM for construction and real estate teams. The interactive map is the main workspace:
leads, territories and authorized employee locations, with ownership, transfers, collaboration,
tasks, notifications, reports and an append-only audit trail.

## Features
- **Auth & onboarding:** register → email verification → admin approval (role + team) → active.
  Pending, rejected, suspended and deactivated accounts can't read CRM data (enforced by RLS).
- **Roles:** Developer, Admin, Manager (scoped to teams they manage), Employee (assigned, shared and own unassigned leads).
- **Map dashboard:** Leaflet + OSM tiles, status-coloured pins with priority marks, clustering,
  layer toggles (leads, territories, employees, visits), search, filters, fit/locate/fullscreen/refresh,
  click-to-add leads, unmapped-leads list, contextual side panel.
- **Leads:** full record incl. construction fields (project type, value, BOQ), 10-step status workflow,
  Lost reasons, duplicate phone/email detection, CSV import/export, soft delete.
- **Ownership:** assign/transfer with reasons, transfer requests, cross-team approval by Developer/Admin,
  collaborators (viewer/contributor/editor, same team only), full history.
- **Territories:** draw/edit polygons stored as PostGIS geometry, overlap detection, automatic
  lead-in-territory labelling — never changes lead ownership.
- **Tasks & activities:** derived overdue status, automatic site-visit task, a single On-Hold reminder
  that follows the follow-up date and is cancelled when the lead leaves On Hold.
- **Location sharing:** opt-in, browser-based, only while the tab is open; visible to the employee,
  their team managers and Developers/Admins.
- **Notifications:** in-app, live unread count; hourly database job for overdue tasks and follow-ups due within 24h.
- **Reports:** KPIs and charts computed in the database under the viewer's permissions.
- **Audit log:** append-only, written by database functions/triggers.

See [CRM enhancements](docs/ENHANCEMENTS.md) for Files, Pictures, Progress, Attendance, Notes and profile setup.

## Tech stack
TanStack Start (React 19, TypeScript, Vite), Tailwind CSS v4, shadcn/ui, Lucide, TanStack Query,
Zod, Leaflet (+ markercluster, Geoman), Recharts, PapaParse. Supabase (Postgres + PostGIS, Auth,
RLS, SQL functions, pg_cron, Realtime).

## Project structure
```
src/routes/                 pages (file-based routing)
  _authenticated/route.tsx  signed-in gate
  _authenticated/_app/      active-member area: map, leads, tasks, territories, teams, employees, reports, admin pages
src/components/crm/         app shell, lead detail/forms/dialogs, shared UI
src/components/map/         Leaflet map (browser-only, lazy-loaded)
src/hooks/                  data hooks (current user, directory, leads, stats)
src/lib/crm.ts              labels and pure helpers
supabase/migrations/        schema, RLS, functions, triggers, cron
tests/integration/          end-to-end permission test against Supabase
docs/                       deployment and owner bootstrap guides
```

## Security model
- Every business table has `organization_id` and RLS enabled. Permission helpers live in a
  non-exposed `private` schema; sensitive multi-step actions are `SECURITY DEFINER` functions with
  `search_path = ''` that validate the caller.
- Roles are stored in `user_roles`, never in user-editable metadata. Users can't change their own
  role, status, team or approval. Ownership/status/team can only change through the workflow functions.
- Audit logs, activity history and status history have no update/delete paths for app users.

## Setup & deployment
GitHub is the source of truth across Lovable, Codex and other compatible development tools.
Develop on `Conspiracy2x/simex-crm` `main` and release through an approved upstream review. See [deployment](docs/DEPLOYMENT.md), [communications setup](docs/COMMUNICATIONS.md)
and [first Developer provisioning](docs/BOOTSTRAP_OWNER.md).

## Testing
- `bun run test` — unit tests. Run `bun run typecheck` and `bun run lint` before release.
- `bun tests/integration/permissions.e2e.ts` — 162 permission/workflow checks against a real
  Supabase project with temporary Developer/Admin/Manager/Employee accounts (cleans up after itself).

## Known limitations
- Browser geolocation stops when the tab is closed or backgrounded; there's no background tracking.
- Reminder notifications run hourly, so they can be up to an hour late.
- The default OpenStreetMap tile server has a fair-use policy; switch the tile URL for heavy use.
- Addresses aren't geocoded automatically (no paid geocoder): place leads by clicking the map,
  entering coordinates, or using the device location.
- Single organization today; `organization_id` is in place for future multi-org support.
- Vercel deployment is configured but not verified from this workspace (see deployment guide).
