# Web ↔ Native Mobile Parity Matrix (V1)

**Invariant.** If an authenticated tenant user can perform a business operation
in Paypoq Web, they can perform the equivalent operation in Paypoq Native
Mobile, subject to the same role/permission and business rules. UI does not have
to match; capability, permissions, validation, state transitions and business
outcomes do. The API is the single source of business truth for both clients.

PW-C2 (2026-10-31): internal target v2 compensation responses have shared types and Web/Native typed adapters with contract tests. Tenant-facing screens still consume unchanged v1 LEGACY/SHADOW responses. This is preparation for a coordinated client cutover, not a new COMPLETE capability or public v2 route.

This document is the **release checklist for cross-client capability**. A change
that adds or alters a tenant-facing capability updates the row here in the same
PR (see `AGENTS.md` §15).

Out of scope by decision: Factory TV kiosk (`/tv`), Platform Super Admin
(`/admin`).

## Definition of COMPLETE

A row is `COMPLETE` only when Mobile has every piece Web has:

| Required | Meaning |
| --- | --- |
| List / overview, detail | Same data the Web screen shows (layout may differ) |
| Create / edit / business actions | Every state transition Web offers, same API endpoint |
| Validation | Same backend validation; client checks only pre-explain it |
| Permissions | Affordance hidden without permission; deep route shows an explicit denied state |
| States | Loading, empty, API error with the server's message, success feedback |
| Safety | Confirmation for irreversible actions; double-submit guard; refetch after write |

`PARTIAL` = some of the above exists (a read-only summary never counts as parity
for a Web write workflow). `MISSING` = nothing on Mobile. `NOT APPLICABLE` = no
tenant Web capability to match, or excluded by product decision.

## Baseline (after Waves 1–3 and Wave 4 reports/audit/notifications)

| Domain | Groups | COMPLETE | PARTIAL | MISSING | N/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| Identity / common | 6 | 3 | 2 | 0 | 1 |
| Dashboards | 2 | 2 | 0 | 0 | 0 |
| Attendance | 1 | 1 | 0 | 0 | 0 |
| Employees | 5 | 4 | 1 | 0 | 0 |
| Production | 12 | 11 | 0 | 0 | 1 |
| Machines / Mechanic | 16 | 15 | 0 | 0 | 1 |
| Warehouse | 6 | 6 | 0 | 0 | 0 |
| Sales | 11 | 11 | 0 | 0 | 0 |
| Finance | 11 | 11 | 0 | 0 | 0 |
| Reports / Audit | 2 | 2 | 0 | 0 | 0 |
| Settings | 13 | 0 | 0 | 13 | 0 |
| Excluded surfaces | 4 | 0 | 0 | 0 | 4 |
| **Total** | **89** | **66** | **3** | **13** | **7** |

The original source baseline counted 6 `COMPLETE` groups (login/session, navigation, two
dashboards, sales and finance overviews) and every Production, Warehouse and
Machines/Mechanic group was `MISSING` or a read-only summary. Login/session and active-factory continuity are
now conservatively `PARTIAL` until native runtime acceptance is recorded.

## Matrix

Mobile routes are relative to `apps/mobile/app/(app)/`. Permissions are the
effective API permission (`packages/shared/src/endpoints.ts` for Wave 1).

### Identity / common

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Login, logout, session refresh/restore | `/login`, `stores/auth-store.ts` | Web: cookie `/auth/*`; Native: `POST /auth/native/login`, `/auth/native/refresh`, `/auth/native/logout`; shared `GET /auth/me` | credential/session validated by AuthService | PARTIAL | PR 01 source + local gates implemented; native OS/device acceptance pending |
| Permission-aware navigation + deep-route guard | `lib/access-control.ts`, `lib/pilot-scope.ts` | `GET /auth/me` | per area | COMPLETE | Rules shared via `@paypoq/shared` (`access.ts`) |
| Active factory switch | sidebar, topbar, `/profile` | fresh `GET /auth/me`, origin-bound `X-Factory-Id` | accessible factory | PARTIAL | PR 02 source + local integration implemented; native runtime acceptance pending |
| Profile | `/profile` | `GET /auth/me`, `POST /telegram/link-tokens/me` | authenticated | COMPLETE | `more/profile` (account, factory switch, personal Telegram link code) |
| Notifications | `/notifications` | `GET /notifications`, `PATCH /notifications/:id/read` | authenticated | COMPLETE | `more/notifications` |
| Employee self-service (own work, payroll, advances) | — (Telegram bot) | `GET /mobile/employee/*` | linked employee | NOT APPLICABLE | Mobile-only capability; no Web screen to match |

### Dashboards

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Executive dashboard | `/dashboard/executive` | `GET /dashboard/executive-summary` | `dashboard.view` | COMPLETE | `home/executive` |
| Operations dashboard | `/dashboard/operations` | `GET /production/operations-summary` | `dashboard.view` + `production.view` | COMPLETE | `home/operations-summary` |

### Attendance

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Attendance overview | `/attendance` | `GET /attendance/overview` | `attendance.view` | COMPLETE | `more/attendance` (month stepper, totals, per-employee, records) |

