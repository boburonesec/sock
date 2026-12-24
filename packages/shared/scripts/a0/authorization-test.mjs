import assert from "node:assert/strict";
import test from "node:test";
import { resolveAreaAccess, canUseEndpoint } from "../../src/index.ts";
import { fixture } from "./source.mjs";
import { context, jwt, loadService, plain, strictDb, Reflector } from "./runtime.mjs";

const { PermissionGuard } = loadService("apps/api/src/modules/identity/authorization/permission.guard.ts");
const { AuthService } = loadService("apps/api/src/modules/identity/auth/auth.service.ts");
const { OrganizationService } = loadService("apps/api/src/modules/organization/organization.service.ts");
const { MachineService } = loadService("apps/api/src/modules/machine/machine.service.ts");
const { MobileEmployeeService } = loadService("apps/api/src/modules/mobile/mobile-employee.service.ts");
const defaults = fixture("default-roles");

function guard(all, any, permissions, withContext = true) {
  const reflector = { getAllAndOverride(key) { return key.endsWith("required-any-permissions") ? any : all; } };
  const instance = new PermissionGuard(reflector);
  const request = withContext ? { requestContext: context([], { permissions }) } : {};
  return instance.canActivate({ getHandler: () => null, getClass: () => null,
    switchToHttp: () => ({ getRequest: () => request }) });
}
const forbidden = (error) => error.getStatus?.() === 403;

test("CURRENT default role catalogue is a template, not evidence of actual tenant grant rows", () => {
  const actual = loadService("apps/api/src/common/role-permissions.ts");
  assert.deepEqual(plain(actual.ROLE_PERMISSIONS), defaults.roles);
  assert.deepEqual(plain(actual.PERMISSION_DEFINITIONS), defaults.permissions);
  assert.equal(defaults.authority, "DEFAULT_TEMPLATE_ONLY_NOT_ACTUAL_TENANT_GRANTS");
  assert.equal(actual.PERMISSION_CATALOG_VERSION, defaults.catalogueVersion);
});

for (const [role, permissions] of Object.entries(defaults.roles)) {
  test(`CURRENT PermissionGuard matrix for default template ${role}`, () => {
    for (const route of fixture("endpoints").filter((r) => r.guards.includes("PermissionGuard"))) {
      const expected = route.effectiveAll.every((p) => permissions.includes(p)) &&
        (route.effectiveAny.length === 0 || route.effectiveAny.some((p) => permissions.includes(p)));
      if (expected) assert.equal(guard(route.effectiveAll, route.effectiveAny, permissions), true, `${role}: ${route.path}`);
      else assert.throws(() => guard(route.effectiveAll, route.effectiveAny, permissions), forbidden, `${role}: ${route.path}`);
    }
  });
}

test("CURRENT guard requires all plus any, but absent metadata allows even without context", () => {
  assert.equal(guard([], [], [], false), true);
  assert.throws(() => guard(["p"], [], [], false), forbidden);
  assert.equal(guard(["p"], ["q", "r"], ["p", "r"]), true);
  assert.throws(() => guard(["p"], ["q"], ["p"]), forbidden);
  assert.throws(() => guard(["p"], ["q"], ["q"]), forbidden);
});

test("CURRENT actual Nest Reflector independently overrides all/any method metadata", () => {
  const { RequirePermissions } = loadService("apps/api/src/modules/identity/authorization/require-permissions.decorator.ts");
  const { RequireAnyPermissions } = loadService("apps/api/src/modules/identity/authorization/require-any-permissions.decorator.ts");
  class Controller { handler() {} }
  RequirePermissions("class.all")(Controller);
  RequireAnyPermissions("class.any")(Controller);
  RequirePermissions("method.all")(Controller.prototype, "handler", Object.getOwnPropertyDescriptor(Controller.prototype, "handler"));
  const instance = new PermissionGuard(new Reflector());
  const execution = (permissions) => ({ getHandler: () => Controller.prototype.handler, getClass: () => Controller,
    switchToHttp: () => ({ getRequest: () => ({ requestContext: context([], { permissions }) }) }) });
  assert.equal(instance.canActivate(execution(["method.all", "class.any"])), true);
  assert.throws(() => instance.canActivate(execution(["class.all", "class.any"])), forbidden);
  assert.throws(() => instance.canActivate(execution(["method.all"])), forbidden);
});

