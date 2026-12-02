# A3-PW implementation and independent review

Later internal integrations are recorded in `PW_C1_READ_PATH.md`, `PW_C2_COMPENSATION_DISCLOSURE.md`, `PW_C3A_MUTATION_TRANSACTIONS.md`, `PW_C3B_RUN_INTAKE_ACTIVITY_TRANSACTIONS.md`, `PW_C3C_REMAINING_MUTATIONS.md`, and `PW_C3C_FACTORY_QUALITY_SPEC.md`. The findings below describe the A3 foundation at its original review date; public LEGACY/SHADOW authority remains unchanged.

Reviewed 2026-10-30 on `feature/a0-compatibility-baseline` at `270e111cf2c26691ed5b28d284d16c0398e00d06`. This document describes the local working tree. It is **not** an ENFORCED rollout approval or a claim that every A3-PW Definition of Done item is complete.

## A. A2 preflight verdict

PASS for safe target-only development. A2's database CHECK rejects `ENFORCED`, even if a caller tries to write it. `PermissionGuard` still decides from current flat permissions; SHADOW observations are best effort and never alter the response. A `LEGACY_FACTORIES` binding is evaluated only against actual `UserFactoryAccess` membership. NULL/unknown mappings do not become factory-wide grants. Composite FKs constrain selected stage and warehouse IDs to the binding's tenant/factory. Auth context construction does not backfill roles. A2 source mutation increments the tenant BIGINT authorization revision and invalidates verification. Disposable PostgreSQL A2 constraints and 21 backfill/shadow assertions passed; A0/A1/A2 regressions passed. No P0/P1 preflight blocker was found. A2 still has the old-binary/SHADOW rollback caution in its own document.

## B. A3-PW implementation summary

Added a target-only policy compiler and Prisma predicates for stage, warehouse, machine and factory resources. `A3PwService` loads grants once, uses the complete binding/grant/scope tuple, exposes filtered read models and object assertions, and provides a tenant revision-fenced serializable mutation wrapper. Seven live route identities now receive bounded SHADOW row-set comparisons, and worker activity has a separate compensation field-group comparison. `/auth/me` includes additive `accessV2` UX hints; Web and Native context identities include authorization revision. The clients do not enable custom role navigation or treat these hints as server authority.

Operational Production/Warehouse/Machine controllers still return the existing service responses and use the legacy guard. Target action names are not provisioned as current permissions. This preserves LEGACY/SHADOW behavior, but means target read models and mutation wrappers are **not yet wired into actual business routes**.

## C. Endpoint/resource authorization matrix

See [A3_PW_ENDPOINT_MATRIX.md](A3_PW_ENDPOINT_MATRIX.md) for all 54 reviewed controller routes, current and proposed grants, ownership, scope modes, sensitive fields, boundary and coverage. Factory-wide operations include shift acceptance and new machine creation. Selected stage authority is source-stage based for movements. Warehouse receipt checks the target zone/warehouse and handoff eligibility separately. Lookups without an authoritative scoped relation are marked unsupported for partial scope rather than exposing a broad catalogue. Cross-domain joins and unsupported coverage are listed below the matrix.

## D. Scope compiler and query filtering

`compilePwScope` accepts only known action/resource pairs and permitted modes. Each matching grant is evaluated inside its own binding; a warehouse WRITE from role A cannot borrow role B's warehouse READ selection. `pwWhere` produces tenant/factory predicates for stage inventory, movements, worker activity, defects, stock, material stock, zones, thresholds, stock movements, machines, runs, batches, intakes, tasks and shifts. `ASSIGNED` machine access joins an active assignment, active employee and active user; role display names are not evidence. `A3PwService` uses the same predicates for list, count, search and detail checks. The target read models use repeatable-read snapshots for page/count pairs. Whole-action denial is 403; scoped object absence is 404. No client-supplied query fragment is accepted. Some resource predicates exist only as components and have not been propagated to every nested include, lookup, aggregate and live route.

## E. Sensitive production compensation disclosure

The target worker activity projection selects quantity under `production.view` and independently checks `production.compensation.view` against the same row's stage. It emits `{visibility:"hidden"}` with no value, or `{visibility:"visible",value:{...decimal strings}}`. The target piece-rate projection also requires a factory compensation grant before returning its amount. Private wage snapshots and calculations remain in the database. The **current** `/production/worker-activities` route still returns base/premium/effective rates under legacy `production.view`; switching it in LEGACY/SHADOW would be an intentional response-contract change. Other monetary aggregates and nested projections require A3-PW cutover work before enforcement. Full Finance/Payroll/Employee disclosure belongs to A3-FP.

## F. Shadow comparison coverage and mismatch results

