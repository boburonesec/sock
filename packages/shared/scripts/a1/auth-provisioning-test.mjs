import assert from 'node:assert/strict';
import test from 'node:test';
import { read, fixture } from '../a0/source.mjs';
import { context, jwt, loadService, plain, strictDb } from '../a0/runtime.mjs';

const { AuthService } = loadService('apps/api/src/modules/identity/auth/auth.service.ts', {
  argon2: { verify: async () => true },
});
const { PlatformAdminService } = loadService('apps/api/src/modules/platform-admin/platform-admin.service.ts', {
  argon2: { hash: async () => 'a0-a1-offline-hash' },
});
const defaults = fixture('default-roles');
const secret = 'a1-offline-tenant-secret';

function authState() {
  const grants = new Set(['production.view', 'sales.view']);
  let roleName = 'Manager', archived = false, userActive = true, reads = 0, logoutCalls = 0;
  const getUser = () => ({ id: 'user', tenantId: 'tenant-a', status: userActive ? 'ACTIVE' : 'INACTIVE', deletedAt: null,
    tenant: { status: 'ACTIVE', branchMode: 'MULTI', deletedAt: null,
      authorizationMode: 'LEGACY', authorizationRevision: 0n },
    roles: archived ? [] : [{ scopeKind: 'LEGACY_FACTORIES', factoryId: null,
      stageScopes: [], warehouseScopes: [], role: { id: 'role-1', name: roleName,
        permissions: [...grants].map((key) => ({ scopeMode: 'FACTORY_ALL', permission: { key } })) } }],
    factoryAccesses: [{ factoryId: 'factory-a', factory: { id: 'factory-a', name: 'Factory A' } },
      { factoryId: 'factory-b', factory: { id: 'factory-b', name: 'Factory B' } }] });
  let revoked = false;
  const refreshRow = { id: 'refresh-1', tenantId: 'tenant-a', userId: 'user', revokedAt: null,
    expiresAt: new Date('2099-01-01T00:00:00Z') };
  const tx = strictDb({ refreshSession: strictDb({
    updateMany: async () => revoked ? { count: 0 } : (revoked = true, { count: 1 }),
    create: async () => ({}),
  }) });
  const db = strictDb({
    user: strictDb({
      findUnique: async () => { reads++; return getUser(); },
      findMany: async () => [{ ...getUser(), credential: { passwordHash: 'offline-hash' }, email: 'a@example.test' }],
      update: async () => ({}),
    }),
    refreshSession: strictDb({
      create: async () => ({}),
      findUnique: async () => ({ ...refreshRow, user: getUser() }),
      updateMany: async () => { logoutCalls++; return { count: 1 }; },
    }),
    $transaction: async (fn) => fn(tx),
  });
  const service = new AuthService(db, { get: (key, fallback) => key === 'auth.jwtAccessSecret' ? secret : fallback },
    { consume: () => ({ allowed: true }), reset: () => {} });
  const token = jwt.sign({ tenantId: 'tenant-a', exp: 4102444800 }, secret, { subject: 'user' });
  return { db, service, token, grants, setName: (name) => { roleName = name; }, archive: () => { archived = true; },
    deactivate: () => { userActive = false; }, reads: () => reads, logoutCalls: () => logoutCalls };
}

