// Real Nest controllers/domain services on a fresh, migrated PW-C1 database.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { Global, Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaModule } = require('../dist/src/prisma/prisma.module.js');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { ProductionModule } = require('../dist/src/modules/production/production.module.js');
const { WarehouseModule } = require('../dist/src/modules/warehouse/warehouse.module.js');
const { ProductionController } = require('../dist/src/modules/production/production.controller.js');
const { WarehouseController } = require('../dist/src/modules/warehouse/warehouse.controller.js');
const { PW_C3A_TARGET_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3a-mutation.port.js');
const { PwC3aMutationService } = require('../dist/src/modules/identity/authorization/pw-c3a-mutation.service.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('PW-C3a requires a local migrated disposable database.');

class TargetMutationModule {}
Global()(TargetMutationModule);
Module({ imports: [PrismaModule, IdentityModule, ProductionModule, WarehouseModule],
  providers: [{ provide: PW_C3A_TARGET_MUTATION, useClass: PwC3aMutationService }],
  exports: [PW_C3A_TARGET_MUTATION] })(TargetMutationModule);

const db = new PrismaClient({ adapter: createPrismaAdapter(),
  log: [{ emit: 'event', level: 'query' }] });
let queryCount = 0;
db.$on('query', () => { queryCount++; });
const targetTransactions = [];
const tenantId = 'a3-tenant', factoryId = 'a3-factory-a', factoryB = 'a3-factory-b';
const stage1 = 'a3-stage-1', stage2 = 'a3-stage-2', stage3 = 'pwc3a-stage-3';
const zone1 = 'a3-zone-1', zone2 = 'a3-zone-2', variant = 'a3-variant';
const userId = 'a3-user';
let passed = 0;
const check = (name, ok) => { assert.ok(ok, name); passed++; console.log(`PASS ${name}`); };
const token = (id) => jwt.sign({ tenantId }, process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: id, expiresIn: 900 });
const moveBody = (sourceStageId = stage1, destinationStageId = stage2, quantity = 1) =>
  ({ sourceStageId, destinationStageId, productVariantId: variant, quantity, employeeIds: ['a3-mechanic'] });
const receiptBody = (warehouseZoneId = zone1, quantity = 1) =>
  ({ warehouseZoneId, productVariantId: variant, quantity });

async function post(base, path, body, user = userId, factory = factoryId, headers = {}) {
  const start = performance.now();
  const response = await fetch(base + path, { method: 'POST', headers: {
    authorization: `Bearer ${token(user)}`, 'x-factory-id': factory,
    'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json(), ms: performance.now() - start };
}
async function boot(target) {
  const builder = Test.createTestingModule({ imports: target ? [TargetMutationModule, AppModule] : [AppModule] });
  builder.overrideProvider(PrismaService).useValue(db);
  const mod = await builder.compile();
  if (target) {
    const policy = mod.get(A3PwService);
    const original = policy.authorizedTransaction.bind(policy);
    policy.authorizedTransaction = async (...args) => {
      const started = performance.now();
      try { const value = await original(...args);
        targetTransactions.push({ ms: performance.now() - started, committed: true }); return value;
      } catch (error) {
        targetTransactions.push({ ms: performance.now() - started, committed: false }); throw error;
      }
    };
  }
  check(target ? 'MUT-COMPOSITION trusted target port present' : 'MUT-COMPOSITION AppModule has no target port',
    Boolean(mod.get(ProductionController).targetMutation) === target &&
    Boolean(mod.get(WarehouseController).targetMutation) === target);
  const app = mod.createNestApplication(); await app.init(); await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl() };
}
async function state() {
  const [source, destination, stock, movements, activities, ledger, audits] = await Promise.all([
    db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-1' }, select: { quantity: true } }),
    db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-2' }, select: { quantity: true } }),
    db.stock.findUniqueOrThrow({ where: { id: 'a3-stock-1' }, select: { quantity: true } }),
    db.stageMovement.count({ where: { tenantId, factoryId } }),
    db.workerActivity.count({ where: { tenantId, factoryId } }),
    db.stockMovement.count({ where: { tenantId, factoryId } }),
    db.auditLog.count({ where: { tenantId, factoryId } }),
  ]);
  return { source: source.quantity, destination: destination.quantity, stock: stock.quantity,
    movements, activities, ledger, audits };
}
async function grant(user, name, key, mode, selected, factory = factoryId) {
  const role = await db.role.create({ data: { tenantId, name } });
  const permission = await db.permission.findUniqueOrThrow({ where: { key } });
  const rp = await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode: mode } });
  const binding = await db.userRole.create({ data: { tenantId, userId: user, roleId: role.id,
    scopeKind: 'FACTORY', factoryId: factory } });
  if (selected?.stage) await db.roleBindingStageScope.create({ data: {
    tenantId, factoryId: factory, bindingId: binding.id, stageId: selected.stage } });
  if (selected?.warehouse) await db.roleBindingWarehouseScope.create({ data: {
    tenantId, factoryId: factory, bindingId: binding.id, warehouseId: selected.warehouse } });
  return { role, rp, binding };
}
async function makeUser(id) {
  await db.user.create({ data: { id, tenantId, name: id, email: `${id}@disposable.local` } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: id, factoryId } });
  await grant(id, `${id}-legacy`, 'production.write', 'FACTORY_ALL');
}
async function trigger(table, event, name) {
  await db.$executeRawUnsafe(`CREATE TRIGGER "${name}" BEFORE ${event} ON "${table}"
    FOR EACH ROW EXECUTE FUNCTION pwc3a_test_failure()`);
}
async function dropTrigger(table, name) {
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "${name}" ON "${table}"`);
}
async function waitForLock(kind, limitMs = 2500) {
  const end = performance.now() + limitMs;
  while (performance.now() < end) {
    const rows = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = '${kind}'`);
    if (rows[0].n > 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}
