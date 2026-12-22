# CRM customer profile and sales rollout

## Release order

Use the existing SIMEX CRM Supabase project. Check the migration ledger and verify the backup and restore procedure before approval. Rehearse the pending sequence on an isolated database.

1. `20261222101350_crm_customer_workflows.sql`
2. `20261222105355_crm_workflow_verification_fixes.sql`
3. `20261222113236_customer_sales_supplies_achievements.sql`

From the repository root, after verifying the target and obtaining production approval:

```sh
supabase link --project-ref "$SIMEX_CRM_PROJECT_REF"
supabase migration list --linked
supabase db push --linked --dry-run
supabase db push --linked
supabase migration list --linked
```

Run the write command only if the dry run shows the reviewed pending migrations in order. Promote the matching application through the reviewed GitHub workflow. Use the existing Vercel and Lovable configuration. No new environment variables, services, email jobs, or provider settings are required.

## Scope

- Adds configuration to `crm_product_categories` and a category reference to sales line snapshots. Historical snapshot labels remain intact. The one-time backfill associates existing lines with the product’s current category ID. Measure this update and its row locks on production-sized isolated data.
- Adds `crm_historical_supplies` and `crm_historical_supply_items` with scoped read policies, audited state transitions, and request/reference/import duplicate controls. Rows enter the import approval queue as Submitted.
- Adds `crm_customer_meetings` for physical meetings and `crm_customer_logos` for current logo references. Existing visits, files, and communications retain their workflows.
- Creates the private `crm-customer-logos` bucket. Logo uploads use optimized thumbnails and immutable paths. Meeting and historical-supply attachments use the existing private `crm-sales-documents` bucket under separately authorized prefixes.
- Company sales reporting is restricted to existing organization financial administrators. Category edits are available to organization Developers and Managers. Historical supply approvals use the existing employee/team approver rule. Meetings and logos use existing lead access helpers. Approved historical quantities are separate from sales and confirmed-order balances.

## Post-migration SQL checks

```sql
select version,name from supabase_migrations.schema_migrations
where version in ('20261222101350','20261222105355','20261222113236')
order by version;

select relname,relrowsecurity
from pg_class where oid in (
  'public.crm_historical_supplies'::regclass,
  'public.crm_historical_supply_items'::regclass,
  'public.crm_customer_meetings'::regclass,
  'public.crm_customer_logos'::regclass
) order by relname;

select id,public,file_size_limit from storage.buckets
where id in ('crm-customer-logos','crm-sales-documents');

select
  has_function_privilege('anon','public.crm_company_sales_periods()','EXECUTE') as anonymous_sales_access,
  has_table_privilege('authenticated','public.crm_historical_supplies','UPDATE') as direct_supply_write,
  has_table_privilege('authenticated','public.crm_customer_logos','INSERT') as direct_logo_registration;

select count(*) as active_logo_references_without_objects
from public.crm_customer_logos l
where not exists (
  select 1 from storage.objects o where o.bucket_id='crm-customer-logos' and o.name=l.storage_path
);

select count(*) as confirmed_order_total_mismatches
from public.crm_sales_orders o
where o.status='confirmed' and o.total<>coalesce((
  select sum(i.line_total) from public.crm_sales_items i where i.order_id=o.id
),0);
```

All four RLS flags should be true. Both buckets should be private. All three privilege checks should be false. Missing logo references and confirmed total mismatches should be zero.

Use approved Developer, Manager and employee sessions to compare the map periods and unfiltered breakdown totals. Run a historical supply through submit, return, edit, resubmit and approve. Compare totals and remaining delivery balances before and after approval. Verify cross-organization denial, document downloads, transparent logo replacement, removal, and private storage access. Repeat on a phone and tablet. Test simultaneous approvals in two independent PostgreSQL/API sessions on an isolated project.

## Rollback

If the application release must be withdrawn, roll back the application through the existing deployment workflow. Keep the additive tables, uploaded documents, category configuration, and history. The old application can continue using its existing sales and visit endpoints. Review any proposed reversal of the new catalog guard or data backfill separately with a backup and a migration ledger plan. Reconcile stale or unreferenced logo objects through the Storage API using authorized maintenance, after checking the active reference table.
