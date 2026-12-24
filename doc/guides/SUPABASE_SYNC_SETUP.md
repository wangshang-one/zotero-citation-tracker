# Supabase hosted sync setup

Configure a clean Supabase project and the plugin account for the canonical v2
database contract. For transaction modes, scheduling and protocol constraints,
see [the sync design](../design/CROSS_DEVICE_SYNC_DESIGN.md). Successful setup does not
replace the [cross-device validation](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md).

The cloud stores portable Citation Tracker state. It does not store Zotero item
metadata, attachments, the OpenAlex API key, or machine-local recovery state.

## Create a clean project

Create a new Supabase project for Citation Tracker. During project creation:

- keep **Enable Data API** enabled;
- **Automatically expose new tables** may be enabled or disabled because the
  baseline grants and revokes the required privileges explicitly;
- **Enable automatic RLS** may be enabled or disabled because the baseline
  explicitly enables RLS on every Citation Tracker table;
- choose the region closest to the devices;
- save the database password securely. The plugin never uses this password.

Do not apply the v2 baseline over an older Citation Tracker database. The
project does not ship a schema-v1 migration path.

## Install and verify the v2 contract

1. Open **SQL Editor** in the empty project and create a query.
2. Paste and run all of
   `supabase/baselines/citation_tracker_sync_v2.sql`.
3. Create a second query, paste and run all of
   `supabase/tests/v2_baseline_contract.sql`.
4. A successful contract check completes without an exception.
5. Run `supabase/tests/v2_upgrade_readiness.sql`. Its
   `overall_database_contract` row must be `PASS`; the PostgREST cache row is
   intentionally `MANUAL` because PostgreSQL cannot inspect another process's
   in-memory schema cache.
6. In a disposable test project only, create a third query and run
   `supabase/tests/v2_storage_lifecycle.sql`. It validates account-isolated
   summaries and conservative maintenance, then rolls back all fixtures.
7. In **Table Editor**, confirm these four tables exist:
   `citation_tracker_accounts`, `citation_tracker_devices`,
   `citation_tracker_citation_chunks`, and `citation_tracker_snapshots`.

The baseline enables per-user Row Level Security, revokes direct snapshot and
chunk writes, exposes guarded RPCs, validates canonical schema-2 payload text
and SHA-256 hashes, enforces revision compare-and-swap, and publishes snapshot
changes through Supabase Realtime.

## Create the hosted account

In **Authentication -> Users**, create or invite the account used by the Zotero
installations and make sure its email is confirmed. Then turn off new sign-ups in the
settings of **Authentication**: the project is yours alone. Devices signed into the same
account share Citation Tracker state. Different accounts remain isolated by
RLS.

## Configure Citation Tracker

In **Zotero Settings -> Citation Tracker -> Cross-Device Sync**, enter:

- the Supabase project URL;
- the public publishable/anon key;
- the confirmed user's email and password, then select **Sign In**.

After sign-in, Citation Tracker runs the authenticated v2 contract check. You
can repeat it with **Check Configuration**. Core readiness verifies the four
canonical tables, schema-2 constraint, RLS, guarded write RPCs, Realtime
publication, and device lifecycle RPCs. The check is read-only and uploads no
Citation Tracker state. Retired-device maintenance and the RLS-preserving cloud
payload summary are reported separately as optional capabilities.

The project URL and publishable key are available in the project's API settings.
Never enter the database password, a secret key, a `service_role` key, or an
access token in Citation Tracker. The password is used only for sign-in and is
not saved; the rotated refresh token is stored in Zotero's protected login
store.

Running the SQL uploads nothing. The first manual sync, automatic pass, or
Realtime-triggered transaction registers the device and writes its own guarded
snapshot row.

## Confirm that clients are using v2

After both devices have synchronized, run this read-only query in SQL Editor:

```sql
select
  device_id,
  schema_version,
  payload->>'format' as snapshot_format,
  payload->'document'->>'format' as document_format,
  payload->'document'->>'schemaVersion' as document_schema_version,
  generation,
  revision,
  app_version,
  updated_at
from public.citation_tracker_snapshots
order by updated_at desc;
```