### Employees

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Employee list + details (work, payroll, bonuses, penalties, advances tabs) | `/employees` | `GET /employees`, finance reads | `employees.view` | PARTIAL | `more/employees`, `more/employees/[id]`: profile, shift, stages, account. Per-employee finance history tabs are not on the detail screen; the same records are in `finance/advances`, `finance/adjustments`, `finance/payroll` |
| Create / edit / inactivate employee | `/employees` drawer | `POST /employees`, `PATCH /employees/:id`, `POST /employees/:id/inactivate` | `employees.write` | COMPLETE | `more/employees/form`, inactivate on `[id]` (Mechanic Master not creatable, see differences) |
| Employee Telegram link code | employee drawer | `POST /telegram/link-tokens/employees/:id` | `employees.write` | COMPLETE | `more/employees/[id]` |
| Bonuses list | `/employees/bonuses` | `GET /finance/bonuses` | `finance.view` | COMPLETE | `finance/adjustments` (under Finance tab) |
| Penalties list | `/employees/penalties` | `GET /finance/penalties` | `finance.view` | COMPLETE | `finance/adjustments` (under Finance tab) |

### Production — Wave 1

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Production board (KPIs, stage flow) | `/production` `production-board.tsx` | `GET /production/operations-summary`, `/stage-inventory` | `production.view` | COMPLETE | `operations/production` |
| Product breakdown per stage | `product-breakdown.tsx` | `GET /production/stage-inventory` | `production.view` | COMPLETE | `operations/production/stage/[stageId]` |
| Move to next stage (worker shares) | action drawer `move-stage` | `POST /production/stage-movements` | `production.write` | COMPLETE | `operations/production/move` |
| Additional worker activity | action drawer `add-activity` | `POST /production/worker-activities` | `production.write` | COMPLETE | `operations/production/activity` |
| Register defect | action drawer `register-defect` | `POST /production/defects` | `production.write` | COMPLETE | `operations/production/defect` |
| Receive finished goods into warehouse | action drawer `receive-finished` | `POST /warehouse/finished-product-receipts` | `warehouse.write` | COMPLETE | `operations/production/receive-finished` |
| Recent movements + worker activity | board sections | `GET /production/recent-movements`, `/worker-activities` | `production.view` | COMPLETE | `operations/production/history` |
| Report a mistake (correction request) | `CorrectionRequestButton` | `POST /recovery/correction-requests` | `production.write` | COMPLETE | sheet on `history` |
| Correction manager queue (resolve) | `CorrectionManagerQueue` | `GET /recovery/correction-requests`, `POST …/:id/resolve` | `production.approve` (supplier: `expense.approve`) | COMPLETE | `operations/production/corrections` |
| Shift close: readiness, submit, accept, return | `shift-reconciliation-panel.tsx` | `GET/POST /production/shift-reconciliations/*`, `/shift-context` | `production.write`; accept: `production.approve` | COMPLETE | `operations/production/shift-close` |
| Warehouse handoff stage setting | shift panel | `GET/PATCH /production/warehouse-handoff-stage` | `production.approve` | COMPLETE | `operations/production/shift-close` |
| Legacy manual batch intake | no Web entry point | `POST /production/batches` | `production.write` | NOT APPLICABLE | Not reachable in Web; do not add |

### Machines / Mechanic — Wave 1

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Machines, state, assignments | `/machines` (pickers) | `GET /machines` | `machines.view` | COMPLETE | `operations/machines`, `machines/[machineId]` |
| Active production runs | `/machines#machine-output` | `GET /production/runs` | `production.view` | COMPLETE | `operations/machines` |
| Start machine run | workflow `start-run` | `POST /production/runs` | `production.write` | COMPLETE | `machines/start-run` |
| Receive machine output (idempotent) | run row | `POST /production/runs/:id/intakes` | `production.write` | COMPLETE | `machines/run/[runId]` |
| Complete run (confirmed) | run row + confirm dialog | `PATCH /production/runs/:id/status` | `production.write` | COMPLETE | `machines/run/[runId]` |
| Create machine | workflow `create-machine` | `POST /machines` | `machines.write` | COMPLETE | `machines/new` |
| Assign mechanic to machine + shift | workflow `assign-mechanic` | `POST /machines/assignments` | `machines.write` | COMPLETE | `machines/assign` |
| Machine piece rate | workflow `piece-rate` | `POST /machines/piece-rates` | `machines.write` | COMPLETE | `machines/piece-rate` |
| Assign maintenance task | workflow `maintenance-task` | `POST /machines/tasks` | `maintenance.write`, not Mechanic | COMPLETE | `machines/task` |
| Inspection slot schedule | workflow `inspection-slots` | `POST /machines/inspection-slots` | `quality.write`, not Mechanic | COMPLETE | `machines/inspection-slots` |
| Measurement specification (create + activate) | workflow `measurement-spec` | `POST /machines/products/:id/specifications`, `…/activate` | `quality.write`, not Mechanic | COMPLETE | `machines/measurement-spec` |
| Mechanic workspace: today's rounds, results | `/mechanic` | `GET /machines/inspection-rounds/mine` | `quality.view` | COMPLETE | `operations/mechanic` |
| Enter measurements | `InspectionForm` | `POST /machines/inspection-rounds/:id/measurements` | `quality.write` | COMPLETE | `mechanic/round/[id]` |
| Quality issue recheck + hold run (confirmed) | `RecheckForm` | `GET /machines/quality-issues`, `POST …/recheck`, `…/hold` | `quality.write`; hold: `production.write` | COMPLETE | `mechanic/issue/[id]` |
| Maintenance tasks: start, complete (confirmed) | `/mechanic` tasks | `GET /machines/tasks`, `PATCH /machines/tasks/:id` | `maintenance.view` / `maintenance.write` | COMPLETE | `mechanic/task/[id]` |
| Mechanic Master scope | — | — | — | NOT APPLICABLE | Unresolved product role; not implemented on either client |

