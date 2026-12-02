# PW-C3c scoped mutations: implementation and release boundary

This phase was reviewed against the 21 routes in `A3_PW_ENDPOINT_MATRIX.md` on
2026-11-02 and its remaining security gates were exercised on 2026-11-03.
Target execution is reachable only through trusted Nest composition
in the disposable test module. `AppModule` has no C3c target providers; public
LEGACY and SHADOW requests still run the existing services and v1 responses.
No tenant is set to ENFORCED.

## Route coverage

The controller, existing service algorithm, target action, object check and
write transaction were reviewed for each row. `T` means target integration was
tested through a Nest HTTP app and migrated disposable PostgreSQL database.
`B` means deliberately blocked. All 21 routes retain their original flat guard
and DTO validation on the public path.

| ID | Route | Action and target object | Result |
| --- | --- | --- | --- |
| C3C-M01 | POST /machines | machines.write, factory | T; FACTORY_ALL only |
| C3C-M02 | PATCH /machines/:id | machines.write, locked machine and assignment | T |
| C3C-M03 | POST /machines/assignments | machines.write, locked parent machine and assignment | T |
| C3C-M04 | POST /machines/piece-rates | machines.rates.manage, factory and product | T; v2 ack hides rate amount |
| C3C-Q05 | POST /machines/tasks | maintenance.task.assign, machine, target assignee | T |
| C3C-Q06 | PATCH /machines/tasks/:id | maintenance.task.update, locked task, machine, assignee | T |
| C3C-Q07 | POST /machines/inspection-rounds/:id/measurements | quality.measurements.write, locked round, machine, mechanic | T |
| C3C-Q08 | POST /machines/inspection-slots | quality.configuration.manage, factory shift | T |
| C3C-Q09 | POST /machines/products/:productId/specifications | quality.configuration.manage, active factory specification | T; see `PW_C3C_FACTORY_QUALITY_SPEC.md` |
| C3C-Q10 | POST /machines/quality-issues/:id/hold | production.run.hold, issue, run, machine | T; RUNNING to HOLD compare-and-swap |
| C3C-Q11 | POST /machines/quality-issues/:id/recheck | quality.measurements.write, issue, machine, mechanic | T |
| C3C-Q12 | POST /machines/quality-issues/:id/resolve | quality.measurements.write, issue, machine, mechanic | T |
| C3C-Q13 | POST /machines/specifications/:id/activate | quality.configuration.manage, exact owning factory specification | T; see `PW_C3C_FACTORY_QUALITY_SPEC.md` |
| C3C-S14 | POST /production/defects | production.defect.create, exact stage | T; observation only |
| C3C-S15 | POST /production/shift-reconciliations/submit | production.shift.submit, full factory and shift | T |
| C3C-S16 | POST /production/shift-reconciliations/return | production.shift.submit, full factory and shift | T |
| C3C-S17 | POST /production/shift-reconciliations/accept | production.shift.accept, full factory and shift | T |
| C3C-S18 | PATCH /production/warehouse-handoff-stage | production.approve, factory and stage | T |
| C3C-W19 | POST /warehouse/material-receipts | warehouse.material_receipt.create, warehouse via zone | T |
| C3C-W20 | POST /warehouse/stock-corrections | warehouse.correction.create, warehouse via zone | T |
| C3C-W21 | PUT /warehouse/low-stock-thresholds | warehouse.threshold.manage, warehouse | T |

Q09/Q13 now have factory-owned target records. The old NULL-factory records and
v1 public path remain legacy. The target resolver requires an active record for
the exact factory and never falls back to a legacy-global record. See
`PW_C3C_FACTORY_QUALITY_SPEC.md` for the migration, backfill and test evidence.

## Transaction and response contract

The target path uses `Controller → internal C3c port → A3PwService.authorizedTransaction
→ existing domain service → shared Prisma transaction`. It checks tenant
`authorizationRevision` under a row lock, reloads bindings, validates the exact
resource, writes business state and existing audit in one transaction. Machine
assignment creation locks the parent machine before checking overlapping rows.
Shift target paths lock the factory, shift and existing reconciliation row in
that order, compute full-factory readiness inside the transaction, then update
status and audit. Handoff configuration locks the factory before validating the
stage and updating its reference. Target acknowledgments expose only IDs,
statuses and safe counts; rate amount, readiness details and issue measurement
values are not echoed.

These mutations have no general idempotency key. Serializable transactions and
compare-and-swap status checks preserve atomicity, but do not by themselves
make a repeated receipt, correction or task creation idempotent. The target
ports translate HTTP errors to fixed messages and surface serialization/deadlock
conflicts without automatic retries.

## Security closure and release boundary

The 21-route shadow/security matrix, cross-domain lock graph, deterministic
PostgreSQL concurrency and revocation results, failure injection, performance
samples and old-binary matrix are in `PW_C3C_SECURITY_CLOSURE.md`. The 15
previously missing observers now check bounded objects. Positive mutable
snapshots remain `UNSUPPORTED_OPERATION`; they are never a false `MATCH_ALLOWED`.
The C3c Nest/PostgreSQL suite passed 123 assertions, Q09/Q13 passed 34, and
the A3 foundation passed 26 in each disposable runner. C3a/C3b/C1/C2 runners
also passed 36/50/65/39 assertions respectively. A2 constraints and backfill
passed in a separate disposable database. A0, A1, A2 offline, A3-PW static,
shared contracts, API/Web/Native builds and types, Mobile unit/bundle and
production hardening exited 0. The finished receipt/handoff race exposed and
closed a factory lock gap; measurement replay and HOLD audit defects were
fixed in scope. No public route was switched to target mode.

**PW-C3c security closure verdict:** COMPLETE for local internal target
implementation and acceptance. This is not an activation or production
readiness verdict. Web and Native v2 mutation response cutover, unsupported
partial reads/lookups, A3-FP, A3-ADM and PW-C4 activation contracts remain
outside this closure. Overall A3-PW coding DoD, PW-C4 readiness and ENFORCED
remain BLOCKED. C3c providers must remain absent from production `AppModule`.
