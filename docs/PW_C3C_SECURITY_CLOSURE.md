# PW-C3c security closure evidence (2026-11-03)

This is the internal target composition in a migrated disposable PostgreSQL
database. `AppModule` still has no C3c target providers. Public LEGACY and
SHADOW requests still execute the v1 service and response. No tenant was set to
ENFORCED. Q09/Q13 schema, backfill, resolver and controller work predates this
closure; this pass added tests and a rollback compatibility probe.

## 21-route authorization and SHADOW review

Each row has a target Nest HTTP assertion. For the 15 rows marked `P`, the
observer received an existing and a missing or foreign object and was checked
against persisted business-state fingerprints. `P` means a bounded read-only
preflight, **not** proof of a mutable-state match: positive probes return
`UNSUPPORTED_OPERATION`, exact negative probes return `TARGET_STRICTER` when
legacy grants allow the call. Missing mapping remains `UNKNOWN_MAPPING`; no
mapping defaults to factory-wide access. M01-M04 and Q09/Q13 use their earlier
bounded observers and the same positive-mutable-state rule. Legacy flat grants
are shown explicitly.

| ID | Operation | Legacy → target action | Exact target object / SHADOW evidence |
| --- | --- | --- | --- |
| M01 | POST /machines | machines.write → machines.write | Active factory; factory grant only; earlier observer |
| M02 | PATCH /machines/:id | machines.write → machines.write | Locked machine and active assignment; earlier observer |
| M03 | POST /machines/assignments | machines.write → machines.write | Parent machine, shift, mechanic; earlier observer, expanded exact probes |
| M04 | POST /machines/piece-rates | machines.write → machines.rates.manage | Factory and product; earlier observer, expanded product probe |
| Q05 | POST /machines/tasks | maintenance.write → maintenance.task.assign | Machine and mechanic assignee; P |
| Q06 | PATCH /machines/tasks/:id | maintenance.write → maintenance.task.update | Existing task/assignee and machine; P |
| Q07 | POST /machines/inspection-rounds/:id/measurements | quality.write → quality.measurements.write | PENDING round and assigned machine; P |
| Q08 | POST /machines/inspection-slots | quality.write → quality.configuration.manage | Factory shift; P |
| Q09 | POST /machines/products/:productId/specifications | quality.write → quality.configuration.manage | Factory-owned product specification; earlier bounded observer |
| Q10 | POST /machines/quality-issues/:id/hold | production.write → production.run.hold | Issue, RUNNING run and machine; P |
| Q11 | POST /machines/quality-issues/:id/recheck | quality.write → quality.measurements.write | Issue status and machine; P |
| Q12 | POST /machines/quality-issues/:id/resolve | quality.write → quality.measurements.write | Unresolved issue and machine; P |
| Q13 | POST /machines/specifications/:id/activate | quality.write → quality.configuration.manage | Exact factory-owned draft; earlier bounded observer |
| S14 | POST /production/defects | production.write → production.defect.create | Selected stage, or full factory when stage absent; P |
| S15 | POST /production/shift-reconciliations/submit | production.write → production.shift.submit | Factory and shift; P |
| S16 | POST /production/shift-reconciliations/return | production.write → production.shift.submit | Factory and shift; P |
| S17 | POST /production/shift-reconciliations/accept | production.approve → production.shift.accept | Factory and shift; P |
| S18 | PATCH /production/warehouse-handoff-stage | production.approve → production.approve | Factory and chosen stage; P |
| W19 | POST /warehouse/material-receipts | warehouse.write → warehouse.material_receipt.create | Warehouse via zone, material; P |
| W20 | POST /warehouse/stock-corrections | warehouse.write → warehouse.correction.create | Warehouse via zone, material or product; P |
| W21 | PUT /warehouse/low-stock-thresholds | warehouse.write → warehouse.threshold.manage | Warehouse and material; P |

The 15 new probes make zero business writes. They cannot prove equality for
unseen validation inputs or a state changed between observation and write.
An additional observer assertion distinguishes `TARGET_BROADER`,
`TARGET_STRICTER` and `UNSUPPORTED_OPERATION` on the same configured route.
Target mutation authorization rechecks the object in its transaction. An
omitted material-receipt zone is `UNSUPPORTED_OPERATION` in SHADOW because
the write resolves the mutable default zone. The target service still checks
the resolved warehouse. The guard supplies bounded primary/secondary IDs and
item type to the observer; it never accepts those IDs as authority.

## Canonical transaction lock graph

The actual critical path starts with `Tenant FOR SHARE` for authorization
revision, followed by the resource row. The observed ordering is:

```text
Tenant SHARE
  ├─ Factory UPDATE → Shift/Reconciliation → audit (S15-S18, Q09/Q13)
  ├─ Factory SHARE → handoff stage → stage inventory → stock → ledger → audit
  │                    (finished receipt; handoff UPDATE waits)
  ├─ Machine UPDATE/SHARE → active assignment → Run → intake/WIP/activity → audit
  │                         (M02/M03, C3b run/intake)
  ├─ Task UPDATE → Machine/assignee → audit (Q05/Q06)
  ├─ Round UPDATE → Machine/assignment → measurements/audit (Q07/Q11/Q12)
  ├─ Issue UPDATE → Run UPDATE → Machine/assignment → audit (Q10)
  └─ warehouse zone/stock row → stock/ledger/audit (W19-W21, C3a)
```

Factory-owned specification activation and round creation also serialize on
the factory row. Target finished receipt now takes `Factory FOR SHARE` before
reading the handoff stage. This closes the confirmed receipt/handoff race
without a tenant-wide exclusive lock. A cycle was not observed in the tested
pairs; this graph does not claim a formal proof for every possible endpoint
interleaving.