test('AUTH-A1-01/02/04/08/11/12: persisted revocation, archive, rename and unknown key survive new service', async () => {
  const state = authState();
  const first = await state.service.getContextFromAccessToken(state.token, 'factory-a');
  assert.deepEqual(plain(first.permissions), ['production.view', 'sales.view']);
  state.grants.delete('sales.view'); state.grants.add('unknown.future');
  const after = await state.service.getContextFromAccessToken(state.token, 'factory-b');
  assert.deepEqual(plain(after.permissions), ['production.view']);
  state.setName('Renamed Manager');
  assert.deepEqual(plain((await state.service.getContextFromAccessToken(state.token)).roles), ['Renamed Manager']);
  state.archive();
  assert.deepEqual(plain((await state.service.getContextFromAccessToken(state.token)).permissions), []);
  const fresh = new AuthService(state.db, { get: (key, fallback) => key === 'auth.jwtAccessSecret' ? secret : fallback }, {});
  assert.deepEqual(plain((await fresh.getContextFromAccessToken(state.token)).roles), []);
  await assert.rejects(() => fresh.getContextFromAccessToken(state.token, 'foreign'), (error) => error.getStatus?.() === 403);
  state.deactivate();
  await assert.rejects(() => fresh.getContextFromAccessToken(state.token), (error) => error.getStatus?.() === 401);
});

test('AUTH-A1-08: Owner with missing/unknown grants loses named-role authority', async () => {
  const grants = new Set(['unknown.future']);
  const user = { id: 'owner', tenantId: 'tenant-a', status: 'ACTIVE', deletedAt: null,
    tenant: { status: 'ACTIVE', branchMode: 'SINGLE', deletedAt: null },
    roles: [{ role: { name: 'Owner', permissions: [...grants].map((key) => ({ permission: { key } })) } }],
    factoryAccesses: [{ factoryId: 'factory-a' }] };
  const db = strictDb({ user: strictDb({ findUnique: async () => user }) });
  const auth = new AuthService(db, { get: (key, fallback) => key === 'auth.jwtAccessSecret' ? secret : fallback }, {});
  const token = jwt.sign({ tenantId: 'tenant-a', exp: 4102444800 }, secret, { subject: 'owner' });
  let effective = await auth.getContextFromAccessToken(token);
  assert.deepEqual(plain(effective.roles), []); assert.deepEqual(plain(effective.permissions), []);
  grants.add('dashboard.view'); user.roles[0].role.permissions = [...grants].map((key) => ({ permission: { key } }));
  effective = await auth.getContextFromAccessToken(token);
  assert.deepEqual(plain(effective.roles), ['Owner']); assert.deepEqual(plain(effective.permissions), ['dashboard.view']);
});

test('AUTH-A1-03/10: real session creation and concurrent calls never touch role/grant tables', async () => {
  const state = authState();
  // Strict DB proxy has no permission/role/rolePermission/userRole members.
  const sessions = await Promise.all(Array.from({ length: 8 }, () => state.service.createSession('user')));
  assert.equal(sessions.length, 8);
  assert.ok(sessions.every((row) => row.context.permissions.includes('production.view')));
  assert.equal(state.reads(), 16, 'each session reads context and me independently');
  state.grants.delete('sales.view');
  const renewed = await state.service.createSession('user');
  assert.deepEqual(plain(renewed.context.permissions), ['production.view']);
});