test("CURRENT pilot name restriction: custom role and Mechanic Master remain out of scope", () => {
  assert.equal(resolveAreaAccess("production", ["production.view"], ["Shift Receiver"]).allowed, true);
  for (const name of ["Ishlab chiqarish va ombor nazoratchisi", "Mechanic Master"]) {
    assert.equal(resolveAreaAccess("production", ["production.view"], [name]).allowed, false);
  }
  assert.equal(resolveAreaAccess("production", ["production.view"], ["Mechanic", "Shift Receiver"]).allowed, true);
  assert.equal(canUseEndpoint("machinesCreateTask", ["maintenance.write"], ["Mechanic", "Manager"]), false,
    "CURRENT Mechanic UI veto survives another granting role; target positive merge is INTENTIONAL_CHANGE");
});

function authFixture(roleNames, permissionsByRole) {
  let calls = 0;
  const profile = { id: "user", tenantId: "tenant-a", status: "ACTIVE", deletedAt: null,
    tenant: { status: "ACTIVE", branchMode: "MULTI", deletedAt: null },
    roles: roleNames.map((name) => ({ role: { name, permissions: permissionsByRole[name].map((key) => ({ permission: { key } })) } })),
    factoryAccesses: [{ factoryId: "factory-a" }, { factoryId: "factory-b" }] };
  const db = strictDb({ user: strictDb({ findUnique: async () => { calls++; return profile; } }) });
  const secret = "a0-offline-tenant-fixture-signing-key";
  const service = new AuthService(db, { get: (key, fallback) => key === "auth.jwtAccessSecret" ? secret : fallback }, {});
  const token = jwt.sign({ tenantId: "tenant-a", exp: 4102444800 }, secret, { subject: "user" });
  return { service, profile, token, calls: () => calls };
}

test("CURRENT auth reads only known persisted grants each request; unions roles across accessible factories", async () => {
  const f = authFixture(["database-role", "second"], { "database-role": ["database.only", "production.write"], second: ["sales.view", "production.write"] });
  const a = await f.service.getContextFromAccessToken(f.token, "factory-a");
  const b = await f.service.getContextFromAccessToken(f.token, "factory-b");
  assert.deepEqual(plain(a.permissions), ["production.write", "sales.view"]);
  assert.deepEqual(plain(a.permissions), plain(b.permissions));
  assert.equal(a.activeFactoryId, "factory-a"); assert.equal(b.activeFactoryId, "factory-b");
  assert.equal(f.calls(), 2);
  f.profile.roles[0].role.permissions = [];
  const fresh = await f.service.getContextFromAccessToken(f.token, "factory-a");
  assert.deepEqual(plain(fresh.permissions), ["production.write", "sales.view"]);
  await assert.rejects(() => f.service.getContextFromAccessToken(f.token, "foreign-factory"), forbidden);
  f.profile.status = "INACTIVE";
  await assert.rejects(() => f.service.getContextFromAccessToken(f.token, "factory-a"), (e) => e.getStatus?.() === 401);
});

test("CURRENT A1 auth contains no implicit grant provisioning helper", () => {
  assert.equal(typeof AuthService.prototype.ensureDefaultRolePermissions, "undefined");
});

test("CURRENT Owner/Manager organization gates and password-reset variants differ", async () => {
  const org = new OrganizationService(strictDb({}), {});
  assert.doesNotThrow(() => org.assertOrganizationReader(context(["Manager"])));
  assert.throws(() => org.assertOwner(context(["Manager"])), forbidden);
  assert.doesNotThrow(() => org.assertOwner(context(["Owner"])));
  assert.throws(() => org.assertOrganizationReader(context(["custom"], { permissions: defaults.permissions })), forbidden);
  const f = authFixture([], {});
  await f.service.assertCanChangeUserPassword(context(["Manager"], { accessibleFactoryIds: ["factory-a", "factory-b"] }), "other", [{ factoryId: "factory-b" }]);
  await assert.rejects(() => org.assertCanManageUser(context(["Manager"]), { id: "other", factoryAccesses: [{ factoryId: "factory-b" }] }), forbidden);
  await f.service.assertCanChangeUserPassword(context(["Seller"]), "actor", []);
});

test("CURRENT Mechanic assigned filter also restricts mixed-role user", async () => {
  let where;
  const machine = new MachineService(strictDb({ maintenanceTask: strictDb({ findMany: async (args) => { where = args.where; return []; } }) }), {}, {});
  await machine.listTasks(context(["Mechanic", "Manager"]));
  assert.deepEqual(plain(where), { tenantId: "tenant-a", factoryId: "factory-a", assignee: { user: { id: "actor" } } });
  await machine.listTasks(context(["Manager"]));
  assert.deepEqual(plain(where), { tenantId: "tenant-a", factoryId: "factory-a" });
  await assert.rejects(() => machine.createTask(context(["Mechanic", "Manager"]), {}), forbidden);
});

