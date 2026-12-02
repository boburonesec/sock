// Real PostgreSQL A2 test. Requires a disposable, fully migrated local DB.
// All rows are run-owned and removed through Prisma in finally.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const { MachineService } = require('../dist/src/modules/machine/machine.service.js');

const raw = process.env.A2_TEST_DATABASE_URL;
if (!raw) throw new Error('A2_TEST_DATABASE_URL is required.');
const url = new URL(raw);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^paypoq_a2(?:_[a-z0-9_]+)?$/.test(url.pathname.slice(1)) ||
    process.env.DATABASE_URL !== raw) {
  throw new Error('DATABASE_URL and A2_TEST_DATABASE_URL must match a local disposable A2 database.');
}

const db = createPrismaClient();
const service = new A2BackfillService(db);
let passed = 0;
const check = (condition, label) => { assert.ok(condition, label); passed++; console.log(`PASS ${label}`); };

async function withFixture(run) {
  const tag = randomUUID().slice(0, 10);
  const tenantId = `a2-pg-${tag}`;
  const operatorId = `a2-op-${tag}`;
  const userId = `a2-user-${tag}`;
  const factoryId = `a2-factory-${tag}`;
  const permission = await db.permission.findUnique({ where: { key: 'warehouse.view' } });
  const permissionId = permission?.id ?? `a2-permission-${tag}`;
  try {
    if (!permission) await db.permission.create({ data: { id: permissionId, key: 'warehouse.view', name: 'Warehouse view' } });
    await db.platformAdmin.create({ data: { id: operatorId, email: `${tag}@a2.test`, name: 'A2 test operator' } });
    await db.tenant.create({ data: { id: tenantId, name: `A2 ${tag}` } });
    await db.factory.create({ data: { id: factoryId, tenantId, name: 'A2 factory' } });
    await db.user.create({ data: { id: userId, tenantId, name: 'A2 user', email: `${tag}@tenant.test` } });
    await db.userFactoryAccess.create({ data: { tenantId, userId, factoryId } });
    for (let index = 0; index < 5; index++) {
      const roleId = `a2-role-${tag}-${index}`;
      await db.role.create({ data: { id: roleId, tenantId, name: `A2 role ${index}` } });
      await db.rolePermission.create({ data: { tenantId, roleId, permissionId } });
      await db.userRole.create({ data: { tenantId, userId, roleId } });
    }
    await run({ tenantId, operatorId, userId, factoryId });
  } finally {
    if (await db.tenant.findUnique({ where: { id: tenantId } })) {
      await db.authorizationShadowStat.deleteMany({ where: { tenantId } });
      await db.platformAuditLog.deleteMany({ where: { tenantId } });
      await db.userRole.deleteMany({ where: { tenantId } });
      await db.rolePermission.deleteMany({ where: { tenantId } });
      await db.userFactoryAccess.deleteMany({ where: { tenantId } });
      await db.userCredential.deleteMany({ where: { tenantId } });
      await db.role.deleteMany({ where: { tenantId } });
      await db.user.deleteMany({ where: { tenantId } });
      await db.factory.deleteMany({ where: { tenantId } });
      await db.tenant.delete({ where: { id: tenantId } });
    }
    await db.platformAdmin.deleteMany({ where: { id: operatorId } });
    if (!permission) await db.permission.deleteMany({ where: { id: permissionId } });
  }
}

