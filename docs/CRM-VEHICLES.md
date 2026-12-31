# SIMEX CRM — Vehicle management

Status: local development; production migration, CI, deployment, real-device and live accounts not verified. No production settings changed.

## Architecture and permissions
The `/vehicles` route uses the existing authenticated app shell, TanStack Query, shadcn components and organization-private Realtime doorbell. Map controls display only company availability, not a vehicle location. The server owns reservations and lifecycle. New isolated fleet relations store settings, vehicles, drivers, assignments, bookings, destinations, linked tasks, maintenance/unavailability blocks, events and notification deduplication keys. There are no new browser table grants; RLS is enabled. Public SECURITY DEFINER RPCs require active organization membership, safe search paths and explicit management or reporting scope. Calendar and availability project only operational fields; detailed fields and linked customers are re-authorized on access. Private lifecycle functions are unavailable to browser roles.

| Capability | Developer/Admin | Manager | Employee |
|---|---|---|---|
| Availability/calendar | Organization | Organization | Organization |
| Details, transitions, history | Organization | Self and assigned subordinate employees | Self |
| Book on behalf | Organization | Assigned subordinate employees | No |
| Manage vehicles/drivers/settings/maintenance | Yes | No | No |
| Customer data | Existing lead authorization | Existing lead authorization | Existing lead authorization |

Driver personal licence and remarks stay in the management RPC. Bookings snapshot names and original timing, and are not tied to a member FK that would prevent account removal. Task links cascade only if the existing task is deleted; this never deletes a booking. Customer deletion nulls linked references and restricts retained customer-linked destinations.

## Integrity
All fleet mutations lock the organization row and update its fleet settings row, serializing booking and lifecycle changes. Partial unique indexes prohibit simultaneous active trips on the same vehicle or driver. Overlap checks use half-open time ranges with snapshotted buffers, driver and vehicle conflicts, reservations, maintenance, and indefinite overdue occupancy; actual return replaces scheduled end for completed trips. A future reservation does not occupy a currently free vehicle. Request UUIDs prevent repeat bookings/actions. Existing confirmed records retain their buffer and grace when settings change. Full-day reservations use Dhaka midnight to midnight; starting remains subject to the configured grace window. Hourly booking is same-day; multi-day spans calendar dates.

No-show expiry is authoritative in server reads and conflict checks, including when no browser is open. A later successful mutation persists expired records. To persist status and proactively send deduplicated reminders without user activity, a separate optional job is required. Do not activate a job without explicit approval. `private.fleet_sweep_all()` is intended for trusted server/database execution; it is not executable by anonymous/authenticated browser roles. Never reuse or modify Communications or reminders jobs. Existing notification rows are preserved.

Booking with Schedule Visit is one database transaction; errors roll back both task and reservation. Existing visit tasks can link to reservations using the edit task dialog. Vehicle actions do not change visit status or task statistics.

## Release order
1. Confirm earlier CRM migration ledger, especially reporting, task assignment and workflow-options dependencies; use `docs/sql/vehicle-management-preflight.sql` read-only. Capture backup/recovery availability and aggregate counts. Stop for conflicting schema or missing prior migrations.
2. After explicit authorization, apply `supabase/migrations/20261231140000_vehicle_management.sql` once, in one transaction using the existing migration workflow. Do not run this on another project. Only additive fleet objects and expansion of the existing workflow option kind constraint/default purposes are intended. Use a short lock timeout and abort on lock or schema mismatch.
3. Run `docs/sql/vehicle-management-postflight.sql` read-only, compare counts, confirm ledger and PostgREST reload. Verify browser-role denial and approved test-account behavior in staging/isolated fixtures first.
4. After separate push/deploy approval, publish normal reviewed updates on the existing main development fork, review PR/CI upstream and confirm intended Vercel deployment. Never force-push. Preserve Lovable sync.
5. Optional job, separate approval: inspect existing pg_cron installation/access and jobs; if available, schedule **one** dedicated fleet-only job with SQL `SELECT private.fleet_sweep_all();` (e.g. every minute after runtime checks). No secrets, HTTP, pg_net, Vault, Communications scheduler or external service required. Do not activate now. Verify job's execution and no-show/overdue notification deduplication. Remove only the fleet job if needed.

Recovery: before deployment, prefer rolling back a failed transaction. After fleet data exists, do not drop tables, truncate records or blindly reverse enabled functionality. Pause fleet UI exposure through a normal corrective deployment, preserve booking history and prepare a targeted forward correction. Restore from a verified recovery point only with separate authorization and assessment of unrelated CRM changes.

## Known limitations / follow-up
- No production or actual physical device verification. Multi-session race tests against real PostgreSQL and controlled live permission tests are still required.
- Photos are optional but not implemented: the UI uses a car icon and driver names; no public storage bucket or new insecure upload path was created.
- Daily, weekly and monthly desktop resource timelines use a compact single lane with an accompanying agenda; dense overlapping maintenance/overdue blocks need real-data verification. Mobile uses agendas.
- Report export follows existing Excel-compatible CSV conventions. Dedicated utilization percentages and actual-vs-available time analytics require a defined working-hours denominator.
- Management can atomically reschedule/reassign future reservations, preserving the booking ID and recording the old/new state. Linked task dates must remain in the proposed period.
- Standalone bookings are available from Vehicles, not represented as synthetic task records. Task detail links are implemented; richer task board previews and all mobile map interactions need further verification.
- Server-authoritative expiration works independently of browser sessions; proactive reminders require approval and activation of the dedicated background job.

## Local verification evidence
- Frozen Bun install: exit 0; package and lockfile unchanged.
- Application suite: 317 tests in 53 files, exit 0. Includes Dhaka day boundary, full-day, hourly and multi-day period formatting.
- Full disposable database fixture suite: exit 0. Fleet fixture covers reservation deduplication, conflicts, separate organization scope, calendar redaction, direct table/RPC denial, maintenance, cancellation, trip start/return, buffer, no-show expiration, deduplicated notifications, full-day blocking, atomic visit rollback/linking, archive blocking, atomic reschedule and retry. A real two-session PostgreSQL race test remains outstanding.
- TypeScript: exit 0 after fixing initial strict-type errors. ESLint: exit 0 (13 existing fast-refresh warnings). Lovable-compatible and Vercel-targeted builds both returned exit 0 after the final refinements.
- Chromium fixture browser layout checks passed at 1440×900, 810×1080, 390×844, 360×640 and 844×390 for overview, calendar, review dialog and management. These were local mocked-API UI checks, not live production or physical-device testing.
- Dependency audit: exit 1; same 11 advisories as the prior audit (five high, four moderate, two low across four packages). No dependency or lockfile changes. Track as separate release-security work.
- Production verification, real concurrency tests, secure optional photos and complete utilization metrics remain pending. Map quick view supports switching within its persistent dialog via the vehicle selector; direct switching by clicking a second map icon while the modal is open is not yet implemented. No push, deploy, production SQL or scheduler activation.
Final browser rerun (after fixing the fixture's own workflow-option response): overview, calendar, booking review, management and no page-width overflow passed at 1440×900, 810×1080, 390×844, 360×640 and 844×390. The map quick-view opened and changed vehicle via the existing dialog selector at 1440px and 390px without route navigation. Mock API data and map tiles do not represent production. The task cards in the map fixture are not integrated with this test server.
