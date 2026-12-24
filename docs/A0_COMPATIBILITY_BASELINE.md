# A0 executable compatibility baseline

A0 freezes current source behavior before authorization/routing migrations. It
adds offline tests, reviewed fixtures and type-only target contracts. It does
not activate permissions, revision invalidation, custom roles or product routes.
The baseline includes existing uncommitted Web/Native changes; HEAD alone is
not its identity. No database, seed, migration or backfill is part of this gate.

## Run and review

Use Node 22.x and pinned pnpm 11.7.0 with dependencies already installed:

```sh
pnpm test:a0
pnpm test:a0:types
pnpm test:shared-contracts
pnpm mobile:test
```

`packages/shared/scripts/a0/run.mjs` uses Node's existing test runner. The
source loader executes actual service methods against strict transaction/query
doubles, actual Nest exceptions/Reflector, JWT and Prisma Decimal primitives.
It never imports the Prisma adapter, generated Prisma client, API bootstrap or
dotenv. Unexpected queries/imports throw. Fixtures use fake tenant/factory
identities and no persistent lifecycle. Double rollback is not PostgreSQL proof.

CI runs A0 before Prisma generation/migrations in `build-and-smoke`; its existing
later database jobs are separate checks, not dependencies of the A0 gate. The
client type witnesses also run in existing Web build/Mobile typecheck steps.

`inspect.mjs` prints candidate source inventory to stdout only. Review fixture
changes manually alongside source/behavior diffs; never pipe it into reviewed
fixtures or auto-refresh fixtures in CI. Counts below describe this snapshot,
not hardcoded acceptance thresholds. Negative controls exercise the same
inventory validator and reject new/unreviewed endpoints and changed metadata.

## Endpoint boundary contract

The reviewed snapshot contains 211 routes, 26 controller classes across 22
files. Every route has one CURRENT boundary, complete class/method decorator
metadata, independent effective `all`/`any`, guard list, handler hash/service
calls, service/object predicates and TARGET operation/grant mapping. A null
target grant means an explicit non-grant boundary, not a public endpoint.

Discovery walks every API TypeScript source file and handles multiple classes,
import aliases, route arrays/constants and Nest HTTP verbs. Inherited, nested,
dynamic, host/version routing and RequestMapping forms are explicitly rejected
until scanner support and fixtures are reviewed. This is a source inventory,
not a running Nest route-table or middleware integration test.

Boundaries are TENANT_PERMISSION, TENANT_SERVICE, SESSION_SELF, OWNER,
PRIVILEGED_TENANT, PLATFORM, BOT, TV, AUTHENTICATION and PUBLIC_HEALTH. There
are 56 routes without permission metadata; this is **not** a public-route count.
PermissionGuard alone allows absent metadata, even without request context;
other guards and service predicates still apply. Only the two health endpoints
are classified PUBLIC_HEALTH. Tenant Owner and PlatformAdmin tokens/authority
are separate. Bot key and factory TV credential are distinct boundaries.

## Compatibility and evidence

| Contract | CURRENT | TARGET / migration difference | Evidence |
| --- | --- | --- | --- |
| Role defaults | Eight named templates; not tenant DB grants | Owner-defined roles and scoped bindings | Guard matrix plus actual default catalogue; live rows REQUIRES_DB_EVIDENCE |
| Auth context | Fresh DB permission union across accessible factories | Object-bound scoped grants | Actual AuthService with synthetic DB rows |
| Auth self-heal | A1 now reads persisted grants only; legacy login/refresh upserts were removed | Explicit new-tenant provisioning only | Actual auth/session tests; migration recorded in `A1_AUTH_PROVISIONING.md` |
| Mechanic + other role | Assigned-task filter and named-role UI/service veto remain | INTENTIONAL_CHANGE: positive merge needs non-widening review | Shared pilot rules and actual MachineService |
| Mechanic Master | Template exists, no operational pilot area | Product scope still unresolved | No activation added |
| Tenant administration | Named Owner/Manager checks; password reset variants differ in factory scope | Capability migration preserves explicit boundaries | Actual organization/auth predicates |
| Self service | Mobile requires exactly one active EMPLOYEE TelegramAccount in active factory | Explicit SELF eligibility; PD03 open | Actual link resolver; no User.employeeId fallback in this resolver |
| TV credentials | GET status requires dashboard.view and factory; generate/revoke additionally require Owner | Any broader Owner-only status policy is a future reviewed tightening | Actual credential service and TV guard |
| FIN-01 | Requester cannot approve/pay own expense/advance, except audited Owner override | Preserve until separately approved | Actual public service methods and audit/history assertions |
| FIN-02 / PD01 | Same actor may approve and pay another requester's item | Universal two-person rule UNKNOWN | Current positive and denial cases; no invented rule |
| FIN-03 | Decimal calculations, rate snapshots, final floor zero, revisions, status guards, allocation debt and historical order price | Preserve | Actual calculation/creation/read methods with strict doubles |
| Disclosure | View permission often also discloses monetary data | Independent action, row scope and field groups; hidden has no 0/null payload | Current exposure tests and TARGET tagged types |
| Revision | Existing client session/context generation | Server authorizationRevision invalidation in A3 | Type-only string contract; no server implementation |

