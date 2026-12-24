# A1 authentication and permission provisioning

A1 removes authorization configuration writes from tenant login, refresh and
request-context resolution. Credential/session rotation, last-login timestamp
and security audit writes remain. The current code-owned permission catalogue
is version 1 (`PERMISSION_CATALOG_VERSION`). Existing persisted RolePermission
and UserRole rows remain authoritative; unknown catalogue keys do not become
effective grants. A missing/archived role yields no role authority. No AccessV2
runtime, custom role CRUD, scoped binding or schema migration is in A1.

## Mutation call graph

| Caller | Before A1 | After A1 |
| --- | --- | --- |
| `AuthService.login -> createSession -> buildRequestContext` | `ensureDefaultRolePermissions`: Permission/Role/RolePermission upserts once per process, reactivates archived defaults | Reads persisted user/roles/grants/factories only; retains lastLoginAt and refresh-session create |
| `AuthService.refresh -> buildRequestContext` | Same implicit upserts after refresh token rotation | Reads persisted authority only; retains single-use rotation/audit |
| `getContextFromAccessToken` | Read-only context | Read-only context; ignores unknown keys |
| `PlatformAdminService.createTenant` | Transaction creates tenant, templates, expense categories, factory | Same explicit atomic bootstrap; initial role helper is idempotent for an already provisioned tenant and never rewrites edited grants |
| `PlatformAdminService.createFactory` | Re-upserted defaults on an existing tenant | Factory provisioning only |
| `PlatformAdminService.createOwnerUser` | Re-upserted defaults, then assigned Owner | Requires existing active Owner role; assigns role and factory access without grant repair |
| `OrganizationService.createUser` / `EmployeeService` account | Assigned a configured active role | Unchanged; never syncs templates |
| `prisma/seed.ts` / demo seed | Explicit development seed writes | Unchanged; never an API image/startup path |
| `permission-catalog-sync.mjs` | Absent | Explicit operator-only global key sync; does not touch tenant role/grant/user rows |

The new-tenant bootstrap uses existing unique constraints for permission keys,
tenant role names and tenant-role-permission tuples in the same PostgreSQL
transaction as tenant creation. Repeating initial provisioning against a tenant
with any roles returns without writes. An Owner assignment with no recognized
grants is excluded from effective role names; platform Owner creation also
rejects an active Owner role with no recognized grants. A repeated *createTenant HTTP request*
can still create a separate tenant because the existing API has no idempotency
key or unique customer identity. Do not retry an ambiguous tenant-create
response before reading back the platform tenant list. A durable endpoint retry
contract needs a separate product/API decision.

Existing service methods still recognize the `Owner` role name for a few
privileged operations. An Owner with at least one recognized grant retains
those legacy exceptions even if the specific permission for an operation was
removed. Changing that contract belongs to the later authorization phase and
requires a separate compatibility decision; A1 closes the zero-grant case only.

## Catalogue and existing tenants

The catalogue is code-owned, but template updates apply only when creating a
new tenant. For a new key, bump `PERMISSION_CATALOG_VERSION`, review the A0
default-role fixture and decide whether each new-tenant role template receives
it. Existing tenant grants never receive it automatically. A catalogue-only
database sync is available after an API build:

```sh
pnpm --filter @paypoq/api catalog:sync
pnpm --filter @paypoq/api catalog:sync --apply --catalog-version=1
```

The first command is a read-only dry-run. Review its missing-key list and the
code version before the second command. The apply command inserts only missing
global Permission keys with unique-key conflict protection; it does not change
any RolePermission rows. A1 tested it against a disposable PostgreSQL database;
it was **not run against a real tenant or production database**.

For existing tenants, inspect actual Role, RolePermission, UserRole and
UserFactoryAccess rows through a separately authorized, tenant-scoped,
read-only preflight. Missing Owner/default roles and grants require an explicit
operator repair plan with reviewed before/after diff; authentication and factory
creation never repair them. There is no generic reconciliation writer in A1.
The A0 integration-preflight fixture specifies the evidence boundaries. Never
infer actual tenant grants from the default matrix.

## Review and rollout boundary

`pnpm test:a0` protects the revised current baseline; `pnpm test:a1` checks
real AuthService login, refresh, context resolution and PlatformAdminService
initial role helper with closed DB doubles. Source fences were updated only for
the three reviewed API files: role-permissions, auth and platform-admin.
Offline doubles do not prove PostgreSQL rollback, concurrent onboarding or
live tenant grant compatibility. A dedicated, temporary PostgreSQL 17
container was therefore created for A1 acceptance: all 18 migrations applied;
eight live checks passed for initial roles/grants, Owner/factory access,
revocation across login/refresh/new service, rollback, parallel provisioning
and archived Owner. The explicit catalogue CLI also passed dry-run, apply,
repeat-apply and version-rejection checks against a second disposable database.
The production-hardening suite passed 70/70 using that isolated container.
The container was removed after acceptance. Actual existing tenant grants,
hosted CI, full browser and production acceptance remain NOT RUN.

Before any deployment, collect real tenant-grant preflight, back up the database
and follow the release runbook. An old binary can restore archived roles
or revoked grants on login/refresh. Once tenant-edited grants are authoritative,
do not roll back to that binary; use a compatible forward fix. No production
deployment was performed in A1.
