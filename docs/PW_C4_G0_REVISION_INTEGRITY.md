# PW-C4-G0 — authorization revision integrity preflight

Local review date: 2026-11-09. Scope: the current dirty working tree on
`feature/a0-compatibility-baseline`; no public target provider, ENFORCED mode,
real-tenant grant provisioning or deployment was added.

## Finding and fix

The A2 SQL trigger watched legacy `RolePermission` identity columns, but not
`scopeMode`. It also omitted `UserRole.scopeKind/factoryId` and the selected
stage/warehouse tables. Those values are read by `A3PwService.load` and the
SHADOW evaluator. A direct Prisma or SQL update could therefore change target
authority while `Tenant.authorizationRevision`, verification and client cache
identity stayed unchanged. The gap was real for operator backfill mapping writes
and for any future or break-glass scope edit. There is currently **no public
role/scope editor** and no supported general target-grant provisioning script.

Migration `20261109000000_authorization_revision_integrity` replaces the
affected A2 triggers with one trigger per source table. A semantic row change
increments the owning tenant BIGINT revision once, clears mapping and verified
digests, clears verified revision, and marks an active/completed checkpoint
`STALE` in the same PostgreSQL transaction. Statement triggers also invalidate
all surviving tenants after a standalone authorization-source `TRUNCATE`,
which PostgreSQL does not send through row triggers. A combined action plus scope edit
increments once; a no-op update increments zero times. A transaction changing
several rows increments once per changed row, with rollback of every increment
if the transaction fails. This is a deterministic changed-row count, not an
application helper plus a second trigger. A tenant move invalidates both
tenants. `Permission.key` is immutable: the supported catalogue is additive.

The A2 backfill now reads the revision **after** its scoped mapping writes and
stores that value in the same chunk checkpoint. It still checks the reviewed
legacy source digest under `Tenant FOR UPDATE`, preserves non-NULL mappings,
creates no grant, and requires separate verify. A scope-only edit leaves the
legacy source digest unchanged by definition; it invalidates the mapping and
verified digests and advances the revision. Source, mapping and revision must
all match for renewed SHADOW activation.

## Authorization mutation inventory

All rows below use the owning `tenantId`. Trigger effects are atomic with the
writer's transaction. `T` means the same semantic trigger invalidates the
revision/verification; `N/A` means no current supported write path. The
`G0-*` labels refer to the real PostgreSQL test; A2/A3/C3 tests cover the
existing application writers. The Web and Native cache identity changes after
the next server context fetch, as described below.

| Source and entry point | Access effect | Revision / digest, boundary and evidence |
| --- | --- | --- |
| `RolePermission` insert/delete and `roleId`/`permissionId` change; fresh-tenant `PlatformAdminService.ensureDefaultRoles`, A2 fixtures | Grant addition, removal or action change | T; original A2 trigger, now one semantic trigger; writer transaction and row → Tenant UPDATE. G0-05/17, A2 constraints |
| `RolePermission.scopeMode`; `A2BackfillService.backfill`; no public editor | Broader, narrower or unknown target scope | T; same trigger, mapping/verified digest cleared. Backfill holds Tenant UPDATE first and updates checkpoint after trigger. G0-01/02/06/07/17/18 |
| `RoleBindingStageScope` and `RoleBindingWarehouseScope`; no production CRUD yet | Selected resource set change | T; insert/delete/update trigger, composite tenant/factory FKs. G0-03/04, A3 selected-scope tests |
| `UserRole` binding insert/delete or `userId`/`roleId`; `OrganizationService`, `EmployeeService`, `PlatformAdminService` | Role assignment or revocation | T; A2 trigger, same writer transaction. G0-05, A2 backfill |
| `UserRole.scopeKind/factoryId`; A2 backfill and Owner reconciliation | Factory, legacy factories or tenant-admin scope | T; expanded trigger; reviewed backfill checkpoint. G0-11, A2 PostgreSQL |
| `Role.name/deletedAt/systemKey/delegable`; defaults and reviewed Owner reconciliation; no public archive/delegation editor | Identity, archive, protected Owner or future delegation | T for semantic edits; Owner reconciliation also clears checkpoint explicitly and audits. G0-05, A2 Owner tests |
| `UserFactoryAccess` insert/delete/change; organization, employee, platform admin | Factory membership change | T; existing A2 trigger, one tenant source transaction. G0-05/16, Native context acceptance |
| `User.status/deletedAt/employeeId`, `UserCredential` identity; employee/organization/auth flows | Active identity, assigned mechanic or credential link | T on effective fields; user and credential triggers. Object-level assignment changes still use resource locks. A2/A3 and C3c races |
| `Factory.deletedAt/tenantId`; factory lifecycle | Factory availability | T on lifecycle change; request context also checks active membership. G0 migration and context tests |
| Global `Permission.key`; catalogue script only inserts keys | Would alter every tenant action | UPDATE rejected by DB trigger; key rename has no supported path. G0-16 |
| Target grant provisioning, tenant role editor, role activation/status field, standalone `RoleBinding` model | N/A: absent in current schema/API | No CRUD invented. Future PW-C4/A3-ADM design must use the same tenant fence and revision contract. |

