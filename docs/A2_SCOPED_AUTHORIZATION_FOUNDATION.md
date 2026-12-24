# A2 scoped authorization foundation

Status: implemented as an expand migration and shadow-only backend foundation. No
tenant role editor, authoritative scoped enforcement, Web/Native access-revision
gate, production rollout or finance calculation change is part of A2.

## Authority and compatibility contract

`UserRole` remains the physical binding table. Its existing ID, relations and
`(tenantId,userId,roleId)` uniqueness are retained. A2 adds nullable
`scopeKind`/`factoryId`, so an old binary can still write the old row shape.
An unmapped NULL is `UNKNOWN`, **never** all factories. `FACTORY` requires a
factory ID and composite tenant-qualified FK. `LEGACY_FACTORIES` means the
same legacy role row is evaluated only against that user's actual
`UserFactoryAccess` rows. This transitional kind preserves multi-factory
legacy membership without relaxing the old unique key. A4 must explicitly
decide whether to migrate to one row per factory and replace the unique key.

`RolePermission` keeps actual persisted grants. A2 maps a known current key to
`FACTORY_ALL` for shadow comparison and unknown keys to `UNKNOWN`; it creates
no grant. This is a compatibility adapter, not the final domain-specific
scope semantics. A3 must compile resource sets, object restrictions and field
visibility before any scoped enforcement. A role display name is never a
protected identity. Fresh Owner provisioning sets `Role.systemKey=OWNER`;
historical Owner names require operator reconciliation with an exact role ID,
reviewed source digest, active credentialed assignee and matching platform
creation/assignment audit events. Archived Owner, renamed roles and name
collisions are not auto-promoted.

The actual legacy request decision still comes from `PermissionGuard` and
existing service rules. `A2ShadowService` sees a copy after that decision; its
return value and errors cannot authorize or deny the request. A2 observes
permission-guard routes and one explicit service veto. Service-level Owner and mixed Mechanic exceptions
remain legacy behavior. The early Mechanic task-creation role-name veto has
an A2 shadow observation that can record `TARGET_BROADER` for a mixed role;
it covers only that veto, not task object checks. `SettingsController.getPermissions`
is the sole A2 operation marked complete for action and returned-resource
coverage, because it returns a static catalogue. Every other guard operation is recorded as
`UNSUPPORTED_OPERATION`. Routes with no guard have no A2 observation.

## Schema and database invariants

Migration `20261029000000_a2_scoped_authorization_foundation` adds tenant
mode/revision/checkpoint/digests, role system identity/revision/delegable flag,
grant scope mode, binding scope and stage/warehouse selection tables. Composite
FKs bind each selected resource to the binding's tenant and factory. The SQL
CHECK rejects a `FACTORY` binding without its factory; a partial unique index
limits a user to one tenant-admin binding. The tenant CHECK rejects `ENFORCED`
at the database layer. `SHADOW` requires a current verified digest and the
operator-only transaction marker. There is no public mode route or client flag.

Legacy authority-source insert/delete/update triggers increment
`Tenant.authorizationRevision`, clear verification and mark an in-progress or
verified backfill stale. A tenant move invalidates both source and destination
tenants. Migration `20261109000000_authorization_revision_integrity` extends
the same trigger path to scoped grant/binding columns and selected stage or
warehouse rows. A2 backfill records the post-mapping revision in each
transactional checkpoint. See `PW_C4_G0_REVISION_INTEGRITY.md` for the source
inventory, concurrency evidence and old-binary boundary.
Revision is stored as BIGINT and must be serialized as a decimal string in any
future client contract; A2 does not add it to Web/Native session responses.

## Backfill and activation

1. Deploy the A2 binary with an explicit `prisma migrate deploy` release step.
   Schema expansion leaves every existing role, grant, binding and membership
   intact and every old scoped column NULL.
2. Run `pnpm --filter @paypoq/api build`, then
   `pnpm --filter @paypoq/api a2:authorization inventory --tenant-id=<id>`.
   Record the source digest and counts. Inspect actual tenant rows; template
   roles are not evidence of existing grants.
3. Run `... a2:authorization backfill --tenant-id=<id>
   --operator-id=<active-platform-admin-id> --source-digest=<reviewed-digest>
   --batch-size=50 --apply`. The service locks the Tenant row first, then reads
   the source and commits each cursor chunk with an audit row. The reviewed
   digest is checked **inside** the lock. A crash resumes from the cursor;
   a concurrent invocation serializes on the same tenant lock. Source mutation
   invalidates the snapshot. Existing non-NULL reconciled mappings are kept.
4. Run `... verify --tenant-id=<id> --operator-id=<id> --apply`. This separately
   records source and mapping digests, unknown count, and `VERIFIED` or
   `REQUIRES_RECONCILIATION`. `COMPLETE` alone is never security verification.
   Historical Owner reconciliation is `... reconcile-owner --tenant-id=<id>
   --operator-id=<id> --owner-role-id=<exact-id>
   --source-digest=<reviewed-digest> --apply`; review the audit evidence first,
   then backfill and verify again. This command cannot mint an Owner from the
   display name alone.
5. Only a verified tenant may enter SHADOW with `... shadow --tenant-id=<id>
   --operator-id=<id> --verified-digest=<reviewed-digest> --apply`. No A2 command
   can enter ENFORCED. Keep production tenants in LEGACY until separately
   approved rollout evidence exists.