All five evidence labels are explicit in `fixtures/compatibility.json`: CURRENT,
TARGET, INTENTIONAL_CHANGE, UNKNOWN and REQUIRES_DB_EVIDENCE. The proposed
catalogue is TARGET vocabulary, never the authority for current tenant grants.

## Disclosure review envelope

`fixtures/disclosure.json` names quantity/compensation, employee agreement,
machine rates/assignments, payroll, sales, supplier amounts, dashboard/reports,
audit, recovery, Telegram/self-service, production runs/intake/replay/lookups
and summaries. Full API `.types.ts` declarations are reviewed field allowlists,
including nested fields. Inline broad Prisma responses have explicit model
scalar allowlists. A conservative canonical AST fence covers every API source,
selected client authorization/context surfaces and the unchanged Prisma schema.
New/changed helpers, DTOs, inline projections and model fields require review.

Known CURRENT exposure is deliberately preserved: production activity rate
snapshots; run/machine nested shift premium; production summary worker amount;
employee agreement; finance/sales values; audit raw before/after/metadata;
recovery supplier amount encoded as text; intake replay activity amounts.
Lookup and summary paths require the same future scope/disclosure policy as
detail paths. Audit JSON is inherently unbounded historical data: AST/type
allowlists do not prove arbitrary stored payloads safe. A3 projection design
and A4 activation must address this explicitly, including linked self-service.

The type-only `SensitiveFieldGroup<T>` forbids hidden numeric zero/null and
separates visibility from value. Visible monetary values remain decimal strings.
There is no production serializer, policy engine or redaction in A0.

## Financial boundaries

Tests cover expense/advance request, approval, rejection, payment and expense
cancellation transitions; requester denials; Owner audit override; approval/pay
by the same other actor; payroll piece-rate/salary agreement math, zero floor,
recalculation revision/approval invalidation, stale approval, paid/closed guards,
explicit close confirmation; supplier/client allocation queries; persisted
order prices after catalogue change; and manual activity base/NIGHT snapshot
without inventory mutation. They assert transaction/audit call placement.

No offline double establishes DB row locks, concurrent compare-and-swap,
constraints or real rollback. Existing live payroll/supplier integrity scripts
are intentionally NOT RUN in A0. `fixtures/integration-preflight.json` records
an unexecuted, connection-free integration plan and tenant-parameterized SELECT
templates for later separately authorized isolated DB work.

## Product decisions and next phase

| Decision | Decision owner | Required before |
| --- | --- | --- |
| PD01 universal approver/payer split and Owner exception | Product owner + client finance lead (named person pending) | A4 financial activation |
| PD03 own wage entitlement versus complete wage hiding | Product owner + factory owner (named person pending) | A3 contract sign-off / A4 disclosure activation |
| PD04 exact sensitive monetary groups, required write inputs | Product owner + finance lead; security engineer reviews | A3 projection contracts |
| PD16 mixed-role veto removal and positive merge | Affected tenant owner; engineering supplies operation/row/field diff | A4 affected-user activation |

These are unresolved decisions, not assumed approvals. A0's compatibility
envelope was used for the A1 change documented in `A1_AUTH_PROVISIONING.md`.
The three changed API source hashes and the auth self-heal compatibility row
were reviewed as an intentional delta. Actual tenant grant
inventory and disposable-DB concurrency/rollback evidence remain prerequisites
for migration/cutover acceptance; offline A0 green cannot authorize rollout.

Web and Native compile against TARGET types without changing current
AuthContext, transport, request cancellation, generation or cache behavior.
No parity row becomes COMPLETE merely because a target type exists. Native
simulator/emulator/hardware and browser/live API acceptance are separate.