### Warehouse — Wave 1

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Stock overview (KPIs, low stock, product + material stock) | `/warehouse` | `GET /warehouse/stock-summary`, `/stock`, `/material-stock` | `warehouse.view` | COMPLETE | `operations/warehouse` |
| Materials list + details | `/warehouse/materials` | `GET /warehouse/material-stock` | `warehouse.view` | COMPLETE | `warehouse/materials`, `warehouse/material/[id]` |
| Material receipt | receipt drawer | `POST /warehouse/material-receipts` | `warehouse.write` | COMPLETE | `warehouse/receive-material` |
| Stock correction (confirmed) | correction drawer | `POST /warehouse/stock-corrections` | `warehouse.write` | COMPLETE | `warehouse/correct` |
| Movements list + details | `/warehouse/movements` | `GET /warehouse/movements` | `warehouse.view` | COMPLETE | `warehouse/movements`, `warehouse/movement/[id]` |
| Zones list + details | `/warehouse/zones` | `GET /warehouse/stock-summary`, `/zones` | `warehouse.view` | COMPLETE | `warehouse/zones`, `warehouse/zone/[id]` |

### Sales — Wave 2

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Sales overview | `/sales` | `GET /sales/summary` | `sales.view` | COMPLETE | `sales` |
| Clients list + details | `/sales/clients` | `GET /sales/clients` | `sales.view` | COMPLETE | `sales/clients`, `sales/clients/[id]` |
| Create / edit / archive client | client drawer | `POST /sales/clients`, `PATCH …/:id`, `POST …/:id/archive` | `sales.write` | COMPLETE | `sales/clients/form`, archive on `[id]` |
| Client Telegram link code | client drawer | `POST /telegram/link-tokens/clients/:id` | `sales.write` | COMPLETE | `sales/clients/[id]` |
| Orders list + details | `/sales/orders` | `GET /sales/orders` | `sales.view` | COMPLETE | `sales/orders`, `sales/orders/[id]` |
| Create / edit order (historical price) | order drawer | `POST /sales/orders`, `PATCH …/:id`, `GET /product/variants/:id/active-price` | `sales.write` | COMPLETE | `sales/orders/form` (price resolved by API; shown read-only) |
| Cancel order | orders module | `POST /sales/orders/:id/cancel` | `sales.write` | COMPLETE | `sales/orders/[id]` (confirmation sheet) |
| Delivery confirmation / delivery return | delivery drawer | `POST /sales/orders/:id/deliver`, `…/return-delivery` | `sales.write` | COMPLETE | `sales/orders/deliver`, return on `[id]` |
| Payments list, details, create | `/sales/payments` | `GET/POST /sales/payments` | `sales.view` / `sales.write` | COMPLETE | `sales/payments`, `[id]`, `new` |
| Payment reversal | reverse dialog | `POST /sales/payments/:id/reverse` | `sales.write` | COMPLETE | `sales/payments/[id]` (reason required) |
| Client debts | `/sales/debts` | `GET /sales/debts` | `sales.view` | COMPLETE | `sales/debts` |

### Finance — Wave 3

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Finance overview | `/finance` | `GET /finance/summary` | `finance.view` | COMPLETE | `finance` |
| Expenses: list, create, cancel | `/finance/expenses` | `GET/POST /finance/expenses`, `…/:id/cancel` | `finance.view` / `finance.write` | COMPLETE | `finance/expenses`, `[id]`, `new` |
| Expenses: approve, reject, pay (SoD) | expense card | `POST /finance/expenses/:id/approve`, `/reject`, `/pay` | `expense.approve`, `expense.pay` | COMPLETE | `finance/expenses/[id]`; actions from shared `getVisibleExpenseActions` (SoD) |
| Advances: list, create | `/finance/advances` | `GET/POST /finance/advances` | `finance.view` / `finance.write` | COMPLETE | `finance/advances`, `[id]`, `new` |
| Advances: approve, reject, pay | advances table | `POST /finance/advances/:id/approve`, `/reject`, `/pay` | `expense.approve`, `expense.pay` | COMPLETE | `finance/advances/[id]`; shared `getVisibleAdvanceActions` (SoD) |
| Payroll periods: create, calculate, close, approve | `/finance/payroll` | `POST /finance/payroll-periods…` | `finance.write`, `payroll.approve` | COMPLETE | `finance/payroll`, `[id]`; shared `getPayrollPeriodActions` |
| Payroll items + readiness | payroll module | `GET /finance/payroll-periods/:id/items`, `/readiness` | `finance.view` | COMPLETE | `finance/payroll/[id]` |
| Payroll payment | payment drawer | `POST /finance/payroll-periods/:id/pay` | `expense.pay` | COMPLETE | `finance/payroll/pay` |
| Bonus / penalty adjustments | adjustment drawer | `POST /finance/bonuses`, `/penalties` | `finance.write` | COMPLETE | `finance/advances/new?kind=bonus|penalty` |
| Suppliers + purchases | `/finance/suppliers` | `GET/POST /supplier/suppliers`, `PATCH`, `/archive`, `/purchases` | `finance.view` / `finance.write` | COMPLETE | `finance/suppliers`, `[id]`, `form`, `purchase-new` |
| Supplier payments, debts, payment correction request | supplier drawers | `GET/POST /supplier/payments`, `GET /supplier/debts`, `POST /recovery/correction-requests` | `finance.view` / `finance.write` | COMPLETE | `finance/suppliers/payment-new` (UUID v4 `Idempotency-Key`), correction via shared sheet |