If a source write makes a SHADOW tenant stale, use the audited operator command
`... a2:authorization legacy --tenant-id=<id> --operator-id=<id> --apply` to
return to LEGACY. Then inventory the new source, review it, and run
`... a2:authorization restart --tenant-id=<id> --operator-id=<id>
--source-digest=<new-reviewed-digest> --apply`. Restart clears only the stale
checkpoint and verification; it keeps explicit mapping rows. Backfill and
verify again. A mapping made invalid by changed membership remains a
reconciliation item, never an automatic wider scope.

Lock ordering for the operator migration is Tenant first, then source reads,
then target writes. Existing authority writers may lock a source row before
their trigger reaches Tenant; the backfill does not lock source rows, so those
writers complete before a snapshot or invalidate it after the checkpoint. No
request-wide lock was added. A later write can invalidate a verified SHADOW
tenant; the next authentication/context build returns sanitized 503 rather
than silently choosing another authority. Existing LEGACY tenant behavior is
unchanged. Full transactionally immediate revocation and session revision
propagation remain A4 work.

## Shadow comparison and coverage

The evaluator checks `(binding, grant, resource)` together. A grant from one
role cannot borrow a factory or selected resource from another. It returns
`ALLOW`, `DENY`, `UNKNOWN_MAPPING` or `UNSUPPORTED_OPERATION`; comparison emits
`MATCH_ALLOWED`, `MATCH_DENIED`, `TARGET_BROADER`, `TARGET_STRICTER`,
`UNKNOWN_MAPPING`, `UNSUPPORTED_OPERATION` or `SHADOW_ERROR`. Broader target
decisions are security-critical investigation items. Unknown and unsupported
are never counted as matches.

| Slice | A2 coverage | A3 requirement before enforcement |
| --- | --- | --- |
| A3-PW production/warehouse | Guard action only; all domain routes unsupported | Compile actual stage/warehouse row sets, movements, factory and object rules, check role union and selection FKs |
| A3-FP finance/people | Unsupported; no financial response changes | Preserve SoD and frozen calculations; compile employee/self scope and sensitive salary/price field groups |
| A3-ADM organization/settings | Static permission catalogue complete; other routes unsupported | Compile Owner identity, delegation ceiling, role CRUD, factory admin boundaries and session revision |
| Machine/Mechanic exception | Task-creation early role-name veto is compared; object and list coverage incomplete | Compare assignment/task/inspection/issue object sets and remaining mixed-role vetoes at service boundaries |
| Web/Native | Existing contracts/navigation unchanged | Add shared AccessV2 contract and equivalent clients only with domain slices |

Telemetry is one row per tenant, static operation ID and classification. It
stores aggregate observations, elapsed milliseconds, logical Prisma call
count and fixed error class; no user ID, payload, salary or price. Unknown
operation names collapse to `UNCLASSIFIED`. In LEGACY mode no shadow query is
started. A2 uses one batched binding read plus one aggregate upsert for a
covered operation; Prisma may execute more SQL statements internally, so the
stored count is **logical ORM calls**, not SQL wire query count. The test
database measures these counters, not production p95 latency or throughput.
On two local disposable PostgreSQL 17 runs, 20 sequential covered observations
took 53.40 and 54.70 ms wall time, recorded 41 and 36 ms cumulative evaluator
time, and 40 logical ORM calls each. These are fixture measurements, not a
capacity target.
Uncovered guard operations write one aggregate classification but do not load
bindings. A later production benchmark is required before wider SHADOW use.
Read and telemetry-write waits are capped at 300 ms, with at most 32 pending
calls of each kind per API process. Timeout becomes `SHADOW_ERROR` with the
fixed `EVALUATOR_TIMEOUT` class if telemetry is available. JavaScript timeout
does not cancel an already running SQL statement; its slot remains occupied
until that call settles, preventing unbounded shadow DB concurrency. Shadow
failure never changes the legacy guard or service decision.

## Verification and recovery

`pnpm test:a0`, `test:a1`, `test:a2`, shared contracts, API typecheck/build,
Prisma validate and startup schema gate are static/offline gates. With a
disposable, fully migrated local PostgreSQL database, run
`A2_TEST_DATABASE_URL=<url> pnpm --filter @paypoq/api a2:postgres-constraints`
and with the same value in `DATABASE_URL` run `... a2:postgres-backfill`.
The first is one rollback-only SQL transaction; the second creates and removes
run-owned tenants and is safe to repeat. The upgrade test must separately
apply the final migration to a database with the previous 18 migrations and
actual legacy role/grant/binding rows; empty-schema success is insufficient.
The first live auth regression after expansion exposed a `BigInt` audit JSON
serialization failure during tenant creation. `PlatformAdminService.toJson`
now renders revision values as decimal strings; rerunning the native/context
and Web auth suites on fresh disposable databases passed. This is why an
empty migration alone cannot prove request compatibility.

Before a real rollout, take and verify a backup per `RELEASE_RUNBOOK_V1.md`,
inventory tenant authority, apply the migration once, verify schema/readiness,
then decide tenant-by-tenant backfill. An A2 binary can serve an expanded
database while tenants remain LEGACY. The immediately preceding A1 binary may
read a schema-ahead database in LEGACY mode, but it does **not** understand
SHADOW verification, so revert every SHADOW tenant to LEGACY with a reviewed,
audited operator procedure before an app-only rollback. Pre-A1 binaries are
not safe rollback targets because they may self-heal revoked grants. Do not
drop A2 columns as a routine rollback; preserve snapshots and perform a
forward repair migration if schema history or constraints fail. Never use
`prisma migrate resolve` to conceal a partially applied migration; inspect
the ledger and schema against the backup first. No production migration or
tenant mode activation was performed by this implementation.