`Tenant.status` suspension is a tenant lifecycle gate checked on each request;
it is not a grant source. Machine assignment, stage inventory and warehouse
stock are business resources. Their object eligibility is rechecked under
target transaction row locks; they do not all receive a tenant grant revision.

## Lock, backfill, SHADOW and client contract

```text
target mutation: Tenant FOR SHARE → reload bindings → resource locks → business/audit
source edit:     source row edit → trigger Tenant UPDATE → invalidate verification
A2 backfill:    Tenant FOR UPDATE → source snapshot → mapping rows → trigger on same
                Tenant row → record post-write revision/checkpoint → audit
```

The advisory-lock race held a real `STOCK_CORRECTED` audit insert after the
target service took `Tenant FOR SHARE`. A `scopeMode` reduction waited on Tenant;
the first stock correction committed with its ledger/audit, then the reduction
committed. The old revision received 409 and the new revision with `UNKNOWN`
scope received 403. The reverse order and an empty SELECTED scope were also
denied. A concurrent backfill/checkpoint and mapping edit ended `STALE`, with
no false `COMPLETE`. A compare-and-set concurrent edit had one changed row and
one zero-row loser. Plain direct SQL edits are protected by the trigger but do
not provide operator identity, audit attribution or an expected-revision
precondition; they are an unsupported break-glass action requiring a reviewed
change record, explicit re-verification and readback. Database owners can
disable triggers, so DB owner credentials are outside the supported app-write
boundary.

`A2ShadowService` reloads bindings per observation. After a selected scope
change it recorded `TARGET_STRICTER` and wrote only bounded telemetry. A SHADOW
tenant whose verification is invalidated returns a sanitized 503 at context
construction until an operator returns it to LEGACY and re-verifies. Legacy
business responses remain unchanged. `UNKNOWN_MAPPING` and
`UNSUPPORTED_OPERATION` do not become factory-wide grants.

`/auth/me` returns the server BIGINT revision as a decimal string. Web includes
it in its context identity and clears pending/cache state when it changes;
Native includes it in its authorization signature and scoped query identity.
Both reject stale responses after accepting a new context. An open tab or
device learns a server change at `/auth/me`, refresh or resume; there is no
instant push revocation. Server target authorization checks the persisted
revision and bindings on every mutation regardless of a cached client hint.
Local Web/Native context suites and a live disposable Native API context test
exercise the cache boundary.

## Migration and old-binary boundary

| Binary / database | Outcome |
| --- | --- |
| Pre-G0 binary on pre-G0 schema | Original A2 behaviour; scope-only changes can leave verification current |
| Pre-G0 binary on G0 migrated schema | Ordinary LEGACY reads/writes use the new DB trigger; old A2 backfill code records a pre-mapping checkpoint revision and can fail verification after mapping writes. Do not run old operator backfill or roll back to it for SHADOW maintenance. |
| G0 binary on G0 migrated schema | Backfill checkpoints use the post-mapping revision; scope edits invalidate verified state atomically. This is the minimum safe A2 operator binary. |

The migration is additive to data and replaces triggers in one migration
transaction. Existing factory-owned Q09/Q13 specification rollback limits
also apply. A release requires backup/readback, migration once, the G0 binary
for A2 operator commands, and the existing maintenance-window procedure. No
production migration or old-binary deployment was performed.

## Local acceptance and remaining work

G0 PostgreSQL: 33 assertions passed on the migrated disposable database;
existing A3 foundation: 26. A2 constraints and 21 PostgreSQL backfill
assertions also passed after the migration. A real scope update took 1.91 ms
including a readback (two Prisma client queries). Twelve sequential scope
updates took p50 0.46 ms / p95 0.58 ms, median one client query; server-side
trigger SQL is additional and is not counted by Prisma query events. The
observed revocation wait was 16.68 ms. These are local measurements, not a
production throughput claim. Full gate results and Git preservation evidence
are reported in the task handoff.

PW-C4a/b/c still need scoped read/lookup decisions, Web/Native v2 workflow
cutover, and an explicit target grant/role editor with operator audit and
expected-revision concurrency. A3-FP, A3-ADM and ENFORCED remain separate
blocked work. No current service grants arbitrary SELECTED → FACTORY_ALL
widening to a tenant operator; G0-02 verifies the database invariant for an
old-style SQL edit and documents this absent supported workflow.