### Reports / Audit — Wave 4

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Reports overview | `/reports` | `GET /reports/overview` | `reports.view` | COMPLETE | `more/reports` |
| Audit log | `/audit` | `GET /audit/logs` | `audit.view` | COMPLETE | `more/audit` (latest 100, search + entity filter; raw before/after JSON stays on Web) |

### Settings — Wave 4

Settings stays `MISSING` on Native Mobile in this change: it is Owner/admin
configuration (company users, products, prices, salary rates, Telegram and
Factory TV credentials) that edits pricing and payroll inputs, which are frozen
without explicit approval. Operators reach every daily workflow above; settings
are done on Web until a dedicated, approved Settings wave.

| Capability | Web route / component | API | Permission | Mobile | Parity action |
| --- | --- | --- | --- | --- | --- |
| Settings overview | `/settings` | `GET /settings/overview` | `settings.view` | MISSING | Wave 4 |
| Company: factories, users, managers, password reset, employee link, factory access | `/settings/company` | `/organization/*` | Owner only | MISSING | Wave 4 |
| Products, variants, prices | `/settings/products` | `/product/products`, `/variants`, `/prices` | `settings.view` / `settings.write` | MISSING | Wave 4 |
| Materials | `/settings/materials` | `/product/materials` | `settings.write` | MISSING | Wave 4 |
| Colors | `/settings/colors` | `/product/colors` | `settings.write` | MISSING | Wave 4 |
| Seasons | `/settings/seasons` | `/product/seasons` | `settings.write` | MISSING | Wave 4 |
| Stages | `/settings/stages` | `/product/stages` | `settings.write` | MISSING | Wave 4 |
| Work shifts | `/settings/shifts` | `GET/PUT /settings/work-shifts` | `settings.write` | MISSING | Wave 4 |
| Zones (read-only) | `/settings/zones` | `GET /warehouse/zones` | `settings.view` | MISSING | Wave 4 (data already under Warehouse → Zonalar) |
| Low-stock thresholds | `/settings/thresholds` | `GET/PUT /warehouse/low-stock-thresholds` | `warehouse.write` | MISSING | Wave 4 |
| Salary rates | `/settings/salary-rates` | `GET/POST /settings/salary-rates`, `…/archive` | `settings.write` | MISSING | Wave 4 |
| Expense categories + roles/permissions (read-only) | `/settings/expense-categories`, `/settings/roles` | `GET /settings/expense-categories`, `/roles`, `/permissions` | `settings.view` | MISSING | Wave 4 |
| Telegram settings + Factory TV credential | `/settings/telegram`, `/settings/factory-tv` | `/telegram/*`, `/dashboard/factory-tv-credential` | `settings.view` / `settings.write`, `dashboard.view` | MISSING | Wave 4 |

### Excluded surfaces

| Capability | Web route | Mobile | Reason |
| --- | --- | --- | --- |
| Factory TV kiosk | `/tv` | NOT APPLICABLE | Excluded from phone parity |
| Platform Super Admin | `/admin/*` | NOT APPLICABLE | Not tenant-facing |
| Web onboarding guide | `/guide` | NOT APPLICABLE | Describes Web navigation; revisit if a Mobile guide is wanted |
| Design system page | `/design-system` | NOT APPLICABLE | Developer reference |

## Deliberate differences (same outcome, different UX)

| Area | Web | Mobile | Why |
| --- | --- | --- | --- |
| Stage movement field order | product → source stage | source stage → product | Entry from a stage card; same payload |
| Shift accept | immediate | confirmation sheet | Accepted shifts cannot be reopened |
| Stock correction | immediate | confirmation sheet with current vs new quantity | Overwrites stock quantity |
| Machine output intake retry | new idempotency key per click | key reused until the quantity is edited | A timed-out request that reached the API is not recorded twice |
| Cancelled maintenance task | still offers "complete" | read-only | Web behaviour looks unintended; API unchanged |
| Machines list | only inside pickers | list + detail screen | Brief asks for machine state/details; same `GET /machines` data |
| Active factory after token refresh | resets to the default factory | keeps the selected factory | Avoids writing to the wrong factory mid-task |
| Bonuses / penalties | under `/employees` | under Finance tab (`finance/adjustments`) | No new tabs on Mobile; same `finance.*` permissions |
| Employees, attendance, reports, audit | own sidebar entries | tiles under "Yana" (More), filtered by area access | No new tabs on Mobile |
| Mechanic Master | creatable | not offered for new employees (existing ones keep the profile) | Role unresolved (AGENTS.md); not implemented until decided |
| Record details | detail endpoints | details read from the list endpoint | API has list endpoints only for these records; same data |

## Anti-drift mechanics

| Mechanism | Where | Enforced by |
| --- | --- | --- |
| Permission keys, role names | `packages/shared/src/permissions.ts` | `pnpm test:shared-contracts` vs `apps/api/src/common/role-permissions.ts` |
| Area permissions + pilot role scope | `packages/shared/src/access.ts` | Used by Web (`access-control.ts`, `pilot-scope.ts`) and Mobile (`useAccess`) |
| Endpoint → permission contract | `packages/shared/src/endpoints.ts` | `pnpm test:shared-contracts` vs API controller decorators; unclassified new routes fail |
| Request/response types, status enums | `packages/shared/src/contracts/*` | Imported by both clients; enums checked against `schema.prisma` |
| Uzbek status labels | `packages/shared/src/labels.ts` | Web re-exports, Mobile imports |
| Mobile deep-route guards, route integrity | `apps/mobile/scripts/unit-test.mjs` | `pnpm mobile:test` (Operations, Sales, Finance and More management screens) |
| Wave 2–4 endpoint coverage | `PARITY_ENDPOINTS` in `endpoints.ts` | `pnpm test:shared-contracts`: every route of the sales/finance/supplier/employee/attendance/reports/audit/notification controllers must be classified |