async function benchmark(label, count, operation) {
  const timings = []; let totalQueries = 0;
  for (let i=0;i<count;i++) {
    const before = queryCount;
    const result = await operation();
    if (result.status !== 201) throw new Error(`${label} status ${result.status}`);
    timings.push(result.ms); totalQueries += queryCount - before;
  }
  timings.sort((a,b) => a-b);
  return { label, samples: count, p50Ms: +timings[Math.floor((count-1)*.5)].toFixed(3),
    p95Ms: +timings[Math.floor((count-1)*.95)].toFixed(3),
    queriesPerCall: totalQueries / count };
}

let target, legacy;
try {
  await db.productionStage.create({ data: { id: stage3, tenantId, factoryId, name: 'Stage 3', sortOrder: 3 } });
  await db.employee.update({ where: { id: 'a3-mechanic' }, data: { workShiftId: 'a3-shift' } });
  await db.employeeStageAssignment.createMany({ data: [stage1, stage2].map((productionStageId) =>
    ({ tenantId, factoryId, employeeId: 'a3-mechanic', productionStageId })) });
  await db.salaryRate.createMany({ data: [stage1, stage2].map((productionStageId) =>
    ({ tenantId, factoryId, productionStageId, amount: '4.25', effectiveFrom: new Date('2020-01-01') })) });
  await grant(userId, 'pwc3a-legacy-movement', 'production.write', 'FACTORY_ALL');
  const cross = 'pwc3a-cross'; await makeUser(cross);
  await grant(cross, 'pwc3a-action-no-scope', 'production.movement.create', 'STAGE_SELECTED');
  await grant(cross, 'pwc3a-scope-no-action', 'production.view', 'STAGE_SELECTED', { stage: stage1 });
  const unknown = 'pwc3a-unknown'; await makeUser(unknown);
  const unknownGrant = await grant(unknown, 'pwc3a-unknown-mode', 'production.movement.create', 'UNKNOWN', { stage: stage1 });
  const revoked = 'pwc3a-revoked'; await makeUser(revoked);
  const revokedGrant = await grant(revoked, 'pwc3a-revoked-action', 'production.movement.create',
    'STAGE_SELECTED', { stage: stage1 });
  const receiptOnly = 'pwc3a-receipt-only';
  await db.user.create({ data: { id: receiptOnly, tenantId, name: receiptOnly,
    email: `${receiptOnly}@disposable.local` } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: receiptOnly, factoryId } });
  await grant(receiptOnly, 'pwc3a-receipt-only-legacy', 'warehouse.write', 'FACTORY_ALL');
  await grant(receiptOnly, 'pwc3a-receipt-only-target', 'warehouse.receipt.create',
    'WAREHOUSE_SELECTED', { warehouse: 'a3-warehouse-1' });
  const factoryAll = 'pwc3a-factory-all'; await makeUser(factoryAll);
  await grant(factoryAll, 'pwc3a-factory-all-move', 'production.movement.create', 'FACTORY_ALL');
  await grant(factoryAll, 'pwc3a-factory-all-warehouse-legacy', 'warehouse.write', 'FACTORY_ALL');
  await grant(factoryAll, 'pwc3a-factory-all-receipt', 'warehouse.receipt.create', 'FACTORY_ALL');
  await db.warehouseZone.create({ data: { id: 'pwc3a-zone-b', tenantId,
    warehouseId: 'a3-warehouse-b', name: 'Foreign factory zone' } });
  target = await boot(true);
  const s0 = await state();
  const targetMoveQueryStart = queryCount;
  const success = await post(target.base, '/production/stage-movements', moveBody(stage1, stage2, 2));
  const targetMoveQueries = queryCount - targetMoveQueryStart;
  const s1 = await state();
  check('MUT-01/07 source-stage grant executes real conserved movement', success.status === 201 &&
    s1.source === s0.source - 2 && s1.destination === s0.destination + 2 &&
    s1.movements === s0.movements + 1);
  check('MUT-DISC target movement acknowledgement omits destination stock and employee data',
    success.body.contractVersion === 2 && success.body.data.movementId &&
    success.body.data.sourceRemainingQuantity === s1.source &&
    !/destinationStageInventory|recordedBy|mechanic|salaryRate|premium/i.test(JSON.stringify(success.body)));
  const wage = await db.workerActivity.findFirstOrThrow({ where: { tenantId, factoryId,
    enteredByUserId: userId }, orderBy: { createdAt: 'desc' } });
  check('MUT-12/15 real worker snapshot and historical snapshot',
    s1.activities === s0.activities + 1 && wage.quantity === 2 &&
    wage.baseSalaryRateAmount.toString() === '4.25' && wage.salaryRateAmount.toString() === '4.25' &&
    (await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' } })).salaryRateAmount.toString() === '5.75');
  const denyBefore = await state();
  const denied = await post(target.base, '/production/stage-movements', moveBody(stage2, stage3, 1));
  check('MUT-01/13 other source stage denied without writes or audit', denied.status === 404 &&
    JSON.stringify(await state()) === JSON.stringify(denyBefore));
  check('MUT-02 no cross-role action/scope union',
    (await post(target.base, '/production/stage-movements', moveBody(), cross)).status === 403);
  check('MUT-05 unknown scope fails closed',
    (await post(target.base, '/production/stage-movements', moveBody(), unknown)).status === 403);
  // Remove this intentionally invalid fixture mapping before A2 verification.
  await db.rolePermission.delete({ where: { id: unknownGrant.rp.id } });
  const receiptBefore = await state();
  const targetReceiptQueryStart = queryCount;
  const receipt = await post(target.base, '/warehouse/finished-product-receipts', receiptBody(zone1, 2));
  const targetReceiptQueries = queryCount - targetReceiptQueryStart;
  const receiptAfter = await state();
  check('MUT-03/06 receipt W1 succeeds with WIP, stock, ledger and audit', receipt.status === 201 &&
    receiptAfter.destination === receiptBefore.destination - 2 &&
    receiptAfter.stock === receiptBefore.stock + 2 && receiptAfter.ledger === receiptBefore.ledger + 1 &&
    receiptAfter.audits === receiptBefore.audits + 4);
  check('MUT-DISC target receipt acknowledgement omits source WIP and employee data',
    receipt.body.contractVersion === 2 && receipt.body.data.stockMovementId &&
    receipt.body.data.stockQuantity === receiptAfter.stock &&
    !/productionStageInventory|recordedBy|salaryRate|premium/i.test(JSON.stringify(receipt.body)));
  const receiptWithoutProductionRead = await post(target.base, '/warehouse/finished-product-receipts',
    receiptBody(zone1), receiptOnly);
  check('MUT-03 receipt grant needs no production.view', receiptWithoutProductionRead.status === 201 &&
    (await db.userRole.findMany({ where: { userId: receiptOnly },
      select: { role: { select: { permissions: { select: { permission: { select: { key: true } } } } } } } }))
      .every((binding) => binding.role.permissions.every((grant) => grant.permission.key !== 'production.view')));
  const factoryMove = await post(target.base, '/production/stage-movements',
    moveBody(stage2, stage3), factoryAll);
  const factoryReceipt = await post(target.base, '/warehouse/finished-product-receipts',
    receiptBody(zone2), factoryAll);
  check('MUT-01/03 FACTORY_ALL movement and receipt stay in active factory',
    factoryMove.status === 201 && factoryReceipt.status === 201);
  legacy = await boot(false);
  // Warm, comparable real HTTP/service transactions on the same disposable
  // fixture and multi-role user. Setup quantities are excluded from timings.
  await db.stageInventory.update({ where: { id: 'a3-inventory-1' }, data: { quantity: 40 } });
  await db.stageInventory.update({ where: { id: 'a3-inventory-2' }, data: { quantity: 40 } });
  const perf = [];
  perf.push(await benchmark('target movement', 10,
    () => post(target.base, '/production/stage-movements', moveBody())));
  perf.push(await benchmark('legacy movement', 10,
    () => post(legacy.base, '/production/stage-movements', moveBody())));
  perf.push(await benchmark('target receipt', 10,
    () => post(target.base, '/warehouse/finished-product-receipts', receiptBody())));
  perf.push(await benchmark('legacy receipt', 10,
    () => post(legacy.base, '/warehouse/finished-product-receipts', receiptBody())));
  console.log(JSON.stringify({ kind: 'pwc3a-warm-http-benchmark', results: perf }));
  for (let start=0;start<5000;start+=500) {
    await db.stageMovement.createMany({ data: Array.from({ length:500 }, (_,i) => ({
      id: `pwc3a-synthetic-move-${start+i}`, tenantId, factoryId,
      sourceStageId: stage1, destinationStageId: stage2, productVariantId: variant,
      quantity: 1, recordedByUserId: userId, occurredAt: new Date('2026-10-30'),
    })) });
    await db.stockMovement.createMany({ data: Array.from({ length:500 }, (_,i) => ({
      id: `pwc3a-synthetic-stock-${start+i}`, tenantId, factoryId,
      warehouseId: 'a3-warehouse-1', warehouseZoneId: zone1,
      itemType: 'PRODUCT', movementType: 'PRODUCTION_RECEIPT', productVariantId: variant,
      quantity: '1', unit: 'dona', reason: 'SYNTHETIC_BENCHMARK',
      recordedByUserId: userId, occurredAt: new Date('2026-10-30'),
    })) });
  }
  await db.stageInventory.update({ where: { id: 'a3-inventory-1' }, data: { quantity: 40 } });
  await db.stageInventory.update({ where: { id: 'a3-inventory-2' }, data: { quantity: 40 } });
  const largerPerf = [];
  largerPerf.push(await benchmark('target movement 5k history', 5,
    () => post(target.base, '/production/stage-movements', moveBody())));
  largerPerf.push(await benchmark('legacy movement 5k history', 5,
    () => post(legacy.base, '/production/stage-movements', moveBody())));
  largerPerf.push(await benchmark('target receipt 5k history', 5,
    () => post(target.base, '/warehouse/finished-product-receipts', receiptBody())));
  largerPerf.push(await benchmark('legacy receipt 5k history', 5,
    () => post(legacy.base, '/warehouse/finished-product-receipts', receiptBody())));
  console.log(JSON.stringify({ kind: 'pwc3a-5k-history-http-benchmark', results: largerPerf }));
  const noEmployeeLeakBefore = await state();
  const noEmployeeLeak = await post(target.base, '/production/stage-movements', {
    ...moveBody(), employeeIds: ['a3-other-mechanic'] });
  check('MUT-DISC target validation error does not disclose unrelated employee name',
    noEmployeeLeak.status === 400 && !JSON.stringify(noEmployeeLeak.body).includes('Mechanic B') &&
    JSON.stringify(await state()) === JSON.stringify(noEmployeeLeakBefore));
  const w2Before = await state();
  const w2 = await post(target.base, '/warehouse/finished-product-receipts', receiptBody(zone2));
  check('MUT-03 warehouse B scope denied with zero writes', w2.status === 404 &&
    JSON.stringify(await state()) === JSON.stringify(w2Before));
  const foreign = await post(target.base, '/warehouse/finished-product-receipts', receiptBody('pwc3a-zone-b'));
  const foreignStage = await post(target.base, '/production/stage-movements', moveBody('a3-stage-b', stage2));
  const foreignTenantStage = await post(target.base, '/production/stage-movements',
    moveBody('a3-stage-foreign', stage2));
  check('MUT-04/11 foreign factory references denied without partial writes',
    foreign.status === 404 && foreignStage.status === 404 && foreignTenantStage.status === 404 &&
    JSON.stringify(await state()) === JSON.stringify(w2Before));
  const over = await post(target.base, '/production/stage-movements', moveBody(stage1, stage2, 9999));
  check('MUT-10 insufficient WIP rolls back all effects', over.status === 409 &&
    JSON.stringify(await state()) === JSON.stringify(w2Before));
  // Disposable database trigger injects failure after inventory changes and
  // after the movement/receipt row is inserted; no production code switch.
  await db.$executeRawUnsafe(`CREATE FUNCTION pwc3a_test_failure() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'PWC3A_TEST_FAILURE'; END $$`);
  await trigger('StageInventory', 'UPDATE', 'pwc3a_fail_first_inventory_update');
  const failAfterAuth = await post(target.base, '/production/stage-movements', moveBody());
  await dropTrigger('StageInventory', 'pwc3a_fail_first_inventory_update');
  check('MUT-14 failure after authorization and at stock decrement has zero effects',
    failAfterAuth.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await trigger('StageMovement', 'INSERT', 'pwc3a_fail_movement');
  const failMove = await post(target.base, '/production/stage-movements', moveBody());
  await dropTrigger('StageMovement', 'pwc3a_fail_movement');
  check('MUT-14 movement insert failure rolls back source/destination/activity/audit',
    failMove.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await trigger('WorkerActivity', 'INSERT', 'pwc3a_fail_worker_activity');
  const failAfterMovement = await post(target.base, '/production/stage-movements', moveBody());
  await dropTrigger('WorkerActivity', 'pwc3a_fail_worker_activity');
  check('MUT-14 failure after movement row creation rolls back stock and wage',
    failAfterMovement.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await trigger('StockMovement', 'INSERT', 'pwc3a_fail_receipt');
  const failReceipt = await post(target.base, '/warehouse/finished-product-receipts', receiptBody());
  await dropTrigger('StockMovement', 'pwc3a_fail_receipt');
  check('MUT-14 receipt ledger failure rolls back WIP/stock/audit',
    failReceipt.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await trigger('AuditLog', 'INSERT', 'pwc3a_fail_audit');
  const failAudit = await post(target.base, '/production/stage-movements', moveBody());
  await dropTrigger('AuditLog', 'pwc3a_fail_audit');
  check('MUT-14 audit failure rolls back movement and wage',
    failAudit.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await trigger('AuditLog', 'INSERT', 'pwc3a_fail_receipt_audit');
  const failReceiptAudit = await post(target.base, '/warehouse/finished-product-receipts', receiptBody());
  await dropTrigger('AuditLog', 'pwc3a_fail_receipt_audit');
  check('MUT-14 audit failure rolls back receipt ledger and WIP',
    failReceiptAudit.status === 500 && JSON.stringify(await state()) === JSON.stringify(w2Before));
  await db.$executeRawUnsafe('DROP FUNCTION pwc3a_test_failure()');
  // Two non-idempotent operations compete for the same WIP. One serializable
  // transaction may fail; the bridge never retries it automatically.
  await db.stageInventory.update({ where: { id: 'a3-inventory-1' }, data: { quantity: 5 } });
  const c0 = await state();
  const concurrent = await Promise.all([
    post(target.base, '/production/stage-movements', moveBody(stage1, stage2, 4)),
    post(target.base, '/production/stage-movements', moveBody(stage1, stage2, 4)),
  ]);
  const c1 = await state();
  console.log(JSON.stringify({ kind: 'pwc3a-contention-movement',
    status: concurrent.map((r) => r.status), ms: concurrent.map((r) => +r.ms.toFixed(3)) }));
  check('MUT-08/19 competing movements cannot overdraw or replay',
    concurrent.filter((r) => r.status === 201).length === 1 &&
    concurrent.filter((r) => r.status === 409).length === 1 && c1.source === 1 &&
    c1.destination === c0.destination + 4 && c1.movements === c0.movements + 1 &&
    c1.activities === c0.activities + 1);
  await db.factory.update({ where: { id: factoryId }, data: { warehouseHandoffStageId: stage1 } });
  await db.stageInventory.update({ where: { id: 'a3-inventory-1' }, data: { quantity: 5 } });
  const mixed0 = await state();
  const mixed = await Promise.all([
    post(target.base, '/production/stage-movements', moveBody(stage1, stage2, 4)),
    post(target.base, '/warehouse/finished-product-receipts', receiptBody(zone1, 4)),
  ]);
  const mixed1 = await state();
  console.log(JSON.stringify({ kind: 'pwc3a-contention-mixed',
    status: mixed.map((r) => r.status), ms: mixed.map((r) => +r.ms.toFixed(3)) }));
  check('MUT-09 movement and receipt cannot overdraw same source',
    mixed.filter((r) => r.status === 201).length === 1 &&
    mixed.filter((r) => r.status === 409).length === 1 && mixed1.source === 1 &&
    mixed1.destination === mixed0.destination + (mixed[0].status === 201 ? 4 : 0) &&
    mixed1.stock === mixed0.stock + (mixed[1].status === 201 ? 4 : 0));
  await db.factory.update({ where: { id: factoryId }, data: { warehouseHandoffStageId: stage2 } });
  await db.stageInventory.update({ where: { id: 'a3-inventory-1' }, data: { quantity: 10 } });
  const replay0 = await state();
  const replayA = await post(target.base, '/production/stage-movements', moveBody());
  const replayB = await post(target.base, '/production/stage-movements', moveBody());
  const replay1 = await state();
  check('MUT-17 identical retry currently creates two effects; no idempotency key',
    replayA.status === 201 && replayB.status === 201 && replay1.movements === replay0.movements + 2 &&
    replay1.activities === replay0.activities + 2 && replay1.source === replay0.source - 2);
  // Revocation must wait behind the tenant FOR SHARE boundary. A disposable
  // trigger holds this movement after authorization using an advisory latch.
  await db.$executeRawUnsafe(`CREATE FUNCTION pwc3a_wait_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(7633001); RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER pwc3a_wait_movement BEFORE INSERT ON "StageMovement"
    FOR EACH ROW EXECUTE FUNCTION pwc3a_wait_insert()`);
  const latch = new Client({ connectionString: raw }); await latch.connect();
  await latch.query('SELECT pg_advisory_lock(7633001)');
  let racing, revocation;
  try {
    racing = post(target.base, '/production/stage-movements', moveBody(), revoked);
    check('MUT-18 mutation reached deliberate advisory latch', await waitForLock('advisory'));
    const revocationStarted = performance.now();
    revocation = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      await tx.rolePermission.delete({ where: { id: revokedGrant.rp.id } });
    }).then((value) => { console.log(JSON.stringify({ kind: 'pwc3a-revocation-lock-wait',
      elapsedMs: +(performance.now() - revocationStarted).toFixed(3) })); return value; });
    check('MUT-18 revocation waits on tenant lock', await waitForLock('transactionid'));
    const connections = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database()`);
    console.log(JSON.stringify({ kind: 'pwc3a-latch-connections', count: connections[0].n }));
  } finally {
    await latch.query('SELECT pg_advisory_unlock(7633001)'); await latch.end();
  }
  const raceResult = await racing; await revocation;
  check('MUT-18 authorized in-flight mutation commits before revocation', raceResult.status === 201);
  await dropTrigger('StageMovement', 'pwc3a_wait_movement');
  await db.$executeRawUnsafe('DROP FUNCTION pwc3a_wait_insert()');
  const postRevokeBefore = await state();
  const postRevoke = await post(target.base, '/production/stage-movements', moveBody(), revoked);
  check('MUT-06/18 post-revocation target work denied', postRevoke.status === 403 &&
    JSON.stringify(await state()) === JSON.stringify(postRevokeBefore));
  // Final legacy/SHADOW proof happens after all grant mutations, so the A2
  // verified snapshot is not invalidated by this test's setup.
  const operator = await db.platformAdmin.create({ data: { id: 'pwc3a-operator',
    email: 'pwc3a-operator@disposable.local', name: 'C3a operator' } });
  const backfill = new A2BackfillService(db);
  const inventory = await backfill.inventory(tenantId);
  await backfill.backfill(tenantId, operator.id, inventory.sourceDigest);
  const verified = await backfill.verify(tenantId, operator.id);
  check('MUT-SHADOW mapping verified after invalid fixture cleanup', verified.status === 'VERIFIED');
  const activated = await backfill.activateShadow(tenantId, operator.id);
  check('MUT-SHADOW verified disposable tenant activation', activated.mode === 'SHADOW');
  const legacy0 = await state();
  const legacyMove = await post(legacy.base, '/production/stage-movements?target=1',
    moveBody(), userId, factoryId, { 'x-target-mutation': '1' });
  const legacy1 = await state();
  check('MUT-20/23 LEGACY/SHADOW public request stays on real legacy response',
    legacyMove.status === 201 && legacyMove.body.data?.stageMovement?.id &&
    legacy1.movements === legacy0.movements + 1 && legacy1.activities === legacy0.activities + 1);
  let shadow;
  for (let n=0;n<30;n++) {
    shadow = await db.authorizationShadowStat.findFirst({ where: { tenantId,
      operationId: 'ProductionController.createStageMovement' } });
    if (shadow) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  check('MUT-21 SHADOW compares eligibility without second business write',
    Boolean(shadow) && legacy1.movements === legacy0.movements + 1);
  const legacyReceipt0 = await state();
  const legacyReceipt = await post(legacy.base, '/warehouse/finished-product-receipts?target=1',
    receiptBody(), userId, factoryId, { 'x-target-mutation': '1' });
  const legacyReceipt1 = await state();
  check('MUT-20/21 legacy receipt and shadow add one ledger event only',
    legacyReceipt.status === 201 && legacyReceipt1.ledger === legacyReceipt0.ledger + 1);
  let receiptShadow;
  for (let n=0;n<30;n++) {
    receiptShadow = await db.authorizationShadowStat.findFirst({ where: { tenantId,
      operationId: 'WarehouseController.createFinishedProductReceipt' } });
    if (receiptShadow) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  check('MUT-21 receipt SHADOW compares warehouse eligibility only', Boolean(receiptShadow));
  check('MUT-22 target composition ran real wage and ledger services',
    s1.audits === s0.audits + 3 && receiptAfter.ledger === receiptBefore.ledger + 1);
  console.log(JSON.stringify({ kind: 'pwc3a-first-call-perf',
    targetMovement: { ms: +success.ms.toFixed(3), queries: targetMoveQueries },
    targetReceipt: { ms: +receipt.ms.toFixed(3), queries: targetReceiptQueries } }));
  const committedDurations = targetTransactions.filter((row) => row.committed).map((row) => row.ms).sort((a,b)=>a-b);
  const stats = await db.$queryRawUnsafe(`SELECT deadlocks::int AS deadlocks,
    xact_rollback::int AS rollbacks FROM pg_stat_database WHERE datname = current_database()`);
  console.log(JSON.stringify({ kind: 'pwc3a-transaction-diagnostics',
    committed: committedDurations.length,
    transactionP50Ms: +committedDurations[Math.floor((committedDurations.length-1)*.5)].toFixed(3),
    transactionP95Ms: +committedDurations[Math.floor((committedDurations.length-1)*.95)].toFixed(3),
    deadlocks: stats[0].deadlocks, databaseRollbacks: stats[0].rollbacks }));
  console.log(`PW-C3a real Nest/PostgreSQL assertions: ${passed}`);
} finally {
  if (target) await target.app.close();
  if (legacy) await legacy.app.close();
  await db.$disconnect();
}
