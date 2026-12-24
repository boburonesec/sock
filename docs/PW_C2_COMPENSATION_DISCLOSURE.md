# PW-C2 — compensation disclosure and target response

Status: internal target path only. LEGACY/SHADOW authorization and JSON remain v1. `AppModule` does not register `PW_C1_TARGET_READ`; ENFORCED is blocked. Reviewed working tree: 2026-10-31, `feature/a0-compatibility-baseline`, HEAD `270e111cf2c26691ed5b28d284d16c0398e00d06`.

## Preflight and preservation

Before editing, PW-C1's 65 real Nest HTTP assertions, A3's 26 PostgreSQL assertions, A0 58, A1 11, A2 offline, A3 static/Web context and shared contracts passed. Existing dirty A0–A3/Mobile work was hashed and copied outside the repo. PW-C2 changes have no commit, push, deployment or production DB activity.

## Sensitive field inventory

| Source / real field | Legacy read path and consumers | Target disclosure / projection | Evidence |
| --- | --- | --- | --- |
| `WorkerActivity.quantity`, stage, employee ID, dates | `/production/worker-activities`; Web production board, Native production query | Base `production.view` on row stage; always operational | DISC-01/03/04 |
| `WorkerActivity.baseSalaryRateAmount` | Legacy worker root rate string | Separate `production.compensation.view` intersected with authorized page IDs and stage; visible decimal string only | DISC-01/02/03/05 |
| `WorkerActivity.shiftPremiumAmount` | Legacy worker root premium string; stage NIGHT uses `WorkShift.premiumPerPiece`, machine output uses zero | Same row-stage grant; real zero is visible `"0"` | DISC-02/10 |
| `WorkerActivity.salaryRateAmount` | Legacy worker root effective-rate string; private immutable payroll input | Same row-stage grant; target selects it only for disclosed base IDs | DISC-02/15 |
| `quantity × salaryRateAmount` | Payroll uses snapshot; legacy worker GET does not expose earned amount | New target `compensation.value.earnedAmount` string under the same grant | DISC-02/10 |
| Legacy `operations-summary.topWorkers[].amount` and wage tie-break | Web operations card/table and Native home show amount | Target omits top-worker list and wage sorting. Tagged earned total requires disclosure covering **all** base stages. Selected base scope is marked `AUTHORIZED_BASE_SCOPE`. | DISC-07/09; shadow field telemetry |
| `MachinePieceRate.amount` | `/machines/piece-rates` raw legacy model; Web/Native rate creation input | `machines.view` factory base plus `production.compensation.view FACTORY_ALL` in same factory. Hidden query does not select amount. | DISC-06/FACTORY |
| `WorkShift.premiumPerPiece`, `Employee.compensationType`, `EmployeeSalaryAgreement.monthlyAmount` | Legacy `/production/runs` and machine assignment/task/issue includes can expose full shift/employee scalars; agreement is a separate relation | Target runs, assignments, tasks, issues, shift context/reconciliations and lookups select labels/IDs only; no salary/agreement relation | DISC-NESTED, C1 route coverage |

Readiness internally loads `WorkShift` but returns operational checks only. Target machine lookups select employee name/profile and shift label, without premium. Other target GETs contain quantities/counts and explicit operational relation selects. Full Employee/Payroll/Finance disclosure remains A3-FP work.

## Contract and query design

The three monetary target GETs return response-only `contractVersion: 2`: worker activities, operations summary and machine piece rates. V1 has no marker and retains its existing shape. A0 `AccessV2Response.minimumClientContract` remains 2. No request header, query or public mode selects v2. Current production controllers use the existing service whenever the internal port is absent.

V2 `compensation` is either exactly `{ "visibility": "hidden" }` or `{ "visibility": "visible", "value": { ...decimal strings } }`. Missing/unknown/malformed tags become hidden in shared parsers. `null` and `0` are never redaction substitutes. DTOs explicitly allowlist fields; raw Prisma objects are not spread into monetary responses.

Worker rows/count are first filtered by `production.view`, ID and pagination. The second batched Prisma query selects monetary snapshots only for base page IDs also satisfying `pwWhere.workerActivity(compensationScope)`, in the same PostgreSQL repeatable-read transaction. Independent grants compile from complete binding/action/factory/scope tuples. Unknown scopes and unrelated factories do not disclose money. Machine rates select `amount` only when a factory-level compensation grant is present. The summary filters base rows before aggregation and executes SQL `SUM(quantity * salaryRateAmount)` only when compensation covers every base stage; partial base totals are explicitly labelled. No search, count, pagination or sort uses a wage field.

## Web, Native and SHADOW

