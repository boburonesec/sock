# PW-C1 — target read-path integration (2026-10-30)

This is an internal target path for the 26 GET routes in `A3_PW_ENDPOINT_MATRIX.md`. The existing controllers select it only when `PW_C1_TARGET_READ` is injected by a trusted Nest module. `AppModule` does not provide that token. No HTTP header, query, auth mode, role or client can activate the target path. LEGACY and SHADOW continue through their original services. ENFORCED is still blocked by the A2 database CHECK.

## A. Preflight

- Branch: `feature/a0-compatibility-baseline`; HEAD before PW-C1: `270e111cf2c26691ed5b28d284d16c0398e00d06`. The working tree contained the earlier A0–A3 and Mobile changes; a before snapshot with file hashes and copies is in the task scratch directory.
- A0 58, A1 11, A2 4, A3 unit/Web context, API typecheck: all passed before editing on Node 22. Rechecked after implementation below.
- The original matrix had 54 routes and exactly 26 GETs. Its seven SHADOW row-set observations are not target response routing.

## B. All 26 GET routes, before and after

Notation: `ALL` is FACTORY_ALL; `STAGE`, `WAREHOUSE`, and `ASSIGNED` mean the corresponding selected/assignment grant on the **same action and binding**. Every target list uses `tenantId` plus active `factoryId` in `pwWhere` or an explicit factory query. `page` means bounded `offset`/`limit` (1–100), deterministic `id` order, shared `AND` predicate for row/detail (`id`)/search/count, and one RepeatableRead transaction. Search is accepted only where shown; elsewhere it returns 400. The target DTOs are internal and are **not** a Web/Mobile cutover contract.

