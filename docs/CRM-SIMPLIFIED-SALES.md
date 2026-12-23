# SIMEX CRM simplified sales

## Workflow and permissions

Open a customer and select **Products Sold → Add Sale**. Add manually named items, quantities, measurement units and BDT values. Save a draft or submit it for approval. Managers and Developers can review and approve within their existing scope. They can return records with a reason, approve their own eligible records directly, or cancel records with an auditable reason.

Historical entries use the original sales date. Unknown item values are stored as null. An entirely unvalued record has a null sale total. Approved recorded amounts contribute to sales totals. Approved quantities appear in product history by unit. Existing historical supplies are read as quantity-only entries. Existing deliveries are available in each sale’s archive, excluded from sales and quantity aggregation.

Employees can read sales and historical supplies for customers they can access. Read access grants no ability to modify, cancel or approve another employee’s record. Management approval uses the existing employee and team scope, and company-wide figures on the map use the existing financial-admin check. The central Sales page totals use the viewer’s database visibility. Project values remain in customer details and are excluded from sales revenue. Existing GPS, Achievements, client logos, project progress, Lock-In rules and Communications are retained.

## Release order

Verify a restorable backup and the existing Supabase migration ledger. The following is the dependency order for any entries still pending.

1. `20261222101350_crm_customer_workflows.sql`
2. `20261222105355_crm_workflow_verification_fixes.sql`
3. `20261222113236_customer_sales_supplies_achievements.sql`
4. `20261223063859_simplify_sales_recording.sql`

Run the reconciliation queries below immediately before and after the approved deployment while sales writes are paused. Use the existing production project and a reviewed upstream release. Coordinate the migration and frontend update in the same window because the migration retires browser access to the old catalog-dependent sale, delivery and sales import RPCs. Test the new Sales route and a customer profile after releasing the app. Existing Vercel and Lovable configuration is sufficient.

## Retained data and objects

- `crm_sales_orders`, `crm_sales_items` and category rows still hold the original sale, amounts, dates, item snapshots and project links. New manual values are separate from the legacy generated line amounts. Existing records are not backfilled or copied. The new reporting views unite the same records under the existing RLS policies.
- `crm_products`, `crm_deliveries`, `crm_delivery_items`, fulfillment view, historical supply tables, old RPC definitions, storage documents and audit records remain for history, dependency integrity and controlled recovery.
- Existing sales, legacy historical supplies, delivery documents, customer logos and supporting documents keep their links. Auto-approval metadata is captured on new decisions. Historic approval events remain in the audit trail where recorded.
- A sale with delivery history can be cancelled with a reason. The linked archive remains intact. To correct a cancelled sale with such history, record a new sale with the correction rather than rewriting delivered items.

## Reconciliation and verification SQL

Capture the following outputs on both sides of the migration before recording any new sales. They should match exactly.

```sql
select
  (select count(*) from public.crm_sales_orders) as sales,
  (select count(*) from public.crm_sales_items) as sales_items,
  (select count(*) from public.crm_historical_supplies) as historical_supplies,
  (select count(*) from public.crm_historical_supply_items) as historical_supply_items,
  (select count(*) from public.crm_deliveries) as archived_deliveries,
  (select count(*) from public.crm_delivery_items) as archived_delivery_items,
  (select count(*) from public.crm_products) as catalog_products,
  (select count(*) from public.crm_product_categories) as categories,
  (select count(*) from storage.objects where bucket_id = 'crm-sales-documents') as supporting_documents,
  (select count(*) from public.audit_logs where entity_type in ('sales_order', 'historical_supply', 'delivery')) as sales_audit_events;

select status, count(*), sum(total) as value from public.crm_sales_orders group by status order by status;
select organization_id, date_trunc('month', ordered_on::timestamp)::date as month, sum(total) as approved_bdt
  from public.crm_sales_orders where status='confirmed' and total is not null group by 1,2 order by 1,2;
select 'sale' as source, unit, count(*), sum(quantity) from public.crm_sales_items group by unit
union all
select 'historical', unit, count(*), sum(quantity) from public.crm_historical_supply_items group by unit
order by 1,2;
```

After the migration, check the permissions and compare approved values with their contributing line amounts.