Both clients have typed internal v2 adapters using shared parsers and internal rendering witnesses. Their current v1 API calls, components and navigation remain unchanged. The 18 Web/Native contract assertions and two component rendering cases check hidden, actual zero, unknown tags, allowlisting, rate and aggregate coverage. Web rejects a late sensitive response after revision change. Native factory/user/session/revision query identities prevent an old sensitive cache entry from being read in a new context. Target UI runtime and physical devices are not yet tested.

SHADOW observations remain best effort and never change the legacy response. Worker compensation and derived amount, machine rate, operations-summary money/derived wage, and nested run/assignment field groups are classified separately. A row-set mismatch propagates into field comparisons; a matching summary activity set is `UNSUPPORTED_OPERATION` for full monetary equivalence because v1 top-worker amounts and v2 scoped total differ. Machine IDs alone cannot prove nested assignment equality, so that nested comparison is also unsupported. Comparisons cap at 101 IDs and have fixed timeout/error classes; telemetry stores no raw wage, rate or employee ID.

## Real tests and performance

Fresh disposable PostgreSQL: A3 26 assertions, PW-C1 65 HTTP assertions, PW-C2 **39** HTTP disclosure/security assertions, A2 constraints/backfill. The PW-C2 suite covers stage/factory/role separation, hidden/visible/zero, rate and aggregate coverage, nested responses, immutable snapshots, v1/SHADOW compatibility, observer classification, sanitized query errors, and public target-selection denial. A separate source-field tripwire detects a new monetary DTO field and requires manual projection review. No shared demo or production database was touched.

Comparable local synthetic workload: 40,000 stock movements and 40,000 worker activities. PW-C1 movement list/count p95 11.644 ms, 17 queries/call. PW-C2 worker visible p95 9.997/10.396/10.789 ms at limits 1/50/100, 16 queries/call; hidden p95 7.273/7.697/7.637 ms, 15 queries/call. V2 visible summary p95 13.785 ms (10 queries); hidden summary 7.142 ms (9); rates 5.041 ms (10); shadow comparison 5.012 ms (12). A 40k earned-total `EXPLAIN` used a sequential scan and finished in 6.733 ms. These warm local figures are not production SLA or load evidence.

## Completion boundary and next phases

PW-C2 completes the internal target disclosure contract after final gates. Whole A3-PW remains incomplete and ENFORCED blocked. PW-C3 must move scoped policy into real mutation transactions while preserving audit/idempotency and historical wage semantics. PW-C4 must settle remaining read/lookup and Web/Native cutover contracts, especially the different summary shape. A4 must explicitly approve provider registration, target grant rollout, old-client compatibility, rollback and the A2 database CHECK change. PD03 self-wage and PD04 monetary grouping remain open product decisions. No code here changes payroll/finance calculations or production stock writes.

## Definition of Done

| # | PW-C2 criterion | Status | Evidence / boundary |
| --- | --- | --- | --- |
| 1 | Production/Machine sensitive inventory | PASS | Inventory above; full Employee/Payroll/Finance policy belongs to A3-FP. |
| 2 | Relevant target GETs use safe DTOs | PASS | Target adapter explicit selects and projections; 39 HTTP assertions. |
| 3 | Disclosure intersects row/resource scope | PASS | Repeatable-read base page and independent disclosure predicate. |
| 4 | Quantity-only user receives no money | PASS | DISC-01/03/04/06/07. |
| 5 | Hidden differs from zero/null | PASS | Tagged contract, shared parsers, DISC-10/11. |
| 6 | Nested and aggregate disclosure safe | PASS | Nested explicit selects; summary has no top-worker amount and labels partial coverage. |
| 7 | Real Nest HTTP/PostgreSQL tests | PASS | A3 26, PW-C1 65, PW-C2 39; fresh disposable DBs. |
| 8 | Web/Native target DTO compatibility | PASS | 18 adapter assertions, two component cases, context/cache checks; target UI runtime remains future cutover work. |
| 9 | Legacy/SHADOW authority and response unchanged | PASS | Production provider absent; DISC-12/13/20 and browser smoke. |
| 10 | Wage snapshot and calculation unchanged | PASS | Existing write path untouched; DISC-15 compares stored snapshot. |
| 11 | SHADOW cannot claim false field MATCH | PASS | Row mismatch and unsupported group classifications; DISC-14. |
| 12 | Query cost documented | PASS | 40k synthetic benchmark, query counts and EXPLAIN above. |
| 13 | A0–A3/PW-C1 regression | PASS | A0 58, A1 11, A2 offline/PostgreSQL, A3 26, PW-C1 65, shared/API/Web/Mobile gates. |
| 14 | ENFORCED stays blocked | PASS | No production provider registration or mode/CHECK change. |
| 15 | PW-C3 mutation dependencies recorded | PASS | Transactional policy, audit/idempotency and snapshot semantics listed above. |

The PASS verdict is limited to the internal target path. Existing public v1 endpoints retain their historical wage fields until the separately gated client and provider cutover. Hosted CI, production smoke and physical-device acceptance were not run.
