# SIMEX CRM pre-deployment audit

December 28, 2026 · Asia/Dhaka

## Release decisions

| Area | Audit outcome |
| --- | --- |
| Reporting | Profile rows, role rows, team memberships, and private profile images follow current reporting scope. Explicit assignments take precedence over legacy team membership. An unconfigured reporting relationship still uses the existing team fallback. Lead creator rights remain on unassigned leads. Assigned leads follow their owner and explicit collaboration grants. |
| Access enforcement | Assigned lead and transfer checks use current reporting, with the RLS read path sharing the lead authorization helper. Existing shares remain valid under the original collaboration rules. Employee locations, tasks, and visits continue using current report scope. Sale approval follows current reporting, and explicitly shared confirmed sales remain readable. Pipeline estimates are withheld when linked sales are restricted. |
| Realtime | Location and consent signals are sent to entitled viewers via existing private personal topics. The visit prompt now listens on the employee’s personal topic. Other organization invalidation channels send empty payloads and clients refetch through RLS. |
| Options | Administrators can add, rename, reorder, and archive visit purposes and outcomes, follow-up actions, task types, lead sources, and meeting purposes and outcomes. The same Settings section opens existing product category management. Old business records retain their saved text. |
| Suggestions | Sales history search waits for two characters, debounces requests, escapes wildcard input, deduplicates display names, and returns at most eight matches. Confirmed sales, customer, item, and active category access are enforced server-side. Manual entry stays available. |
| Tracking | Web Locks remain the first choice for one active browser tab. The older-browser lease is verified after acquisition and cancelled on conflicting storage events. Browsers release ownership before waiting for permission and when a page is hidden or suspended. Existing accuracy thresholds, geofence dwell and exit checks, bounded watchers, network cancellation, consent checks, and working-hour enforcement are retained. |
| Migration safety | The workspace migration adds tables, constraints, helpers, and indexes. The audit migration preserves existing business rows and access grants, seeds option records, and replaces authorization and notification functions. Both retain precise monetary columns. The database fixtures apply both migrations in order and compare existing business data. |

## Production sequence

1. Confirm the established production project and check the migration ledger. Run [map-workspace-preflight.sql](sql/map-workspace-preflight.sql) in a read-only session. Retain aggregate output and verify backup or recovery options before requesting approval.
2. Verify the original migration chain. Relevant dependencies include `20261222101350`, `20261222105355`, `20261222113236`, `20261223063859`, `20261223111500`, and `20261227103303`. Resolve any divergence instead of renumbering or replaying old migrations.
3. After explicit production database approval, apply only pending migrations in version order through the existing Supabase migration workflow:
   1. [20261228054438_map_workspace_pipeline.sql](../supabase/migrations/20261228054438_map_workspace_pipeline.sql)
   2. [20261228061014_workspace_release_hardening.sql](../supabase/migrations/20261228061014_workspace_release_hardening.sql)
4. Run [map-workspace-postflight.sql](sql/map-workspace-postflight.sql) and compare the preflight counts again. Both versions should be recorded, each integrity check should return zero, new application RPCs should reject anonymous callers, and the private visit/location implementation functions should reject browser roles.
5. Confirm the updated RPCs respond through authenticated PostgREST and verify the acceptance checklist with approved test accounts. The workspace application depends on these migrations. Publish the approved code to the fork, promote through the upstream pull request, and verify the intended Vercel build after separate release approval.

Plan for ordinary index-build and schema locks, especially on leads, tasks, and sales items. Use a quiet window and a short lock timeout. Abort on unexpected locks, version discrepancies, permission changes, or count differences. If a transaction fails, confirm the ledger and catalog before retrying. If a committed migration needs mitigation, pause promotion and use a reviewed forward fix or approved recovery procedure. An application rollback to a compatible revision does not remove stored opportunities, task links, or dropdown history. Do not drop the new tables after users have recorded data.

## Production acceptance

- Test two Managers with employees in the same legacy team but different explicit reporting relationships. Compare scoped profile, role, lead, location history, task, visit, sale, pipeline, transfer, and dashboard reads through both the app and direct authenticated API. Confirm explicit shares remain visible and company sales aggregates are unchanged for authorized viewers.
- Reassign a test employee. Confirm previous-manager data disappears after invalidation and the new manager can see it. Verify only entitled viewers receive location signals and no record details appear in the broadcast body.
- Check option administration as Developer and Admin and denial as Employee. Rename, archive, and restore a test option and confirm old records retain their text.
- Verify product history suggestions against approved fixture data, including duplicate names, restricted customers, archived categories, units and manual entry.
- Inspect desktop and phone layout, map tool access, marker visit labels, and all dashboard widgets. Keep messages and live customer records out of deployment smoke tests.

## Physical-device testing still required

Use approved employee and manager accounts and a dedicated test geofence on Android 13 Chrome, iOS Safari, and an installed PWA on each platform.

- Grant, decline, and revoke location permission. With sharing off or outside work hours, verify that fresh points are not collected and that stale or hidden states are accurate.
- Open CRM in two tabs and exercise tab switching, install mode, reload, rotation, backgrounding, and resume. Check that one foreground tab is active and uploads do not double. Record battery use over comparable stationary and moving sessions.
- Walk into, past, and out of test geofences with both good and poor GPS accuracy. Verify the dwell threshold, overlap selection, duplicate suppression, recorded departure, and manual visit fallback. Confirm a scheduled task remains open until the employee confirms the visit.
- Go offline mid-visit, reconnect, and distinguish a stale fix from a fresh measurement. Confirm that permissions and working hours are rechecked on recovery.
- Observe Browser/PWA suspension independently. Continuous background tracking is not guaranteed by this browser implementation.

## Known limits

Live Supabase, cross-device GPS, true mobile Safari rendering, and production migration and deployment were not exercised in this audit. Application fixtures cannot measure battery drain or mobile OS permission behavior. Legacy unassigned team rights and explicitly granted collaboration are intentional access exceptions. Generic Realtime invalidations can indicate that some organization activity occurred, but contain no protected business data. Duplicate checks may provide an anonymized duplicate warning without a restricted record ID.

## Local verification results

- Frozen-lockfile install, TypeScript, 271 Vitest tests, the full disposable database fixture suite, dependency audit, and both Lovable-compatible and Vercel-targeted builds passed. Lint passed with zero errors and 13 existing warnings.
- The database fixture applied both release migrations, exercised RLS with two managers in the same team, checked an explicit share, tested product search and option archive visibility, verified empty Realtime payloads on entitled personal topics, and ran both read-only release SQL scripts on the disposable schema.
- Chromium passed nine dimensions from 360×740 to 1920×1080, including tablet portrait and phone landscape. Browser fixtures exercised the dashboard and mobile tabs, a confirmed marker label at close zoom, opportunity creation, visit scheduling, option administration, and sales history suggestions alongside manual entry.
- A separate Supabase Auth/PostgREST end-to-end test requires a disposable running Supabase stack. No Docker or equivalent local stack was available in this environment, so its updated scenarios remain a release acceptance check.