## Release checklist (per PR that touches a tenant capability)

1. Backend contract / business rule (if needed).
2. `packages/shared`: types, endpoint permission entry.
3. Web implementation.
4. Mobile implementation — or an explicit exemption recorded in this file.
5. This matrix updated (state + route).
6. Gates: `pnpm test:shared-contracts`, `pnpm mobile:typecheck`, `pnpm mobile:lint`,
   `pnpm mobile:test`, plus the Web gates the change affects.

## PR 01 session readiness — 12 October 2026 (Asia/Tashkent)

This section describes the uncommitted working tree on
`feature/mobile-parity-wave1`, based on HEAD
`270e111cf2c26691ed5b28d284d16c0398e00d06`; HEAD alone does not identify the
implementation. Other matrix classifications describe source capabilities,
not native release/device acceptance.

Verified source failures were unconditional logout on refresh network/5xx,
unfenced late login/refresh responses, account-unsafe request replay and
employee-profile-dependent logout UI. Native cookie persistence was unverified,
not proven broken. The native JSON adapter makes refresh persistence explicit
in SecureStore while preserving the Web cookie controller/BFF behavior.
Shared auth context includes `branchMode`; no schema or business-rule changes.

Local evidence: 36 production store/client/storage integration checks plus 15
existing Mobile checks, 13 shared-contract checks, API types/build, Mobile
types/lint, Web types/lint/build/proxy checks, Android Metro export, 70 production
hardening checks, and disposable-database native API + production-built Web
Chromium/WebKit auth acceptance. The live suite passes twice consecutively;
tenants are suspended and databases dropped. These are local checks under Node
24.18.0 / pnpm 11.7.0, not CI or Node 22 results. Early harness failures were
classified and corrected (ambiguous logout locator; suspended refresh expects
403); assertions were not relaxed and timeouts were not increased.

Pending native acceptance on **both** iOS and Android: HTTPS login, access expiry,
background renewal, process kill/relaunch, rotated credential persistence,
network loss/5xx recovery, concurrent 401, logout during login/refresh, offline
logout followed by restart, OS storage rejection/lock, and account switching
with pending writes. No usable Xcode simulator tooling or Android SDK/adb was
available for this session. No physical-device test or signed release build is
claimed. An Android Metro export proves module resolution only.

Offline logout cannot guarantee server revocation. Lost rotation responses may
require fresh login; the server successor expires under the existing policy.
If every OS persistence operation fails, local memory is cleared but durable
logout cannot be guaranteed; the recovery warning makes this explicit. See
`apps/mobile/README.md` for the storage timeout/late-write behavior and upgrade
login requirement.

**PR 01:** implementation and local evidence complete; strict runtime Definition
of Done remains open. The original PR 02 pending-source statement is superseded
by the PR 02 evidence below. PR 03 and new business-feature waves remain outside
this change.


## PR 02 context readiness — 13 October 2026 (Asia/Tashkent)

PR 02 implements factory/session continuity on the existing uncommitted PR 01
and Wave 1 foundation. It introduces no API endpoint, permission, business-rule,
migration, tab or operational feature. Web cookie/BFF source is unchanged.

Confirmed issues corrected: the factory choice was lost across restart, domain
keys lacked identity/factory isolation, 401 replay could outlive a factory
switch, and drafts/confirmations and
late write callbacks could survive into the next factory. The secure preference
is tenant/user-bound and checked against fresh API access, never used as proof of
authorization. Invalid selections fall back to the authorized API default/order;
SINGLE remains restricted by the API. Preference patches serialize with rotation
without writing a captured old credential; failures remain visible separately
from authentication errors.

PR 01 already composed caller cancellation with the request deadline; PR 02
preserves that behavior and tests both independently, adding context cancellation.
Requests capture immutable generation/tenant/user/factory/access identity.
Superseded reads are canceled and rejected after response; A → 401 → refresh → B
and A → B → A cannot replay. Dispatched writes may already have committed:
late receipts report their original factory and suppress new-view callbacks and
factory invalidation. Compound workflows stop subsequent requests when context
changes; a preceding acknowledged step may still exist. No ambiguous write is
automatically retried and no offline mutation queue was added.

Query keys retain domain prefixes and isolate tenant/user/generation/access,
adding factory only for factory data. Products/materials and product-variant
lookups are tenant-wide; operational reads, self-service and summaries are
factory-scoped. Drafts, confirmation sheets and local retry keys reset on context
change; old operational route parameters are blocked before navigation to Home.
Resume revalidates access: unchanged context retains drafts, changed access
resets them. Logout/account switching clear cache and feedback.

Local validation (Node 24.18.0 / pnpm 11.7.0; pinned Node 22 and CI unverified):