try {
  await withFixture(async ({ tenantId, operatorId, userId, factoryId }) => {
    const inventory = await service.inventory(tenantId);
    check(inventory.counts.bindings === 5 && inventory.counts.grants === 5, 'A2-01 real rows inventoried');
    const interrupted = await service.backfill(tenantId, operatorId, inventory.sourceDigest, 2, 1);
    check(interrupted.status === 'IN_PROGRESS' && interrupted.chunks === 1, 'A2-08 committed checkpoint');
    const concurrent = await Promise.all([
      service.backfill(tenantId, operatorId, inventory.sourceDigest, 2),
      service.backfill(tenantId, operatorId, inventory.sourceDigest, 2),
    ]);
    check(concurrent.every((row) => row.done), 'A2-09 concurrent backfills serialize');
    const first = await service.verify(tenantId, operatorId);
    check(first.status === 'VERIFIED' && first.unknown === 0, 'A2 verification succeeds without Owner guess');
    const repeated = await service.backfill(tenantId, operatorId, inventory.sourceDigest);
    const again = await service.verify(tenantId, operatorId);
    check(repeated.done && again.verifiedDigest === first.verifiedDigest &&
      (await db.userRole.count({ where: { tenantId } })) === 5, 'A2-07 idempotent digest and binding count');
    const mapped = await db.userRole.findMany({ where: { tenantId }, select: { scopeKind: true, factoryId: true } });
    check(mapped.every((row) => row.scopeKind === 'FACTORY' && row.factoryId === factoryId),
      'A2-02 mapping uses actual factory membership');
    const shadow = await service.activateShadow(tenantId, operatorId);
    check(shadow.mode === 'SHADOW', 'A2-13 verified SHADOW activation');
    const observer = new A2ShadowService(db);
    const context = { tenantId, userId, activeFactoryId: factoryId, accessibleFactoryIds: [factoryId],
      authorizationMode: 'SHADOW', permissions: ['warehouse.view'], roles: [], branchMode: 'SINGLE' };
    const observe = (requiredAll, legacyAllowed, operationId = 'SettingsController.getPermissions') =>
      observer.observe({ operationId, context, requiredAll, requiredAny: [], legacyAllowed });
    const started = performance.now();
    for (let index = 0; index < 20; index++) await observe(['warehouse.view'], true);
    const wallMs = performance.now() - started;
    const stats = await db.authorizationShadowStat.findMany({ where: { tenantId } });
    check(stats.length === 1 && stats[0].classification === 'MATCH_ALLOWED' &&
      stats[0].observations === 20n && stats[0].totalQueryCount === 40n,
      'A2 shadow aggregates bounded operation/query count');
    console.log(`A2 disposable DB shadow 20 sequential observations: ${wallMs.toFixed(2)} ms wall, ` +
      `${stats[0].totalLatencyMs} ms accumulated evaluator time, ${stats[0].totalQueryCount} logical ORM calls`);
    await observe(['warehouse.view'], false);
    await observe(['warehouse.write'], true);
    await observe(['warehouse.view'], true, 'WarehouseController.list');
    const classes = (await db.authorizationShadowStat.findMany({ where: { tenantId } }))
      .map((row) => row.classification);
    check(['TARGET_BROADER', 'TARGET_STRICTER', 'UNSUPPORTED_OPERATION']
      .every((name) => classes.includes(name)), 'A2-10/11/12 real shadow mismatch classes persisted');
    await db.role.updateMany({ where: { tenantId, name: 'A2 role 0' }, data: { name: 'A2 shadow changed' } });
    await assert.rejects(() => service.activateShadow(tenantId, operatorId),
      (error) => error.getStatus?.() === 409);
    check((await service.deactivateShadow(tenantId, operatorId)).mode === 'LEGACY',
      'A2 stale SHADOW fails closed and operator returns to LEGACY');
  });
  await withFixture(async ({ tenantId, operatorId }) => {
    const inventory = await service.inventory(tenantId);
    await service.backfill(tenantId, operatorId, inventory.sourceDigest, 1, 1);
    await db.role.updateMany({ where: { tenantId, name: 'A2 role 0' }, data: { name: 'A2 changed role' } });
    const state = await db.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    check(state.authorizationBackfillStatus === 'STALE' && state.authorizationRevision > inventory.revision,
      'A2 source mutation invalidates in-progress checkpoint');
    await assert.rejects(() => service.backfill(tenantId, operatorId, inventory.sourceDigest),
      (error) => error.getStatus?.() === 409);
    check(true, 'A2 reviewed digest rejects changed source');
    const current = await service.inventory(tenantId);
    const restarted = await service.restartStale(tenantId, operatorId, current.sourceDigest);
    const resumed = await service.backfill(tenantId, operatorId, current.sourceDigest, 2);
    check(restarted.status === 'NOT_STARTED' && resumed.done &&
      (await service.verify(tenantId, operatorId)).status === 'VERIFIED',
      'A2 explicit reviewed restart resumes after source mutation');
  });
  await withFixture(async ({ tenantId, operatorId, userId, factoryId }) => {
    const roleId = `a2-owner-${tenantId}`;
    const permissionId = (await db.permission.findUniqueOrThrow({ where: { key: 'warehouse.view' } })).id;
    await db.role.create({ data: { id: roleId, tenantId, name: 'Owner' } });
    await db.rolePermission.create({ data: { tenantId, roleId, permissionId } });
    await db.userRole.create({ data: { tenantId, userId, roleId } });
    await db.userCredential.create({ data: { tenantId, userId, passwordHash: 'disposable-a2-test-hash' } });
    await db.platformAuditLog.createMany({ data: [
      { platformAdminId: operatorId, tenantId, factoryId, action: 'TENANT_OWNER_CREATED',
        entityType: 'User', entityId: userId },
      { platformAdminId: operatorId, tenantId, factoryId, action: 'USER_ROLE_ASSIGNED',
        entityType: 'UserRole', entityId: userId, metadata: { role: 'Owner' } },
    ] });
    const inventory = await service.inventory(tenantId);
    await service.backfill(tenantId, operatorId, inventory.sourceDigest);
    const unresolved = await service.verify(tenantId, operatorId);
    check(unresolved.status === 'REQUIRES_RECONCILIATION' && unresolved.unknown >= 2,
      'A2-06 historical Owner name remains unprivileged');
    await assert.rejects(() => service.activateShadow(tenantId, operatorId),
      (error) => error.getStatus?.() === 409);
    const reconciled = await service.reconcileOwner(tenantId, roleId, inventory.sourceDigest, operatorId);
    check(reconciled.evidencedAssignments === 1, 'A2 exact Owner identity requires reviewed audit evidence');
    await service.backfill(tenantId, operatorId, inventory.sourceDigest);
    const verified = await service.verify(tenantId, operatorId);
    const owner = await db.role.findUniqueOrThrow({ where: { id: roleId } });
    check(verified.status === 'VERIFIED' && owner.systemKey === 'OWNER',
      'A2 reconciled Owner verifies without adding a permission grant');
  });
  await withFixture(async ({ tenantId, operatorId, userId }) => {
    const role = await db.role.findFirstOrThrow({ where: { tenantId, name: 'A2 role 0' } });
    await db.rolePermission.deleteMany({ where: { tenantId, roleId: role.id } });
    const archivedOwnerId = `a2-archived-${tenantId}`;
    await db.role.create({ data: { id: archivedOwnerId, tenantId, name: 'Owner', deletedAt: new Date() } });
    await db.userRole.create({ data: { tenantId, userId, roleId: archivedOwnerId } });
    const inventory = await service.inventory(tenantId);
    await service.backfill(tenantId, operatorId, inventory.sourceDigest);
    const verified = await service.verify(tenantId, operatorId);
    check(verified.status === 'REQUIRES_RECONCILIATION' &&
      (await db.role.findUniqueOrThrow({ where: { id: archivedOwnerId } })).systemKey === null,
    'A2-06 archived Owner remains unknown');
    await assert.rejects(() => service.reconcileOwner(tenantId, archivedOwnerId, inventory.sourceDigest, operatorId),
      (error) => error.getStatus?.() === 409);
    check((await db.rolePermission.count({ where: { tenantId } })) === 4,
      'A2-14 revoked grant is not restored by backfill or verification');
  });
  const existingMaintenance = await db.permission.findUnique({ where: { key: 'maintenance.write' } });
  const maintenanceId = existingMaintenance?.id ?? `a2-maintenance-${randomUUID().slice(0, 10)}`;
  try {
    if (!existingMaintenance) await db.permission.create({ data: {
      id: maintenanceId, key: 'maintenance.write', name: 'Maintenance write',
    } });
    await withFixture(async ({ tenantId, operatorId, userId, factoryId }) => {
      const role = await db.role.findFirstOrThrow({ where: { tenantId, name: 'A2 role 0' } });
      await db.rolePermission.create({ data: { tenantId, roleId: role.id, permissionId: maintenanceId } });
      const inventory = await service.inventory(tenantId);
      await service.backfill(tenantId, operatorId, inventory.sourceDigest);
      await service.verify(tenantId, operatorId);
      await service.activateShadow(tenantId, operatorId);
      const context = { tenantId, userId, activeFactoryId: factoryId, accessibleFactoryIds: [factoryId],
        authorizationMode: 'SHADOW', permissions: ['maintenance.write'], roles: ['Mechanic', 'Manager'], branchMode: 'SINGLE' };
      let observed;
      const machine = new MachineService({}, {}, {}, { observe: async (input) => { observed = input; throw Error('shadow failure'); } });
      await assert.rejects(() => machine.createTask(context, {}), (error) => error.getStatus?.() === 403);
      await new Promise((resolve) => setImmediate(resolve));
      check(observed.operationId === 'MachineController.taskMechanicVeto' && !observed.legacyAllowed,
        'A2-16 mixed Mechanic service veto remains authoritative despite shadow failure');
      await new A2ShadowService(db).observe(observed);
      const broader = await db.authorizationShadowStat.findFirst({ where: {
        tenantId, operationId: 'MachineController.taskMechanicVeto', classification: 'TARGET_BROADER',
      } });
      check(broader?.observations === 1n, 'A2-16 mixed Mechanic early-veto mismatch recorded');
    });
  } finally {
    if (!existingMaintenance) await db.permission.deleteMany({ where: { id: maintenanceId } });
  }
  let captured;
  const timeoutObserver = new A2ShadowService({
    userRole: { findMany: () => new Promise(() => {}) },
    authorizationShadowStat: { upsert: async (input) => { captured = input; } },
  });
  timeoutObserver.timeoutMs = 5;
  await timeoutObserver.observe({ operationId: 'SettingsController.getPermissions',
    context: { tenantId: 'opaque-test-tenant', userId: 'secret-user', activeFactoryId: 'factory-a',
      accessibleFactoryIds: ['factory-a'], authorizationMode: 'SHADOW' },
    requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true });
  check(captured.create.classification === 'SHADOW_ERROR' &&
    captured.create.lastErrorClass === 'EVALUATOR_TIMEOUT' &&
    !Object.keys(captured.create).includes('userId'),
  'A2-18 bounded shadow timeout records fixed class without user payload');
  console.log(`A2 PostgreSQL backfill: ${passed} checks passed`);
} finally {
  await db.$disconnect();
}