Each active installation should have its own `device_id`. Every row must show
`schema_version = 2`, snapshot format
`citation-tracker-device-snapshot`, document format `citation-tracker-sync`,
and document schema version `2`.

After signing in, Citation Tracker's settings page shows active devices. You
can refresh the list, rename active devices, and retire another installation
that is no longer used. **Device List** hides retired devices. Supabase keeps
their registry rows as audit history and uses them to block future writes from
those identities. The last snapshot is retained as merge history until safe
cleanup.
Physical snapshot deletion and immutable citation-chunk compaction are not yet
automatic. Use **Clean Retired Device Data** under **Sync Data** for an
explicit, confirmed maintenance pass. It first synchronizes the current device,
removes only retired snapshots that are older than that active snapshot, and
deletes only chunks whose hashes are absent from every retained snapshot.
Unsafe or uncertain retired snapshots are reported and retained. Local metrics,
hosted totals, and the device list refresh after a successful pass.

If maintenance stops during synchronization, follow the displayed sync reason.
If another sync is running, wait for it to finish and retry. If the maintenance
function is unavailable and the message names the migration, check the project
with the upgrade steps below. Zotero's error log has details of request failures.

### Upgrade an existing v2 project

First run the read-only
`supabase/tests/v2_upgrade_readiness.sql` report in SQL Editor. Missing RPCs
are reported as `FAIL` rows with their migration number; unlike direct
`has_function_privilege` calls, a missing function does not abort this report.
SQL Editor's saved or unsaved query tabs are not a migration ledger and do not
prove that a migration was executed.

Apply every missing numbered migration in ascending order:

1. `202608310001_add_storage_maintenance.sql` adds the guarded maintenance RPC.
2. `202608310002_add_contract_check.sql` adds the authenticated read-only
   contract check.
3. `202608310003_add_storage_summary.sql` adds the original RLS-preserving
   storage summary required by the next upgrades.
4. `202608310004_make_storage_capabilities_optional.sql` separates core sync
   readiness from optional storage tools.
5. `202608310005_add_actionable_storage_summary.sql` replaces the original
   summary with the current device-relative signature and updates the contract
   check.
6. `202608310006_harden_contract_check_privileges.sql` idempotently restores
   authenticated-only execution on the contract check. It repairs projects
   where `005` created that function before `002` had established its grants.
7. `202608310007_serialize_storage_maintenance.sql` serializes optional storage
   maintenance with guarded chunk and snapshot writes for the same account,
   preventing cleanup from racing a snapshot commit.

Each installation migration changes functions or privileges but does not invoke
storage maintenance. Applying `001` therefore does not delete synchronized
data. Do not delete or rewrite migrations `001` through `007`; they are the
ordered upgrade history for existing v2 projects.

After upgrading, rerun `v2_upgrade_readiness.sql`. Continue only when
`overall_database_contract` and every database check are `PASS`. The one
`postgrest_schema_cache` row always says `MANUAL`: SQL cannot observe whether
PostgREST has reloaded its separate in-memory cache. If the database report
passes but Zotero still reports a missing RPC, run this once:

```sql
notify pgrst, 'reload schema';
```

Then use **Check Configuration** in Zotero. Projects created from the current
baseline already include the final contract but should still run the read-only
readiness report.

## Current boundary

Citation baselines and known citing works are product state, not cache data.
Citation Tracker does not automatically prune them by age or count. See
[`SYNC_STORAGE_GROWTH_POLICY.md`](../design/SYNC_STORAGE_GROWTH_POLICY.md) for measured
strict-v2 growth and the invariants required by any future compaction design.
The lifecycle coverage and remaining real-device gates are listed in
[`SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md`](../validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md).

The obsolete folder transports and schema-v1 hosted writer are not supported.
Citation Tracker never imports or writes `citation-tracker.sync.json`. Hosted
sync remains a preview until the remaining failure-recovery tests and the
deferred macOS/Windows device matrix pass.
