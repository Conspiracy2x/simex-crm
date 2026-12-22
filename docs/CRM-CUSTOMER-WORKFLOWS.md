# SIMEX CRM customer workflows

## Release order

1. Confirm that the existing CRM production project has all repository migrations through `20261208064212_lead_file_activity_log`. Take a restorable database backup and verify it on an isolated instance.
2. Rehearse `20261222101350_crm_customer_workflows.sql` followed by `20261222105355_crm_workflow_verification_fixes.sql` in a disposable database. Measure the primary-location backfill and indexes if the lead or GPS tables are large.
3. During the approved release window, confirm the existing production project reference, link the Supabase CLI to that project, and run the dry run below. Apply the reviewed pending SQL only if the output contains exactly the two migrations above, in that order, or just the follow-up if the first migration is already recorded. Verify the ledger and data before releasing the matching frontend through the development fork's `main` and a reviewed upstream pull request. The previous frontend uses direct writes, so plan for a brief tracking interruption between database and frontend updates.
4. Open **Settings → Company tracking schedule** as a Developer and review the initial schedule. Existing organizations receive Saturday–Thursday, 9:00 AM–6:00 PM Asia/Dhaka, plus 30/180/300-second targets, a 5-minute stop minimum, and a 100-meter detection radius.
5. Run the checks below. Enable the independent GPS retention job once its data-removal policy and the deployment are approved.

From the repository root, after confirming the authorized production project reference:

```sh
supabase link --project-ref "$SIMEX_CRM_PROJECT_REF"
supabase migration list --linked
supabase db push --linked --dry-run
supabase db push --linked
supabase migration list --linked
```

Run the write command only in the approved release window. If the dry run includes different migrations, reconcile the ledger before continuing. Once verified, publish the audited application changes, let CI and the Vercel preview pass, and merge the reviewed upstream pull request for production.

The existing Supabase URL and publishable-key configuration are sufficient. The app uses the existing authenticated client and the private `crm-sales-documents` bucket. Mobile location sharing requires HTTPS, browser consent, and an active web session. The optional Photon lookup uses a rounded neighborhood point, sends that point only when a viewer requests it, and caches its result in memory for 30 minutes. The route itself uses recorded GPS samples.

## Database and access changes

The migration adds customer relationship fields and primary/additional customer locations, tracking schedules, latest GPS state, device-status reports, visits, product categories, products, sales orders and items, deliveries and items, and a read-only fulfillment view. It adds narrowly scoped RPCs, private reporting and storage policies, server-authoritative quantities and BDT totals, GPS signals, and the retention function.

The follow-up adds consent broadcasts, access and shift checks at acquisition time, persisted route breaks, manual visit request IDs, approved-delivery row versioning, and scoped import history. Existing lead coordinates and addresses seed primary locations without clearing old fields. Additional map pins use the original customer relationship. Map totals come from a single organization-level RPC that accepts no map filters.

Sales visibility is determined by the creator's identity and the existing Developer or manager scope. Manager approval is checked again inside transaction-locked RPCs. Company-wide map totals require existing organization-administrator access. GPS detail uses active sharing and scoped management reads, plus self-history. Coordinates are sent by the employee client. The backend checks active membership, consent, time window, timestamp, coordinate bounds, accuracy, and sample plausibility.

Excel imports accept the first worksheet of an `.xlsx` file. Use CRM lead numbers for customer/project matching, unique product codes, and Sales Order Items export IDs for delivery rows. Duplicate keys are rejected by the database. Supported imports run through the same save and approval RPCs as manual workflows.

## Verification queries

Run the following in the intended project's SQL Editor after applying the migration.

```sql
select version, name
from supabase_migrations.schema_migrations
where version in ('20261208064212', '20261222101350', '20261222105355')
order by version;

select
  count(*) filter (where has_position) as leads_with_existing_positions,
  count(*) filter (where has_position and has_primary) as matching_primary_locations
from (
  select (l.latitude is not null or l.longitude is not null or nullif(btrim(l.address),'') is not null)
    as has_position,
    exists (select 1 from public.crm_customer_locations c where c.lead_id=l.id and c.is_primary)
    as has_primary
  from public.leads l
) migration_check;

select c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relname like 'crm\_%' escape '\' and c.relkind='r'
order by c.relname;

select id, public, file_size_limit
from storage.buckets where id='crm-sales-documents';

select
  has_function_privilege('anon','public.crm_record_location(double precision,double precision,double precision,timestamptz)','EXECUTE') as anonymous_gps,
  has_function_privilege('authenticated','private.crm_purge_gps()','EXECUTE') as browser_retention,
  has_table_privilege('authenticated','public.employee_locations','INSERT') as direct_gps_insert;

select count(*) as over_fulfilled_items
from public.crm_sales_items i
where i.quantity < coalesce((
  select sum(di.quantity)
  from public.crm_delivery_items di
  join public.crm_deliveries d on d.id=di.delivery_id
  where di.order_item_id=i.id and d.status='confirmed'
),0);
```

The three privilege checks should return false, the document bucket should be private, and over-fulfilled item count should be zero. Primary-location counts should match for existing positioned leads. Compare results from approved employee, in-scope manager, out-of-scope manager, and Developer test accounts. Check live GPS only with the test employee's explicit consent and the approved working schedule.

## Configure automatic GPS retention

Expired GPS and unconfirmed visits become unreadable through the new access policies after 90 days. Physical deletion runs separately from Communications. In the approved rollout window, verify that `pg_cron` is available and create this GPS-specific job as a database administrator. The server-side role running the job must have permission to call `private.crm_purge_gps()`.

```sql
select extname from pg_extension where extname='pg_cron';

select jobid,jobname,schedule,active
from cron.job where jobname='simex-crm-gps-retention';

select cron.schedule(
  'simex-crm-gps-retention',
  '15 20 * * *',
  'select private.crm_purge_gps()'
);

select j.jobname,r.status,r.start_time,r.end_time,r.return_message
from cron.job j left join cron.job_run_details r on r.jobid=j.jobid
where j.jobname='simex-crm-gps-retention'
order by r.start_time desc nulls last limit 5;
```

The schedule runs at 2:15 AM Asia/Dhaka when `cron.timezone` is UTC. Check `SHOW cron.timezone` first and adjust the expression to retain the intended local time if the project uses another scheduler timezone. Review job history before calling automatic retention operational. Confirmed visits remain independent of the purged GPS records.

## Rollback

If the application release must be reverted, roll back to the previous application deployment. Keep the additive tables, the confirmed sales and visit records, uploaded files, and location mappings. Stop client GPS uploads at the checked RPC until the release is repaired. Older bundles can display their existing pages, but their former direct GPS writes will fail under the new policy, so treat that as a temporary location-sharing interruption and verify the approved recovery plan before release.

If the GPS retention job needs to be stopped, use the database administration session to run `SELECT cron.unschedule('simex-crm-gps-retention');`. This stops future deletes. Recovery of already expired and deleted GPS records depends on the approved backup and retention policy. Never restore an entire production database over newer business records as a routine application rollback.

## Manual checks before release

- Test foreground sharing, permission denial and restoration, separate browser tabs, weak GPS, network interruption, and shift boundaries on representative Android and iOS devices.
- Review older stored GPS samples and the definition of travel gaps. Compare the estimated route with a controlled trip using a consenting test employee.
- Run concurrent confirmations from separate manager sessions against remaining delivery quantity. Use test orders and deliveries only.
- Round-trip representative Excel workbooks through each workflow, including duplicate, invalid and excluded rows. Verify browser downloads and record visibility per role.
- Confirm the retention job's first successful run after activation.