test('AUTH-A1-01/03/10: real login and single-use refresh preserve revoked grants and rotation', async () => {
  const state = authState();
  const loggedIn = await state.service.login('A@EXAMPLE.TEST', 'offline-password');
  assert.deepEqual(plain(loggedIn.context.permissions), ['production.view', 'sales.view']);
  state.grants.delete('sales.view');
  const attempts = await Promise.allSettled([
    state.service.refresh(loggedIn.refreshToken),
    state.service.refresh(loggedIn.refreshToken),
  ]);
  assert.equal(attempts.filter((row) => row.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter((row) => row.status === 'rejected' && row.reason.getStatus?.() === 401).length, 1);
  assert.deepEqual(plain(attempts.find((row) => row.status === 'fulfilled').value.context.permissions), ['production.view']);
  await state.service.logout(attempts.find((row) => row.status === 'fulfilled').value.refreshToken);
  assert.equal(state.logoutCalls(), 1);
  await state.service.logout(undefined);
  assert.equal(state.logoutCalls(), 1);
});

function provisionState() {
  const roles = new Map(), permissions = new Map(), grants = new Set();
  const tx = strictDb({
    role: strictDb({ count: async ({ where }) => { assert.equal(where.tenantId, 'tenant-new'); return roles.size; },
      upsert: async ({ where, create }) => {
        const name = where.tenantId_name.name; assert.equal(where.tenantId_name.tenantId, 'tenant-new');
        if (!roles.has(name)) roles.set(name, { id: `role-${name}`, name, deletedAt: null });
        return roles.get(name);
      } }),
    permission: strictDb({ upsert: async ({ where, create }) => {
      assert.equal(create.key, where.key);
      if (!permissions.has(where.key)) permissions.set(where.key, { id: `permission-${where.key}` });
      return permissions.get(where.key);
    } }),
    rolePermission: strictDb({ upsert: async ({ where }) => {
      grants.add(`${where.tenantId_roleId_permissionId.roleId}:${where.tenantId_roleId_permissionId.permissionId}`);
      return {};
    } }),
  });
  const service = new PlatformAdminService({});
  return { tx, service, roles, permissions, grants };
}

test('AUTH-A1-05/06: initial tenant templates once; repeats do not widen edited grants', async () => {
  const state = provisionState();
  await state.service.provisionInitialRolesAndPermissions(state.tx, 'tenant-new');
  assert.deepEqual([...state.roles.keys()].sort(), Object.keys(defaults.roles).sort());
  assert.equal(state.permissions.size, defaults.permissions.length);
  assert.equal(state.grants.size, Object.values(defaults.roles).reduce((sum, keys) => sum + keys.length, 0));
  state.grants.delete('role-Manager:permission-sales.view');
  state.roles.get('Manager').deletedAt = new Date();
  const count = state.grants.size;
  await state.service.provisionInitialRolesAndPermissions(state.tx, 'tenant-new');
  assert.equal(state.grants.size, count);
  assert.ok(state.roles.get('Manager').deletedAt);
});

test('AUTH-A1-05: public tenant creation provisions roles before factory onboarding', async () => {
  const state = provisionState();
  const tenant = { id: 'tenant-new', name: 'New', status: 'PILOT', branchMode: 'SINGLE', subscriptionStatus: 'NONE',
    planCode: null, contactName: null, contactPhone: null, contactEmail: null, notes: null,
    createdAt: new Date('2026-10-01Z'), updatedAt: new Date('2026-10-01Z') };
  const tx = strictDb({ ...state.tx,
    tenant: strictDb({ create: async ({ data }) => { assert.equal(data.name, 'New'); return tenant; } }),
    platformAuditLog: strictDb({ create: async ({ data }) => { assert.equal(data.action, 'TENANT_CREATED'); return {}; } }),
  });
  const service = new PlatformAdminService(strictDb({ $transaction: async (fn) => fn(tx) }));
  service.ensureDefaultExpenseCategories = async () => {};
  let factoryCalled = false;
  service.createFactoryWithDefaults = async () => {
    factoryCalled = true;
    assert.equal(state.roles.size, Object.keys(defaults.roles).length);
    assert.equal(state.grants.size, Object.values(defaults.roles).reduce((sum, keys) => sum + keys.length, 0));
  };
  const result = await service.createTenant({ name: ' New ' }, { platformAdminId: 'platform-admin' });
  assert.equal(result.data.id, 'tenant-new'); assert.equal(factoryCalled, true);
});

test('AUTH-A1-07: initial role failure is inside tenant transaction, never swallowed', async () => {
  const source = read('apps/api/src/modules/platform-admin/platform-admin.service.ts');
  assert.match(source, /this\.prisma\.\$transaction\(async \(tx\) => \{[\s\S]*?tenant\.create\([\s\S]*?provisionInitialRolesAndPermissions\(tx, created\.id\)/);
  const state = provisionState();
  const badTx = strictDb({ ...state.tx, rolePermission: strictDb({ upsert: async () => { throw new Error('injected grant write failure'); } }) });
  await assert.rejects(() => state.service.provisionInitialRolesAndPermissions(badTx, 'tenant-new'), /injected grant write failure/);
  // PostgreSQL rollback is a separate integration check, not proved by this double.
});

test('AUTH-A1-07: public tenant creation aborts when an initial grant write fails', async () => {
  const state = provisionState();
  const tx = strictDb({
    ...state.tx,
    tenant: strictDb({ create: async () => ({ id: 'tenant-new', name: 'New' }) }),
    platformAuditLog: strictDb({ create: async () => ({}) }),
    rolePermission: strictDb({ upsert: async () => { throw new Error('injected grant failure'); } }),
  });
  const db = strictDb({ $transaction: async (fn) => {
    try { return await fn(tx); }
    catch (error) { state.roles.clear(); state.permissions.clear(); state.grants.clear(); throw error; }
  } });
  const service = new PlatformAdminService(db);
  await assert.rejects(() => service.createTenant({ name: 'New' }, { platformAdminId: 'platform-admin' }), /injected grant failure/);
  assert.equal(state.roles.size, 0); assert.equal(state.permissions.size, 0); assert.equal(state.grants.size, 0);
});

test('AUTH-A1-04/08: adding a factory or Owner never repairs existing tenant grants', async () => {
  const existingFactory = { id: 'factory-a', tenantId: 'tenant-a', name: 'A', createdAt: new Date() };
  let ownerRole = null;
  const tx = strictDb({
    tenant: strictDb({ findUnique: async () => ({ id: 'tenant-a', deletedAt: null }) }),
    factory: strictDb({ findFirst: async () => existingFactory }),
    role: strictDb({ findUnique: async () => ownerRole }),
    rolePermission: strictDb({ count: async ({ where }) => { assert.equal(where.tenantId, 'tenant-a'); return 0; } }),
  });
  const service = new PlatformAdminService(strictDb({ $transaction: async (fn) => fn(tx) }));
  service.createFactoryWithDefaults = async () => ({ factory: existingFactory, warehouse: { id: 'warehouse', name: 'Main' } });
  const admin = { platformAdminId: 'platform-admin' };
  const created = await service.createFactory('tenant-a', { name: 'Another' }, admin);
  assert.equal(created.data.id, 'factory-a');
  await assert.rejects(() => service.createOwnerUser('tenant-a', { name: 'Owner', email: 'owner@example.test', password: 'not-a-real-password' }, admin),
    (error) => error.getStatus?.() === 409 && /Owner role is not configured/.test(error.message));
  ownerRole = { id: 'owner-role', deletedAt: null };
  await assert.rejects(() => service.createOwnerUser('tenant-a', { name: 'Owner', email: 'owner@example.test', password: 'not-a-real-password' }, admin),
    (error) => error.getStatus?.() === 409 && /Owner permissions are not configured/.test(error.message));
  // No role, permission or rolePermission mutators are supplied by the strict DB.
});

test('AUTH-A1-09: tenant token cannot verify as platform token', () => {
  const { PlatformAuthService } = loadService('apps/api/src/modules/identity/platform-auth/platform-auth.service.ts');
  const platform = new PlatformAuthService({}, { get: (key, fallback) => key === 'platformAuth.jwtAccessSecret' ? 'platform-secret' : fallback }, {});
  assert.throws(() => platform.verifyAccessToken(authState().token), (error) => error.getStatus?.() === 401);
});

test('AUTH-A1-01/03: source call graph has no auth-time provisioning', () => {
  const auth = read('apps/api/src/modules/identity/auth/auth.service.ts');
  assert.doesNotMatch(auth, /ensureDefaultRolePermissions|rolePermission\.(create|upsert|update|delete)|role\.(create|upsert|update|delete)|permission\.(create|upsert|update|delete)/);
  const platform = read('apps/api/src/modules/platform-admin/platform-admin.service.ts');
  assert.equal((platform.match(/provisionInitialRolesAndPermissions\(tx,/g) ?? []).length, 1);
});
