# SIMEX CRM map workspace verification

December 28, 2026 · Asia/Dhaka

## Implementation

| Area | Local implementation |
| --- | --- |
| Desktop dashboard | Manager portraits and names beside Search. Admin and employee portraits in the bottom controls, with directories for overflow. Three equal Sales cards, Today’s Tasks, Yesterday’s Tasks, three Recent Leads plus the accessible total, Latest Sale, and Sales Pipeline. |
| Compact layouts | Sales cards remain visible. Existing Map Controls and Recent Activity sheets provide access to directories, visit review, leads, sale, and pipeline. Narrow tablet layouts use the directory when inline portraits would compete with Search or cross the viewport. |
| Reporting | One explicit reporting manager per employee. Developer and Admin assignment with role, organization, and cycle checks. The employee directory supports an unassigned filter. Existing team-based grants continue for employees with no explicit setting. Explicitly clearing an assignment removes that fallback for the employee. |
| Employee activity | Scoped map profile, current or last location, date-based performance, expandable task and activity lists, travel history, and the manager’s team roster and daily summary. Developed and tested in the existing CRM workspace. |
| Visits | Reuses the existing foreground location service and its consent, work-hours, accuracy, deduplication, and 90-day detailed GPS retention controls. Organization defaults remain configurable and individual locations can override radius and dwell time. Overlap choices come from server-validated GPS candidates. Confirmation and manual recording preserve provenance. Map labels derive from the latest accessible confirmed visit in Dhaka time, with persistent labels at closer zoom levels. |
| Tasks | Schedule a visit for a customer, location, employee, and planned time. Confirming a visit can complete one matching open task for that employee on the same Dhaka day, at the matching site or with no site specified and within two hours of its planned time. Optional follow-up or completed visit tasks are idempotent. Existing ordinary tasks and daily histories remain in place. |
| Pipeline | Separate opportunity records support stages, optional notes and dates, additional categories, a related project reference, and a linked task. The map shows the remaining value and highest-value visible active opportunity. Multiple approved sales can link to one opportunity. Confirmed sales still use the existing approval system. Closed, lost, cancelled, and fully converted opportunities are excluded from active estimates. |
| Conversion privacy | Remaining value is withheld when any linked confirmed sale is restricted for the viewer. The widget excludes those estimates so a viewer cannot infer hidden revenue by subtracting the displayed estimate. |
| Minimal forms | Visit purposes, outcomes, and follow-ups are selectable. Task title presets and lead-source and meeting suggestions reduce typing while preserving editable text. Existing sales units, product categories, and customer selectors are reused. |
| Performance | Exact count and three-row recent lead read, one-row recent sale query, server-side pipeline aggregation, paginated detail queries, and scoped private Realtime invalidation. Confirmed visit marker data is aggregated on the server without loading individual GPS histories. |

## Validation

- Frozen-lockfile installation, TypeScript, lint, dependency audit, 271 application tests, disposable database fixtures, and standard and Vercel-targeted production builds passed. Lint reported 13 existing warnings with zero errors.
- Database fixture coverage included two managers, reassignment, clearing a manager, anonymous and cross-organization rejection, opportunity conversion and restricted estimates, stable creation-order sale selection, visit scheduling and task idempotency, overlapping GPS candidate access and confirmation, and retention of existing sales aggregates and records.
- Chromium fixtures exercised 1920×1080, 1440×900, 1366×768, 1024×768, 768×1024, 360×740, 390×844, 430×932, and 844×390. Checks covered widget order, dashboard fit, directory controls, profile selection, pipeline filtering, and compact activity tabs. Separate browser fixtures also saved a new opportunity and scheduled a visit through the actual forms. Screenshots use synthetic fixture records.

## Open items and release

- Real-device GPS accuracy, battery use, Android Chrome and iOS Safari behavior, and background PWA execution require manual device verification. Browser background location remains subject to operating-system and permission limits.
- Production Realtime, live query performance, and the actual production schema and migration ledger were not exercised.
- The new reporting and activity endpoints enforce scoped access. The legacy organization identity directory remains shared for existing CRM collaboration, and existing lead ownership and sharing rules still determine visibility after reassignment.
- This update adds targeted options and suggestions. It does not add a general-purpose administrator editor for every dropdown, or a new sales product-description suggestion system.

Review [20261228054438_map_workspace_pipeline.sql](../supabase/migrations/20261228054438_map_workspace_pipeline.sql) against the existing Supabase project’s migration history, including the customer workflows, simplified sales, daily task history, and recent sales migrations. After explicit release approval, apply the migration before deploying the compatible application. Verify that employee access, sales totals, notes and files, and mobile visit recording behave as intended with authorized accounts. The local work has not been pushed or deployed and no production database changes were made.

## Changed files
- `docs/CRM-MAP-WORKSPACE-VERIFICATION.md`
- `src/components/crm/customer-achievements.tsx`
- `src/components/crm/customer-workspace.tsx`
- `src/components/crm/daily-task-board.tsx`
- `src/components/crm/lead-detail.tsx`
- `src/components/crm/lead-form.tsx`
- `src/components/crm/map-recent-activity.tsx`
- `src/components/crm/member-map-activity.tsx`
- `src/components/crm/reporting-manager.tsx`
- `src/components/crm/sales-pipeline.tsx`
- `src/components/crm/task-dialog.tsx`
- `src/components/crm/visit-schedule.tsx`
- `src/components/map/crm-map.tsx`
- `src/components/map/types.ts`
- `src/hooks/use-leads.ts`
- `src/hooks/use-location-sharing.ts`
- `src/hooks/use-map-reporting.ts`
- `src/hooks/use-secured-projects.ts`
- `src/lib/customer-workflows.ts`
- `src/lib/map-workspace.ts`
- `src/routes/_authenticated/_app/employees.$userId.tsx`
- `src/routes/_authenticated/_app/employees.index.tsx`
- `src/routes/_authenticated/_app/map.tsx`
- `src/styles.css`
- `src/test/map-workspace.test.ts`
- `src/test/recent-leads.test.ts`
- `supabase/migrations/20261228054438_map_workspace_pipeline.sql`
- `tests/integration/customer-workflows-local.mjs`