| Gate | Exit | Evidence |
| --- | ---: | --- |
| Shared contracts | 0 | 14 checks including authorized identity-bound fallback |
| Mobile tests | 0 | 79: 15 existing + 36 PR 01 + 28 PR 02 integration |
| Mobile TypeScript / ESLint | 0 / 0 | Real client/store/query/UI sources; final lint has no warnings |
| API TypeScript / build | 0 / 0 | Shared-contract compatibility; no PR 02 API source changes |
| Web TypeScript / lint / build | 0 / 0 / 0 | Shared source resolves in built Web |
| Web auth proxy path / forwarding | 0 / 0 | 35 / 13 checks |
| Native API + built Web auth | 0 | 15 checks, Chromium + WebKit; existing PR 01 suite |
| PR 02 real API/RBAC context | 0 | 11 checks, repeated with disposable fixtures |
| Production hardening | 0 | 70 checks, disposable DB |
| Android / iOS Metro export | 0 / 0 | Module/bundle validation only |
| Expo dependency compatibility | 1 | Existing Expo 54.0.35 / Constants 18.0.13; checker recommends ~54.0.37 / ~18.0.14 |
| iOS simulator / Android emulator | NOT TESTED | No usable simctl or adb tooling |
| Physical devices / signed native builds | NOT TESTED | No hardware or publication validation |

The 28 context checks run real React, Zustand, transport, storage queue,
QueryClient and guarded mutation logic. They include the actual stock-correction
component with populated inputs and an open confirmation; changing context
clears it and prevents captured old callbacks from dispatching. Native host,
router, SecureStore and HTTP are mocked. Query notifications use a deterministic
microtask scheduler for Node React `act`. The deprecated react-test-renderer
warning is nonblocking; this adapter is not native runtime acceptance.

The 11 live checks use supported API fixture operations in owned MULTI/SINGLE
tenants, two users and roles, and distinguishable factory stock (A=5, B=20).
A held real receipt commits A=7 while B=20 remains unchanged; native refresh held
across a switch never replays that mutation. Live checks also cover restart
preference validation, removed access, foreign factory denial, Seller write
denial and account cache isolation. Tenants are suspended and databases dropped;
shared demo data is not used. Early compile/harness failures were classified and
fixed without relaxing assertions, increasing deadlines or arbitrary sleeps.

Native release acceptance is still blocked on both iOS and Android: SecureStore
restart/rotation/failed preference persistence, actual route-stack/modal reset,
factory switch during reads/writes/401, background access removal, logout/account
switch with pending work, and one real operational mutation with distinguishable
server data. PR 01's OS failure/offline logout cases above remain pending too.
The optional Expo compatibility check reports pre-existing patch-version drift;
these upgrades were not included in PR 02. No full regression or CI result is
claimed. PR 03 can be planned separately after
review; execute these native session/context cases before claiming operational
acceptance. PR 03 is not started.

Git evidence is a snapshot-relative PR 02 delta, not the full HEAD diff, because
the index and working tree already contain parity and PR 01 work. Local HEAD
remains `270e111cf2c26691ed5b28d284d16c0398e00d06`. Read-only comparison found
remote main at `934d2bd29343e594c1de1c9758e59f6865e1b5a0`, ahead by one commit
changing only `scripts/day0-onboarding-closure-acceptance.mjs`; it was not merged
or modified. Stage the separate layers only in a separately authorized clean
integration checkout, preserving that remote change. No commit/push/PR/deployment
is part of this implementation.


## PR 03 runtime readiness — 13 October 2026 (Asia/Tashkent)

**Native runtime acceptance: BLOCKED on both platforms.** Source/local regression
and fixture preparation are complete; no native UI test is accepted. No parity
row is promoted by this preflight. PR 01/PR 02 native storage/context acceptance
and operational release acceptance remain open.

| Environment / validation layer | Actual evidence |
| --- | --- |
| Host | macOS 26.5.2 (25F84), arm64 |
| Xcode | Only `/Library/Developer/CommandLineTools`; `xcodebuild -version` exit 1; no full Xcode found |
| iOS runtime | `xcrun simctl list --json` exit 72; no simulator runtime available |
| Android | SDK/default paths and AVD absent; `adb`/`emulator` not found |
| Java / Gradle | Java launcher has no JRE/JDK (exit 1); no Gradle executable |
| Expo configuration | SDK 54, app 0.1.0, `uz.paypoq.mobile`, configured native build 1; not an executed binary |
| EAS / development client | EAS CLI absent; profile `developmentClient:false`; `expo-dev-client` absent; no cloud/local native build invoked |
| API connectivity | Owned APIs bound to loopback; host readiness checked. Native reachability / physical-device HTTPS NOT TESTED |
| Native compilation | BLOCKED |
| Simulator/emulator launch and UI | BLOCKED |
| Physical execution / signed release builds | NOT TESTED |

Expo's versioned [SDK reference](https://docs.expo.dev/versions/v54.0.0/) records
SDK 54 with React Native 0.81 / React 19.1 and native build requirements. The
[Expo Go version guidance](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/)
explains matching an older SDK host; Go sandbox evidence must be recorded
separately from an app-specific binary. No broad system installation, EAS build,
publication, deployment, new development-client dependency or SDK-major upgrade
was performed.

The compatibility command still failed before changes (exit 1), recommending
Expo 54.0.37 and Constants 18.0.14. The narrow patch changes only those two direct
ranges and their required SDK 54 graph. It preserves React/RN, other importers,
existing dev dependencies, prior shared-package links and PR 02 test renderer.
Initial autolinking warned about transitive Constants 18.0.13 alongside direct
18.0.14; compatible transitive references now resolve 18.0.14 too. Autolinking
then exits 0 without duplicates. PNPM 11's optimistic repeat-install initially
skipped graph-only relinking; a frozen offline install with
`--optimistic-repeat-install=false` applied the inspected lock. No permanent
package-manager option changed and no unrelated lock resolutions were reset.