```sql
select version,name from supabase_migrations.schema_migrations
where version in ('20261222101350','20261222105355','20261222113236','20261223063859') order by version;

select has_function_privilege('anon','public.crm_save_simple_sale(uuid,jsonb,jsonb,text)','EXECUTE') as anonymous_write,
       has_function_privilege('authenticated','public.crm_save_delivery(uuid,uuid,jsonb,jsonb)','EXECUTE') as legacy_delivery_write,
       has_table_privilege('authenticated','public.crm_sales_orders','UPDATE') as direct_sale_write;

select count(*) as approved_total_mismatches
from public.crm_sales_orders o
where o.status='confirmed' and o.total is distinct from (
  select sum(i.value) from public.crm_sale_record_items i where i.source='sale' and i.record_id=o.id
);
```

The three permissions should be false. The mismatch count should be zero. In the disposable database fixture, the migration preserved 2 sales, 4 sales items, 2 historical supplies, 2 historical items, 2 deliveries and 2 delivery items. Approved sales stayed at BDT 2,163.25, with 2.125 tons and 6 pieces on legacy sales, and 25.5 metres on historical records. Separate tests exercised exact manual values, unknown values, the review and correction cycle, cancellations, organization scope, and breakdown reconciliation. These are fixture results.

## Rollback and remaining checks

If deployment fails, pause sales writes and favor a forward fix while retaining the additive migration and data. The previous UI expects the legacy write RPCs and price/unit model. Re-enabling those grants after new manual records exist requires a reviewed compatibility migration that excludes manual records from legacy write paths. A frontend rollback alone can restore the rest of the CRM but cannot restore the old sales editor safely. A full backup restore is an operator decision for a verified restorable backup and must account for any writes made afterward. Keep newly captured records and audit data.

Before production acceptance, repeat the reconciliation on the actual database, verify the approval queue with separate authorized test roles, confirm a collaborator loses sales visibility when their customer access is removed, and smoke-test the existing hosted app and private documents. The hosted Supabase and Vercel production environments were outside local testing.

## Verification in this workspace

Frozen dependency installation, type checking, 210 Vitest tests, disposable database fixtures, lint, the dependency audit, the Lovable build and the Vercel-targeted build passed. Lint reported 13 existing Fast Refresh warnings. Chromium covered desktop and mobile routes with isolated API fixtures, including category creation during a draft, multi-item manual entry, submitting and approving, customer sales history, unknown values, map breakdown, GPS status, Achievements and logos. The real Supabase permission script was extended for collaborator visibility and manager approval. Run it only against a disposable local Supabase environment.

## Changed files

- Sales route, editor and records: `src/routes/_authenticated/_app/sales.tsx`, `src/components/crm/sales-editors.tsx`, `src/components/crm/customer-supplies.tsx`, `src/lib/sales-records.ts`.
- Categories and refresh: `src/components/crm/catalog-editors.tsx`, `src/hooks/use-sales-catalog.ts`, `src/hooks/use-sales-workflow.ts`.
- Map and customer profile: `src/components/crm/company-sales-summary.tsx`, `src/components/crm/company-sales-breakdown.tsx`, `src/components/crm/lead-detail.tsx`, `src/components/crm/customer-workspace.tsx`, `src/routes/_authenticated/_app/map.tsx`.
- Project display: `src/components/crm/lead-lock-in.tsx`, `src/components/crm/map-business-filters.tsx`, `src/routes/_authenticated/_app/leads.index.tsx`, `src/routes/_authenticated/_app/reports.tsx`, `src/routes/_authenticated/_app/audit.tsx`, `src/hooks/use-secured-projects.ts`, `src/lib/leads-log.ts`.
- Removed obsolete frontend modules: `src/components/crm/catalog-line-fields.tsx`, `src/components/crm/sales-exchange.tsx`, `src/components/crm/secured-projects-summary.tsx`, `src/lib/crm-excel.ts`, `src/lib/sales-order-totals.ts` and the tests dedicated to the removed spreadsheet and unit-price helpers.
- Migration and verification: `supabase/migrations/20261223063859_simplify_sales_recording.sql`, `tests/integration/customer-workflows-local.mjs`, `tests/integration/permissions.e2e.ts`, `src/test/leads-log.test.ts`.