Deterministic advisory-lock audit barriers in real PostgreSQL exercised:
assignment/run creation; mechanic reassignment/intake; issue HOLD/run
completion; task reassignment/stale actor update; shift accept/handoff change;
finished receipt/handoff change; material receipt/stock correction; and
specification activation/round creation. The second command waited on the
expected resource lock, then the final rows and statuses were checked. The
quality HOLD path now records `QUALITY_ISSUE_RUN_HELD` in the same transaction.
Completed inspection rounds now reject measurement resubmission before any
historical measurements can be deleted.

## Revocation, failure and local performance

Five C3c revocation races (assignment, task update, HOLD, shift acceptance,
stock correction) and Q13 specification activation removed the actual role
binding/grant while the business write was held at audit. The write committed
first; the next HTTP request was denied. At the time of this C3c run,
grant `scopeMode` changes alone did not advance tenant authorization revision,
so they were not used as revocation evidence. PW-C4-G0 closes that gap; see
`PW_C4_G0_REVISION_INTEGRITY.md`. Audit failure after task, correction, material receipt, shift accept
and HOLD writes rolled back the business rows. A failed recheck measurement
rolled back the new round and issue state. C3a/C3b suites separately cover
their inventory and wage-snapshot rollback paths.

On local Node 22 and disposable PostgreSQL, 12 sequential samples each:

| Operation | p50 / p95 ms | Median SQL queries |
| --- | ---: | ---: |
| Machine create | 5.85 / 6.94 | 17 |
| Task update | 8.21 / 9.95 | 23 |
| Stock correction | 12.40 / 15.14 | 41 |
| SHADOW task observer | 3.17 / 4.12 | 8 |

Observed revocation wait times were 2.23–3.85 ms; peak database
connections in the barrier test were 7, with two expected 409 responses, zero
deadlocks and 21 transaction rollbacks in the disposable DB. These are local
comparative measurements, not a production capacity or latency guarantee.

## Old/new binary compatibility and recovery

| Binary / database | Result | Operator action |
| --- | --- | --- |
| Prior HEAD binary on pre-Q09/Q13 schema | Original legacy behaviour | Historical baseline only |
| Prior HEAD binary on migrated factory-owned ACTIVE specs | **Unsafe**: old activation `updateMany` archives ACTIVE specs across factories for the same product; old round resolver can select another factory's highest version | Never roll back to this binary after factory-owned activation |
| First binary with factory-scoped legacy activation and resolver (this working tree, no published SHA) on migrated schema | Additive schema and historical links preserved | Minimum safe API binary after its gates pass and it is released |

The old activation predicate was reproduced in a rollback-only transaction
against two active factory-owned specs: both factories would have been
archived. No old binary was deployed or run against production. Release must
use a maintenance window: backup and verify, migrate once, start only a safe
binary, keep public mode LEGACY/SHADOW, and check factory active specs and
round history before traffic. If recovery is needed, restore the safe binary,
inspect specs, rounds and audits, and repair affected data from the verified
backup or a reviewed migration. Do not drop new columns, rewrite historical
round references, or route writes to an old API binary. This does not
constitute production migration or rollback acceptance.

## Verdict boundary

All commands below used pinned Node 22. The PostgreSQL suites each created,
migrated and dropped their own database. The browser run used a built Web app
and a separate seeded disposable database, then dropped it.

| Gate | Result |
| --- | --- |
| A0, A1, A2 offline, A3-PW static, shared contracts | PASS, exit 0 each |
| A2 constraints and backfill, A3 PostgreSQL | PASS, exit 0 each |
| PW-C1 / C2 / C3a / C3b / C3c / Q09-Q13 | PASS, 65 / 39 / 36 / 50 / 123 / 34 assertions |
| API build/typecheck, Prisma validate | PASS, exit 0 each |
| Web build/typecheck/lint, pilot scope, guide role, stage quantity | PASS, exit 0 each |
| Native typecheck/lint/unit/Android export/context API | PASS, exit 0 each |
| Production hardening | PASS, exit 0 |
| Production-run closure twice, quality UI, Mobile Wave 1 API, supplier/payroll, browser RBAC | PASS, exit 0 each |

Independent source and real-database review found no cross-tenant or
cross-factory grant widening in the tested paths. Action/scope compilation
does not union grants across roles. The assignment and stale-actor races,
run/HOLD status, shift/handoff, and stock/ledger/audit paths were covered by
the barriers and rollback injection above. Q09/Q13 kept factory histories
separate and retained old measured limits. SHADOW produces fixed
classifications without response payloads or a positive mutable-state MATCH.
The public AppModule still lacks target providers, so a request header cannot
activate v2. The old-binary rollback hazard remains a release constraint.

**PW-C3c security closure: COMPLETE for local internal target implementation.**
Overall A3-PW coding DoD, PW-C4 readiness and ENFORCED/production readiness
remain BLOCKED. Web and Native v2 mutation adapters, other A3-PW domains,
client cutover and activation contracts are not supplied by these tests.
Hosted CI, deployed runtime and physical-device acceptance were not run.

PW-C4 still needs the remaining scoped read/lookup and partial-scope decisions,
all 21 v2 mutation response adapters in Web and Native, and a parity gate for
the actual operator workflows. A later activation phase must separately define
target-grant provisioning, safe binary/DB compatibility, rollout and rollback
steps, provider registration, and an explicit ENFORCED authorization decision.