| Route | Legacy source and behavior | Target grant, query, DTO / nested and disclosure | Partial status / HTTP evidence |
| --- | --- | --- | --- |
| GET `/production/runs` | `ProductionService.getRuns`: factory `findMany`, broad machine/product/employee/shift includes, max 100 | `production.view` MACHINE; `productionRun` page via `pwWhere.run`; machine code/name search; machine, variant, shift labels; employee IDs only | ALL/ASSIGNED supported; C1-ROUTE, C1-20/21 prove search/detail cannot replace assignment |
| GET `/production/stage-inventory` | `getStageInventory`: all factory stock with stage and variant | `production.view` STAGE; `stageInventory` page, product-name search; stage and variant labels, quantity | ALL/STAGE; C1-01/02/03/04 |
| GET `/production/recent-movements` | `getRecentMovements`: latest factory 100, batch worker and recorder objects | `production.view` STAGE; `stageMovement` page by **source** stage; source/destination metadata and variant labels; no batch worker/recorder objects | ALL/STAGE; C1-ROUTE; destination does not grant stock |
| GET `/production/worker-activities` | `getWorkerActivities`: factory latest 100, all three wage snapshots and employee object | `production.view` STAGE; `workerActivity` page; quantity, stage/variant, employee ID; separate `production.compensation.view` STAGE yields tagged wage value, otherwise `hidden` | ALL/STAGE; C1-05, C1-15, A3 PW-09/11 |
| GET `/production/defects` | `getDefects`: latest factory 100, employee relation | `production.view` STAGE; `defect` page, stage/variant labels, quantity/reason; no employee object; NULL stage excluded for selected scope | ALL/STAGE; C1-ROUTE |
| GET `/production/operations-summary` | `getOperationsSummary`: whole-factory dashboard including worker wage input | `production.view` STAGE; `stageInventory.groupBy` and `workerActivity.aggregate`, both scoped before SUM/COUNT; stage quantities and activity totals; compensation tagged `hidden` | ALL/STAGE; C1-06; target DTO differs from legacy dashboard |
| GET `/production/lookups/employees` | `getLookupEmployees`: active factory employees, no page | `production.view` FACTORY; active employee ID/name/work profile only | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/lookups/product-variants` | `getLookupProductVariants`: tenant catalogue, no page | `production.view` FACTORY; tenant product-variant labels only | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/lookups/work-shifts` | `getLookupWorkShifts`: factory shifts, no page | `production.view` FACTORY; shift ID/code/name only | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/shift-context` | `getShiftContext`: current user's shift | `production.view` FACTORY first, then existing self-shift query; no other employee object | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/shift-reconciliations` | `getShiftReconciliations`: factory latest 100 with full record | `production.view` FACTORY; `shiftReconciliation` page via `pwWhere.shift`; status/date/shift label, no user details | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/shift-reconciliations/readiness` | `getShiftReadiness`: factory-wide readiness checks | `production.view` FACTORY first, then existing factory-wide business calculation with submitted shift/date | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/production/warehouse-handoff-stage` | `getWarehouseHandoffStage`: factory configuration | `production.view` FACTORY first, then existing factory-scoped stage lookup | ALL supported, STAGE explicit 403; C1-UNSUPPORTED and C1-FACTORY |
| GET `/warehouse/stock` | `WarehouseService.getStock`: all factory product stock | `warehouse.view` WAREHOUSE; `stock` page, warehouse/zone/variant labels and quantity | ALL/WAREHOUSE; C1-07/13/17 |
| GET `/warehouse/material-stock` | `getMaterialStock`: all factory material stock | `warehouse.view` WAREHOUSE; `materialStock` page, warehouse/zone/material labels and decimal quantity | ALL/WAREHOUSE; C1-08 |
| GET `/warehouse/movements` | `getMovements`: recent factory movements with recorder and before/after | `warehouse.view` WAREHOUSE; `stockMovement` page, item labels and movement quantity; no recorder or before/after snapshot | ALL/WAREHOUSE; C1-18 and 40k benchmark |
| GET `/warehouse/zones` | `getZones`: all factory zones and stock record counts | `warehouse.view` WAREHOUSE; `warehouseZone` page, name search, warehouse label and zone-local stock counts | ALL/WAREHOUSE; C1-ROUTE |
| GET `/warehouse/stock-summary` | `getStockSummary`: all factory warehouse totals | `warehouse.view` WAREHOUSE; product/material SUM and zone/threshold COUNT, each with its own scoped `where` before aggregation | ALL/WAREHOUSE; C1-09 |
| GET `/warehouse/low-stock-thresholds` | `getLowStockThresholds`: all factory thresholds | `warehouse.view` WAREHOUSE; `lowStockThreshold` page, warehouse/material label and decimal quantity | ALL/WAREHOUSE; C1-ROUTE |
| GET `/machines` | `MachineService.list`: all factory machines with broad active assignments | `machines.view` MACHINE; `machine` page, code/name search; nested assignments use the same assignment scope and project mechanic/shift labels only | ALL/ASSIGNED; C1-10; other mechanic's nested assignment hidden |
| GET `/machines/assignments/active` | `listAssignments`: active factory assignments with broad machine/mechanic/shift includes | `machines.view` MACHINE; `machineMechanicAssignment` page; active predicate and selected labels | ALL/ASSIGNED; C1-ROUTE |
| GET `/machines/piece-rates` | `listRates`: factory rates including amount | `machines.view` FACTORY; `machinePieceRate` page; product label; amount only under `production.compensation.view` FACTORY, otherwise tagged `hidden` | ALL supported, ASSIGNED explicit 403; C1-UNSUPPORTED, C1-FACTORY; real `123.45` rate hidden/visible grant check |
| GET `/machines/tasks` | `listTasks`: role-name mechanic filter, broad machine/assignee includes | `maintenance.view` MACHINE; `maintenanceTask` page via active machine assignment **and** active assignee user; machine/assignee labels | ALL/ASSIGNED; C1-11; task on another machine hidden |
| GET `/machines/inspection-rounds/mine` | `myRounds`: creates today's schedule, then role-name filter and broad includes | `quality.view` MACHINE; `inspectionRound` page via active machine assignment and mechanic user; selected specification metrics/measurements; read path does not create schedules | ALL/ASSIGNED; C1-ROUTE; schedule creation parity remains a cutover dependency |
| GET `/machines/quality-issues` | `listIssues`: role-name mechanic filter, broad includes | `quality.view` MACHINE; `qualityIssue` page via active machine assignment and mechanic user; machine label, issue details | ALL/ASSIGNED; C1-ROUTE |
| GET `/machines/lookups` | `lookups`: factory employees, shifts and tenant products | `machines.view` FACTORY; selected employee, shift and product labels | ALL supported, ASSIGNED explicit 403; C1-UNSUPPORTED and C1-FACTORY |

Factory-only lookups remain unpaged in the target adapter because the current UI expects a complete option set. This and the target DTO differences need a client contract and large-catalogue decision before ENFORCED activation. All `UNSUPPORTED` assertions above mean **403 for the partial grant**; the same route passed with a separate factory-all test user. A 403 is not counted as a supported partial read.

## C–F. Composition, security and compatibility