All following regression gates ran on Node **22.23.3**, pnpm **11.7.0**; the
host's default Node 24.18.0 was not replaced:

| Exact gate | Final exit | Evidence |
| --- | ---: | --- |
| `pnpm --filter @paypoq/mobile deps:check` | 0 | Actual command: dependencies up to date |
| Native module autolinking `verify --project-root apps/mobile --platform both` | 0 | No duplicate installations |
| `pnpm test:shared-contracts` | 0 | 14 checks |
| `pnpm mobile:test` | 0 | 79: 15 existing, 36 PR 01, 28 PR 02 |
| `pnpm mobile:typecheck` / `pnpm mobile:lint` | 0 / 0 | Final compatible dependency graph |
| API typecheck / build | 0 / 0 | No API source change |
| Web typecheck / lint / build | 0 / 0 / 0 | Normal production build restored |
| Web auth proxy path / forwarding | 0 / 0 | 35 / 13 checks |
| `node scripts/native-session-acceptance.mjs` | 0 | 15 API + built-Web Chromium/WebKit checks; no native UI |
| `node scripts/native-context-api-acceptance.mjs` | 0 | 11 real API/context/RBAC checks; native hosts/storage mocked |
| Existing Wave 1 API suite on owned isolated API | 0 | 24 scenarios; 175 role/read checks, 111 denied writes, 51 endpoints |
| Prepared native fixture setup/cleanup | 0 twice | A=5/B=20 kg, ready machine/spec, owned/foreign mechanic tasks |
| `pnpm test:prod-hardening` | 0 | 70/70 checks |
| Android / iOS Metro export | 0 / 0 | Bundles only; not native compilation |
| Controlled proxy tool smoke | 0 | Three API-only forwarding/503 checks |

Wave 1 API evidence exercises run/intake idempotency, stage movement/activity,
shift handover/approval denial, stock receipt/correction/history, inspection/
recheck/task workflows. Those actions were API calls, not native UI interactions.
No runtime product defect was demonstrated, so no speculative screen, permission
or business-rule fix was made. Dependency and private fixture-harness failures
were recorded and corrected without weakening assertions. Prepared fixture
cleanup now completes nonterminal tasks/runs through supported endpoints,
suspends tenants and drops owned databases; shared demo data is not used.

**Reproducible blocked execution procedure**

1. Use full Xcode with an installed supported iOS simulator, or Android SDK /
   platform-tools / emulator / AVD and Java, installed through a separately
   authorized system setup. Record actual device model/OS and binary build.