Bounded row-set observation covers stage inventory, worker activities, finished stock, material stock, warehouse zones, low-stock thresholds and machine list. A repeatable-read transaction compares ordered ID sets up to 100 rows; reaching the cap is `UNSUPPORTED_OPERATION`, never a false `MATCH_ALLOWED`. The separate worker activity `.compensation` statistic classifies field-group visibility. SHADOW errors and timeouts use fixed error classes, retain the pending-call budget and never log salaries, rates or raw IDs. Disposable fixtures recorded `TARGET_STRICTER` for warehouse stock/material/zone/threshold scope differences; error and timeout fixtures recorded `SHADOW_ERROR` without changing legacy authority. The comparison is an eligibility universe, not an exact reconstruction of every route's ordering, 100-row/recent limit or DTO. Mutation eligibility, aggregate quantities, all remaining route sets and richer field groups remain unsupported. A positive row-set statistic alone is insufficient for A4 activation.

## G. Transaction, inventory and payroll compatibility

`authorizedTransaction` takes the tenant row `FOR SHARE`, checks the request's authorization revision, reloads bindings in the transaction and runs at `SERIALIZABLE` isolation. The tenant lock precedes object reads/writes, matching A2's lock order. A PostgreSQL fixture ran concurrent guarded stage moves and a warehouse receipt and verified nonnegative and conservation postconditions; this fixture models business writes inside the wrapper and is **not** a cutover test of the actual Production/Warehouse services. Existing production run closure (20/20), Mobile Wave 1 API workflows (24/24), supplier payment integrity (18 scenarios), payroll payment integrity, and pricing historical preservation passed on a separate disposable acceptance database. The wrapper has not yet been applied to current business mutations or their audit/idempotency paths.

## H. Web and Native Mobile context integration

`accessV2` includes schema version 2, decimal-string revision, mode, active factory, effective roles/capabilities, scope summary and minimum client contract. A mode-incompatible grant is excluded from capability hints. Web aborts pending requests, rejects late responses and clears QueryClient on tenant/user/factory/revision/session changes. Native extends its existing request context and cache version; a local factory switch keeps the last verified server revision. Actual Native API/context acceptance passed 11 checks, including delayed reads and factory switching. Revision changes are learned at `/auth/me`/refresh/resume, not pushed to an already open tab/device. A previously committed write can still finish at its original factory; the client fences callbacks and data presentation, not server execution.

## I. PostgreSQL integration and security tests

Fresh local PostgreSQL 17 disposable databases applied all 19 migrations. The A3 fixture passed 26 assertions spanning PW-01 through PW-20; PW-12 includes a task assigned to the same mechanic on an unassigned machine and confirms it stays outside scope. PW-14 is a real PostgreSQL transaction race using a modelled business write, PW-16 includes mock observer failure/timeout and real telemetry storage, and PW-18 also has separate Web and real API/Native context checks. A2 PostgreSQL constraints passed and backfill/shadow passed 21 checks. No production or shared demo database was used. Test fixtures are isolated and deleted with their disposable containers after verification.

## J. Performance/query-plan findings

Synthetic local fixture: 8 bindings and 40,000 stock movements. 100,000 policy compiles averaged 0.163 µs each. Thirty scoped movement page+count calls had p50 5.785 ms, p95 6.637 ms (90 ORM query events); warehouse summary p50 2.808 ms, p95 3.875 ms (150 events). Twenty stock shadow observations had p50 3.807 ms, p95 6.135 ms (200 events). Sixteen parallel page calls took 22.224 ms wall (48 events). `EXPLAIN (ANALYZE, BUFFERS)` for an ID-ordered first page used `StockMovement_pkey` with 0.065 ms execution and 23 buffer hits; the matching count used a sequential scan of 40,000 rows, 6.119 ms and 770 buffer hits. This is local synthetic evidence, not a production SLA. At larger volumes, assess a scoped count/index strategy and cursor pagination against representative distributions before adding an index or claiming pool capacity. Shadow's extra reads must be budgeted per tenant.

## K. Regression results

| Gate | Exit/status | Evidence |
| --- | --- | --- |
| A0 / A1 / A2 | 0 / 0 / 0 | 58 / 11 / 4 checks |
| A2 PostgreSQL constraints / backfill | 0 / 0 | constraint PASS / 21 checks |
| A3 unit + Web context / PostgreSQL | 0 / 0 | 4 + Web fence / 26 assertions |
| Shared contracts | 0 | 14 checks |
| API build / typecheck / Prisma validate / migration | 0 / 0 / 0 / 0 | Node 22, 19 migrations |
| Web build / lint / pilot scope / guide role / stage movement | 0 / 0 / 0 / 0 / 0 | production build |
| Native typecheck / lint / unit-context / Android bundle | 0 / 0 / 0 / 0 | 15 + 36 + 28; Metro export |
| Native real API/context / Wave 1 API | 0 / 0 | 11 / 24 checks; native host mocked |
| Business API/RBAC / production closure / mechanic provisioning | 0 / 0 / 0 | 8 personas / 20 / 26, Chromium and WebKit |
| Supplier / payroll / pricing RBAC / pricing semantics | 0 / 0 / 0 / 0 | disposable demo fixture |
| Production hardening | 0 | 70/70, separate disposable container |
| Hosted CI / production / simulator / physical device | NOT RUN | no such acceptance claim |