test("CURRENT Mobile self-service requires exactly one active EMPLOYEE Telegram link", async () => {
  let links = []; let where;
  const service = new MobileEmployeeService(strictDb({ telegramAccount: strictDb({ findMany: async (args) => { where = args.where; return links; } }) }));
  await assert.rejects(() => service.resolveEmployeeLink(context()), forbidden);
  links = [{ employeeId: "e1", employee: { id: "e1", tenantId: "tenant-a", factoryId: "factory-a" } }];
  assert.deepEqual(plain(await service.resolveEmployeeLink(context())), { employeeId: "e1", tenantId: "tenant-a", factoryId: "factory-a" });
  assert.equal(where.employee.factoryId, "factory-a"); assert.equal(where.userId, "actor");
  assert.equal(where.employee.status, "ACTIVE"); assert.equal(where.employee.deletedAt, null);
  assert.equal(where.type, "EMPLOYEE");
  links.push(links[0]); await assert.rejects(() => service.resolveEmployeeLink(context()), forbidden);
});

test("CURRENT bot service key is independent of tenant role grants", () => {
  const { BotInternalApiKeyGuard } = loadService("apps/api/src/modules/telegram/bot-internal-api-key.guard.ts");
  const bot = new BotInternalApiKeyGuard({ getOrThrow: () => "a0-bot-key" });
  const execution = (key) => ({ switchToHttp: () => ({ getRequest: () => ({ header: () => key, requestContext: context(["Owner"]) }) }) });
  assert.equal(bot.canActivate(execution("a0-bot-key")), true);
  for (const key of [undefined, "", "wrong", "a0-bot-kez"]) assert.throws(() => bot.canActivate(execution(key)), (e) => e.getStatus?.() === 401);
});

test("CURRENT TV guard binds token to resolved factory and fails closed on ambiguous legacy context", async () => {
  const { FactoryTvAccessGuard } = loadService("apps/api/src/modules/dashboard/factory-tv-access.guard.ts");
  const tv = new FactoryTvAccessGuard({ get: () => "legacy-token" },
    { resolveByToken: async (token) => token === "factory-token" ? { tenantId: "tenant-a", factoryId: "factory-b" } : null },
    { getFactoryContext: async () => { throw new Error("ambiguous legacy context"); } });
  const request = { headers: { "x-factory-tv-token": "factory-token" } };
  const execution = (req) => ({ switchToHttp: () => ({ getRequest: () => req }) });
  assert.equal(await tv.canActivate(execution(request)), true);
  assert.deepEqual(plain(request.factoryTvContext), { tenantId: "tenant-a", factoryId: "factory-b" });
  await assert.rejects(() => tv.canActivate(execution({ headers: {} })), (e) => e.getStatus?.() === 401);
  await assert.rejects(() => tv.canActivate(execution({ headers: { "x-factory-tv-token": "wrong" } })), (e) => e.getStatus?.() === 401);
  await assert.rejects(() => tv.canActivate(execution({ headers: { "x-factory-tv-token": "legacy-token" } })), /ambiguous legacy context/);
});

test("CURRENT TV credential GET is not Owner-only; create/revoke are", async () => {
  const { FactoryTvCredentialService } = loadService("apps/api/src/modules/dashboard/factory-tv-credential.service.ts");
  const service = new FactoryTvCredentialService(strictDb({ factoryTvCredential: strictDb({ findFirst: async () => null }) }));
  assert.equal((await service.getStatus(context(["Manager"]))).hasActiveCredential, false);
  await assert.rejects(() => service.generate(context(["Manager"])), forbidden);
  await assert.rejects(() => service.revoke(context(["Manager"])), forbidden);
});

test("CURRENT tenant Owner is not PlatformAdmin: separate token type and signing context", () => {
  const { PlatformAuthService } = loadService("apps/api/src/modules/identity/platform-auth/platform-auth.service.ts");
  const platform = new PlatformAuthService({}, { get: (key, fallback) => key === "platformAuth.jwtAccessSecret" ? "a0-platform-signing-key" : fallback }, {});
  const tenant = authFixture(["Owner"], { Owner: defaults.permissions });
  assert.throws(() => platform.verifyAccessToken(tenant.token), (e) => e.getStatus?.() === 401);
  const token = jwt.sign({ type: "platform", exp: 4102444800 }, "a0-platform-signing-key", { subject: "platform" });
  assert.equal(platform.verifyAccessToken(token).type, "platform");
  const wrongType = jwt.sign({ type: "tenant", exp: 4102444800 }, "a0-platform-signing-key", { subject: "platform" });
  assert.throws(() => platform.verifyAccessToken(wrongType), (e) => e.getStatus?.() === 401);
});