2. Build the fingerprinted current source in an isolated mirror, preserving
   this dirty checkout. `expo run:ios` / `expo run:android` can generate native
   directories; they were not run here. The existing EAS profile is not an
   installed runtime. See [app-specific builds](https://docs.expo.dev/develop/development-builds/introduction/).
3. Prepare an owned isolated database/API and MULTI A/B factories with authorized
   accounts, DAY/NIGHT shifts, variant, stage worker/operator, two distinct
   Mechanics, assigned machine, piece rates, active metric and inspection slots.
   Use supported provisioning endpoints as in `scripts/mobile-wave1-api-acceptance.mjs`
   and `scripts/native-context-api-acceptance.mjs`. For MULTI user creation supply
   the authorized factory ID explicitly; obtain each user's ID from `/auth/me`
   (the organization list intentionally excludes Owner). Start material stock
   at A=5/B=20 kg and preserve public fixture IDs/expected values separately from
   private credentials. Leave production run creation for actual native UI taps.
4. For local development the iOS simulator uses host loopback; Android uses
   `10.0.2.2`. Verify reachability on the actual runtime. No physical/release
   HTTPS endpoint is verified: keep that case BLOCKED without one. Do not expose
   API bindings on LAN, widen trusted proxies, or bypass production TLS.
5. Use a controlled owned loopback fault proxy for delayed/503/interrupted
   responses. Hold the real response after backend completion, switch factory,
   then release; independently inspect A/B stock and movement IDs. Use existing
   `JWT_ACCESS_TTL_SECONDS` only in the disposable API to shorten expiration.
   Terminal refresh revocation must use supported logout/suspension rather than
   direct DB writes. Do not assume password reset revokes refresh sessions.
6. Execute every group below on both OSes with real native fields/taps, genuine
   SecureStore and independent API before/after verification. Save platform/OS,
   simulator vs hardware, app binary version/build, working-tree fingerprint,
   backend identity, role/factory, steps, expected/actual result, verdict and
   sanitized evidence path. Unavailable values stay explicit, never invented.
7. Close owned runs/tasks via supported endpoints and suspend each tenant. Drop
   only owned disposable databases, remove private fixture credentials and stop
   test processes. Repeat changed workflows with clean fixtures.

| Native acceptance group | Required cases | Current result on iOS / Android |
| --- | --- | --- |
| PR 01 session | Login/navigation, expiry/rotation, background, terminate/cold start, network/503 recovery, revoked refresh, logout during refresh, offline logout/restart, account switch pending read, lock/reboot storage | BLOCKED / BLOCKED; no actual SecureStore execution |
| PR 02 context | Authorized A/B selection, restart, access removal, tabs, unsaved form, open confirmation, pending read/write, A→401→refresh→B, A→B→A, new user, background access, deep links/stale params | BLOCKED / BLOCKED |
| Production | Shift Receiver run/intake, stock/activity effects, next-stage movement, extra activity, run closure/handoff, shift submit, Manager accept, denied approval | BLOCKED / BLOCKED |
| Warehouse | A/B reads, material quantity/unit/factory, receipt, confirmed correction/history, invalid inputs, rapid double tap, denied writes and B unchanged | BLOCKED / BLOCKED |
| Mechanic | Own/foreign tasks, start/complete, rounds, measurements, quality issue/recheck, permission denial, interrupted/stale navigation | BLOCKED / BLOCKED |
| Ambiguous responses | Committed response loss, duplicate tap, network/503, stale conflict, inspected retry, same-key intake replay/new attempt, spec create then activation failure | BLOCKED / BLOCKED |
| Native UX | Small screens/safe areas, keyboard visibility/dismissal, scroll/pinned action, modal, Android Back, deep denial, loading/error/empty/success, text scale, VoiceOver/TalkBack, resume | BLOCKED / BLOCKED |

The engineering evidence includes 66 scenarios per platform (132 explicit
BLOCKED records), a platform checklist, tested API fixture preparation/cleanup
and controlled proxy tool smoke. Held/drop/revoke proxy modes have not been
exercised through native UI. Physical lock/reboot and accessibility capabilities
require separate hardware/runtime evidence. The SDK 54 [SecureStore reference](https://docs.expo.dev/versions/v54.0.0/sdk/securestore/)
describes platform persistence differences; iOS uninstall is not durable logout
proof.

Strict verdict: **PR 01/PR 02 source + non-device regression complete;
PR 03 native acceptance NOT ACHIEVED; simulator/emulator and physical devices
NOT ACCEPTED; production readiness NOT established.** No full regression or CI
claim. Dependency/readiness changes are a separate snapshot-relative PR 03
layer; existing foundation/PR 01/PR 02 and raw index remain preserved. Future
integration must retain remote main's Day-0 change and review the four layers
in an independently authorized clean checkout. No commit/push/merge/deploy.

## Wave 2–4 API acceptance — 3 December 2026 (Asia/Tashkent)

`pnpm test:mobile-parity-api` (`scripts/mobile-parity-api-acceptance.mjs`) ran
against an owned API on a disposable database (migrations + empty seed),
twice in a row green, together with the Wave 1 suite on the same API.

| Check | Exit | Evidence |
| --- | ---: | --- |
| Mobile parity API suite | 0 | 16 scenarios; 189 role × read checks, 156 denied writes, 67/67 parity endpoints exercised |
| Mobile Wave 1 API suite (same API) | 0 | 24 scenarios |

Covered: active price applied by the API; exact payment allocation, reversal
and debt; delivery against finished stock and return; expense/advance
separation of duties (requester cannot approve or pay own; Owner override);
bonus/penalty; payroll create → calculate → approve → pay → close with the
shared `getPayrollPeriodActions` rule; supplier purchase, UUID-keyed idempotent
payment (replay returns the same payment, a different body is 409) and
correction request; employee create/edit/inactivate with account; attendance,
reports, audit; personal notifications; Telegram link codes.

Defects found and fixed in Mobile by this suite:

- Employee form let the user choose the compensation type; the API fixes it by
  work profile (Staff / Mechanic Master salaried, others piece-rate) and Web
  shows it disabled. Mobile now derives and displays it.
- Employee list offered an "all" filter, but `GET /employees` returns active
  employees only (as on Web). The dead filter was removed.

Fixed in the API afterwards (pre-existing, shared by Web and Mobile): the
operator-message translator turned service sentences into fake field errors
(`Allocation: qiymat noto‘g‘ri`) and mangled Uzbek text written without the ‘
apostrophe. `apps/api/src/common/i18n/operator-error-messages.ts` now keeps
Uzbek text, translates the English sales/finance/supplier/warehouse/session
messages (statuses and amount labels included) and only treats
`property must …` as a field error. `pnpm --filter @paypoq/api
test:operator-messages` (in CI) sweeps every exception message in the API
source; only platform-internal A2 reconciliation messages keep the 409 default.

Data hygiene: 6 disposable tenants suspended, the maintenance task completed,
the disposable database dropped. Not device or simulator proof.

## A0 authorization compatibility baseline (2026-10-29)

| Capability | Web | Native Mobile | Status / evidence boundary |
| --- | --- | --- | --- |
| CURRENT authorization/session/context | Existing runtime preserved | Existing runtime preserved; session/context regressions remain required | Offline regression and source fences; no live/native acceptance claim |
| A3 additive AccessV2, revision string and scope summary | Receives `/auth/me`; revision invalidates request/cache context | Receives `/auth/me`; revision enters session context identity | IMPLEMENTED as UX/cache hint; scoped policy is not authoritative |
| Server authorization revision invalidation | Pending requests abort and late responses are rejected after context refresh | Existing context/query fences include the server revision | IMPLEMENTED client boundary; a server revision change is learned at `/auth/me`/refresh, not pushed instantly |
| Scoped compensation projection | Shared tagged contract only | Shared tagged contract only | TARGET read model tested in disposable DB; current route responses unchanged |
| Custom roles and scoped route enforcement | NOT IMPLEMENTED | NOT IMPLEMENTED | A4–A5 work; no new COMPLETE parity row |

See [A0 compatibility baseline](A0_COMPATIBILITY_BASELINE.md) for current role
exceptions, financial invariants, disclosure risks and DB evidence limitations.
Mobile employee self-service currently uses exactly one active EMPLOYEE
TelegramAccount link in the active factory; the resolver has no User.employeeId
fallback. TV credential status GET is permission/factory guarded; generation
and revocation additionally require Owner. These source corrections supersede
broader assumptions in the earlier architecture blueprint. Existing PR 03
native-runtime blockers above remain unchanged.