- `ProductionController`, `WarehouseController`, and `MachineController` each accept an optional internal `PW_C1_TARGET_READ` port. All 26 GET methods call it when present; otherwise they call the exact prior service method. Writes were not switched.
- `PwC1ReadService` loads the A3 binding snapshot, compiles action/resource scope, and queries through `pwWhere`. The common page helper conjoins scope, ID and search with `AND`; it never lets a search relation overwrite an assignment predicate. The 2026-10-30 independent review found and fixed this risk, with C1-20/21 regression tests.
- Nested Prisma relations use `select` allowlists. In `ASSIGNED`, machine assignment nesting has its own scoped `where`; a task assignee alone cannot grant machine visibility. Wage and piece-rate amounts are tagged `{visibility:'hidden'}` without a `0` placeholder. Summary SUM/COUNT filters run in SQL before output.
- The HTTP harness imports the real `AppModule`, real JWT guard, actual controllers/services and a test-only global provider module. It also boots `AppModule` without that provider, proving the legacy branch. On a fresh migrated PostgreSQL database the A3 foundation suite passed 26 assertions and the PW-C1 HTTP suite passed **65** assertions. The HTTP suite tested all 26 routes under partial and/or factory-all roles, factory A API write versus factory B target read, concurrent inserts versus page/count, scoped stage/machine/zone/run search, context revision, legacy wage response, rate amount redaction/disclosure, and operator-verified SHADOW mismatch. No test-mode header was added. `pw-c1-run.mjs` creates and drops its own disposable database; the final script passed twice consecutively without cleanup.
- The A2 operator path performed inventory → backfill → verify → guarded SHADOW activation on the disposable tenant. `ProductionController.getStageInventory` recorded `TARGET_STRICTER` while the live legacy response still contained both stages. Independent review also found that the separate worker compensation telemetry could report `MATCH_ALLOWED` on a matching target subset while the full legacy row set was broader; it now records `TARGET_STRICTER`, proven by C1-22. ENFORCED was never enabled.

## G. Performance (synthetic local PostgreSQL only)

40,000 generated `StockMovement` rows plus fixture rows; PostgreSQL 17.6, local Docker, 30 samples unless noted. Final target movement page+count P50 **10.0 ms**, P95 **11.8 ms**; warehouse summary P95 **4.9 ms**; separate shadow observation P95 **3.9 ms** (20 samples). Query count stayed **17 per target call** at limits 1, 50 and 100, so the tested nested projection did not grow queries per row. Twelve role bindings compiled in about **0.17 μs** per call in 100k local iterations. EXPLAIN showed PK index scan for first 50 rows (**0.027 ms** execution) and sequential scan for the count of nearly all 40k rows (**4.7 ms** execution). The sequential scan is a reasonable plan for this near-total selectivity; no index was added. These figures are neither production SLA nor cold-cache/load results. Raw evidence is in the task scratch `final-repeat-2.log`.

## H–J. Independent review, DoD and next dependencies

- Source review compared the 26 reviewed A0 GET inventory rows with actual controllers: only GET `serviceCalls` and handler hashes changed. The 28 non-GET routes kept their handler bodies and existing service calls. A0 source-surface hashes changed only for the three controllers, the new adapter and the reviewed SHADOW telemetry fix; fixture changes were reviewed and then updated locally.
- Nested disclosure review: selected stage worker rows omit employee object and raw wage values; source movement omits batch workers/recorder; assigned machine nesting filters the other mechanic; target rate amount has a separate grant. Search and ID predicates are conjoined with authorization. C1-20/21 use an actual unassigned run to protect against the previously found overwrite bug.
- PW-C1 **read-path foundation: PASS** for the 26 reviewed GETs with explicit supported/unsupported statuses and real Nest/PostgreSQL execution. **ENFORCED activation: BLOCKED** by target DTO/client parity, partial lookups, inspection schedule behavior, broader cross-domain read coverage, PW-C2 compensation, PW-C3 mutation cutovers, and the A2 database CHECK. This does **not** mark the whole A3-PW complete.
- PW-C2 should settle money-field projections and the client contract. PW-C3 must enforce target predicates within mutation transactions and address concurrency/revision policy. A4 and production routing remain outside this work.

## K. Preservation and validation

PW-C1 edits: the three GET controllers, `pw-c1-read.service.ts`, `a2-shadow.service.ts` telemetry fix, three disposable test/benchmark/runner scripts, this document, the GET handler/source hashes in A0 fixtures, and the A3 matrix note. Earlier A0–A3/Mobile files and credentials were kept. No commit, push, merge, deployment or production database access occurred.

The scratch `PW-C1-only.patch` and `PW-C1-only-manifest.json` are relative to the **pre-existing dirty working tree**, not to HEAD. The final hash comparison found seven intentionally changed baseline files, five new PW-C1 files, and 853 unchanged baseline files; HEAD, branch and staged index stayed unchanged.

| Gate | Result |
| --- | --- |
| A0 / A1 / A2 / A3-PW static | PASS / PASS / PASS / PASS |
| A0 shared/Web/Mobile type gate | PASS on sequential rerun; first parallel attempt collided with Web build deleting `.next/types` files |
| Shared contracts | PASS (14 checks) |
| API build / typecheck | PASS / PASS |
| Web build / lint | PASS / PASS |
| Mobile unit / lint / typecheck | PASS / PASS / PASS |
| A3 fresh PostgreSQL | PASS (26 assertions) |
| PW-C1 fresh Nest HTTP + PostgreSQL | PASS (65 assertions; two consecutive disposable runs) |
| Production hardening | PASS (70/70 on final rerun) |
| Web/Mobile target UI parity, device acceptance, deployment | NOT RUN; target path is internal only |