Initial Web lint failed on a new test variable name and passed after repair. Initial supplier/payroll invocations got `ECONNREFUSED` because the API had not been started; both passed after starting the built API on the disposable database. The first Native context live check exposed a factory-switch revision drop; it was repaired and the entire 11-check live suite passed. No assertion was weakened to turn these results green.

## L. Independent security review findings

Fixed during review: impossible action/scope combinations were advertised in `accessV2`; assigned machine and task rows needed active machine/employee/user checks; machine predicates needed to reject a mistakenly passed SELECTED scope; factory-wide assignment comparisons used two different timestamps; page/count pairs needed a common repeatable-read snapshot; partial-scope lookups and new machine creation were overclaimed in the matrix. Real DB tests cover cross-factory/tenant selected IDs, role-action/scope union, source-stage movement, hidden compensation, active machine assignment, partial shift denial, revocation revision fence and bounded SHADOW mismatch.

Open before enforcement: controller/service cutover is absent, nested DTO and lookup coverage is incomplete, aggregate and mutation SHADOW eligibility is incomplete, target action grant provisioning is absent, and browser/client context revision is not an instantaneous push revocation mechanism. The current worker activity route intentionally retains legacy wage disclosure. No evidence in this phase proves every production/warehouse/machine endpoint is scoped or that a route-level ENFORCED mutation remains atomic with audit and idempotency effects.

## M. A3-PW Definition of Done

| Requirement | Verdict |
| --- | --- |
| 1. 54-route matrix reviewed | PASS |
| 2–3. Core scopes use real relations; action/scope tuple remains bound | PASS for implemented predicates |
| 4. Every list/detail/mutation uses one live policy contract | FAIL: target service is not wired into live routes |
| 5. Filter-before-aggregate and count proof | PASS for representative target projections; incomplete route coverage |
| 6. Production compensation protected at API route level | FAIL: safe target DTO exists, legacy route remains unchanged |
| 7. Existing stock/payroll semantics preserved | PASS for tested legacy paths; target cutover untested |
| 8. Machine assignment does not use role name | PASS for target machine predicate |
| 9. Shadow row/field coverage documented | PASS, partial coverage explicitly marked |
| 10. Web/Native context compatibility | PASS for tested local/API paths |
| 11–13. Disposable DB tests, A0/A1/A2, ENFORCED blocked | PASS |
| 14. A3-FP/A3-ADM dependencies recorded | PASS below |

**A3-PW coding DoD: NOT COMPLETE. Production rollout readiness: NOT READY.** The implemented foundation is reviewable and nonauthoritative; completing 4 and 6 requires an explicit route cutover design with compatibility tests before A4 can activate ENFORCED.

## N. A3-FP and A3-ADM dependencies

A3-FP owns full Finance/Payroll/Employee salary, price and personal-data disclosure plus separation-of-duties checks. A3-ADM owns organization/settings/recovery/audit/Telegram/admin boundaries, delegable role ceilings and role lifecycle. A4 requires both domains, target grant provisioning, exact route/field coverage and an operator-reviewed activation contract. Product-specific routing and route-version inventory migration remain R0–R4, not A3-PW.

## O. Release, rollback and recovery constraints

A3 adds no schema migration. A2's expand migration and DB CHECK remain the security fence. LEGACY and SHADOW preserve current authority and responses; no tenant is switched to ENFORCED. An A3 binary rollback can remove target-only code while A2 schema remains, but a pre-A2 binary in SHADOW is not a proven safe rollback target. Use A2's reviewed operator transition back to LEGACY and re-verify the source digest if source mutations make SHADOW stale. Any later scoped route cutover must carry its own compatibility, rollback and old-client response plan. No deployment occurred.

## P. Git preservation and A3-only patch

The before snapshot records branch, HEAD, status, index diff and SHA-256 of 852 existing files in an external scratch directory. Final comparison found 18 pre-existing files changed by this A3 work, eight new A3 files, and zero deleted files; the other 834 snapshotted files retained their byte hashes. The staged index diff is byte-identical to the before snapshot. The A3-only patch and JSON preservation report are stored outside the repository alongside the snapshot; the patch applied cleanly to an independent before-snapshot copy and reproduced every changed file hash. This checkout contains substantial pre-existing A0/A1/A2/Mobile work, so a plain `git diff` is **not** an A3-only patch. No commit, push, merge or deploy was performed.
