// PW-C1 HTTP integration against the actual Nest controllers and a disposable DB.
// Run after a3-pw-postgres-test.mjs on the same fresh paypoq_a3_* database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { Global, Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const jwt = require('jsonwebtoken');
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaModule } = require('../dist/src/prisma/prisma.module.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { ProductionModule } = require('../dist/src/modules/production/production.module.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');
const { PW_C1_TARGET_READ, PwC1ReadService } = require('../dist/src/modules/identity/authorization/pw-c1-read.service.js');
const { ProductionController } = require('../dist/src/modules/production/production.controller.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL)
  throw new Error('PW_C1_TEST_DATABASE_URL, A3_TEST_DATABASE_URL and DATABASE_URL must match.');
const url = new URL(raw);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^paypoq_a3_[a-z0-9_]+$/.test(url.pathname.slice(1)))
  throw new Error('PW-C1 HTTP tests require a local disposable A3 database.');

class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, ProductionModule],
  providers: [{ provide: PW_C1_TARGET_READ, useClass: PwC1ReadService }],
  exports: [PW_C1_TARGET_READ] })(TargetModule);

const db = createPrismaClient();
let passed = 0;
const check = (id, condition) => { assert.ok(condition, id); console.log(`PASS ${id}`); passed++; };
const userId = 'a3-user';
const tenantId = 'a3-tenant';
const factoryA = 'a3-factory-a';
const factoryB = 'a3-factory-b';
const token = jwt.sign({ tenantId }, process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: userId, expiresIn: 900 });

async function app(target) {
  const module = await Test.createTestingModule({ imports: target ? [TargetModule, AppModule] : [AppModule] }).compile();
  const controller = module.get(ProductionController);
  check(target ? 'C1-COMPOSITION target provider resolved' : 'C1-COMPOSITION legacy provider absent',
    Boolean(controller.target) === target);
  const instance = module.createNestApplication();
  await instance.init();
  await instance.listen(0, '127.0.0.1');
  return { instance, base: await instance.getUrl() };
}
async function get(base, path, factory = factoryA, accessToken = token) {
  const response = await fetch(`${base}${path}`, { headers: {
    authorization: `Bearer ${accessToken}`, 'x-factory-id': factory,
  } });
  return { status: response.status, body: await response.json() };
}
async function post(base, path, body, factory = factoryA) {
  const response = await fetch(`${base}${path}`, { method: 'POST', headers: {
    authorization: `Bearer ${token}`, 'x-factory-id': factory,
    'content-type': 'application/json',
  }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
function ids(response) { return response.body.data.map((row) => row.id); }

try {
  // The A3 foundation fixture intentionally adds a second stage grant late in
  // its tests. Remove only that disposable role so this HTTP suite exercises
  // selected-stage isolation; no shared/demo tenant is touched.
  const s2 = await db.role.findFirst({ where: { tenantId, name: 'View S2' } });
  if (!s2) throw new Error('A3 foundation fixture is missing.');
  const s2Bindings = await db.userRole.findMany({ where: { tenantId, userId, roleId: s2.id }, select: { id: true } });
  await db.roleBindingStageScope.deleteMany({ where: { bindingId: { in: s2Bindings.map((row) => row.id) } } });
  await db.userRole.deleteMany({ where: { tenantId, userId, roleId: s2.id } });
  const quality = await db.permission.upsert({ where: { key: 'quality.view' },
    create: { key: 'quality.view', name: 'quality.view' }, update: {} });
  const role = await db.role.upsert({ where: { tenantId_name: { tenantId, name: 'PW-C1 quality assigned' } },
    create: { tenantId, name: 'PW-C1 quality assigned' }, update: {} });
  if (!(await db.rolePermission.count({ where: { tenantId, roleId: role.id, permissionId: quality.id } })))
    await db.rolePermission.create({ data: { tenantId, roleId: role.id, permissionId: quality.id, scopeMode: 'ASSIGNED' } });
  if (!(await db.userRole.count({ where: { tenantId, userId, roleId: role.id, factoryId: factoryA } })))
    await db.userRole.create({ data: { tenantId, userId, roleId: role.id, scopeKind: 'FACTORY', factoryId: factoryA } });
  const machineView = await db.permission.findUniqueOrThrow({ where: { key: 'production.view' } });
  const runRole = await db.role.upsert({ where: { tenantId_name: { tenantId, name: 'PW-C1 run assigned' } },
    create: { tenantId, name: 'PW-C1 run assigned' }, update: {} });
  if (!(await db.rolePermission.count({ where: { tenantId, roleId: runRole.id, permissionId: machineView.id } })))
    await db.rolePermission.create({ data: { tenantId, roleId: runRole.id, permissionId: machineView.id, scopeMode: 'ASSIGNED' } });
  if (!(await db.userRole.count({ where: { tenantId, userId, roleId: runRole.id, factoryId: factoryA } })))
    await db.userRole.create({ data: { tenantId, userId, roleId: runRole.id, scopeKind: 'FACTORY', factoryId: factoryA } });
  const fullUserId = 'pwc1-full-user';
  await db.user.upsert({ where: { id: fullUserId }, create: { id: fullUserId, tenantId,
    name: 'PW-C1 full reader', email: 'pwc1-full@disposable.local' }, update: {} });
  if (!(await db.userFactoryAccess.count({ where: { tenantId, userId: fullUserId, factoryId: factoryA } })))
    await db.userFactoryAccess.create({ data: { tenantId, userId: fullUserId, factoryId: factoryA } });
  const fullRole = await db.role.upsert({ where: { tenantId_name: { tenantId, name: 'PW-C1 factory reader' } },
    create: { tenantId, name: 'PW-C1 factory reader' }, update: {} });
  for (const key of ['production.view', 'machines.view']) {
    const permission = await db.permission.findUniqueOrThrow({ where: { key } });
    if (!(await db.rolePermission.count({ where: { tenantId, roleId: fullRole.id, permissionId: permission.id } })))
      await db.rolePermission.create({ data: { tenantId, roleId: fullRole.id,
        permissionId: permission.id, scopeMode: 'FACTORY_ALL' } });
  }
  if (!(await db.userRole.count({ where: { tenantId, userId: fullUserId, roleId: fullRole.id, factoryId: factoryA } })))
    await db.userRole.create({ data: { tenantId, userId: fullUserId, roleId: fullRole.id,
      scopeKind: 'FACTORY', factoryId: factoryA } });
  const fullToken = jwt.sign({ tenantId }, process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
    { subject: fullUserId, expiresIn: 900 });
  for (const [id, machineId] of [['pwc1-run-assigned', 'a3-machine-1'],
    ['pwc1-run-unassigned', 'a3-machine-2']]) {
    await db.productionRun.upsert({ where: { id }, create: { id, tenantId, factoryId: factoryA,
      machineId, productVariantId: 'a3-variant', operatorEmployeeId: 'a3-mechanic',
      mechanicEmployeeId: 'a3-mechanic', workShiftId: 'a3-shift', startedByUserId: userId,
      status: 'STOPPED' }, update: {} });
  }
  await db.workShift.upsert({ where: { id: 'pwc1-shift-night' }, create: {
    id: 'pwc1-shift-night', tenantId, factoryId: factoryA, code: 'NIGHT', name: 'Night',
    startMinute: 1200, endMinute: 480,
  }, update: {} });
  if (!(await db.machineMechanicAssignment.count({ where: { tenantId, factoryId: factoryA,
    machineId: 'a3-machine-1', mechanicId: 'a3-other-mechanic' } })))
    await db.machineMechanicAssignment.create({ data: { tenantId, factoryId: factoryA,
      machineId: 'a3-machine-1', mechanicId: 'a3-other-mechanic', workShiftId: 'pwc1-shift-night',
      validFrom: new Date('2020-01-01'), assignedByUserId: userId,
    } });
  await db.machinePieceRate.upsert({ where: { id: 'pwc1-rate' }, create: { id: 'pwc1-rate',
    tenantId, factoryId: factoryA, productId: 'a3-product', workRole: 'MECHANIC',
    amount: '123.45', effectiveFrom: new Date('2020-01-01'),
  }, update: {} });
  const target = await app(true);
  try {
    const stage = await get(target.base, '/production/stage-inventory');
    check('C1-01 selected stage filters DB rows and count', stage.status === 200 &&
      stage.body.total === 1 && ids(stage).join() === 'a3-inventory-1');
    const hidden = await get(target.base, '/production/stage-inventory?id=a3-inventory-2');
    check('C1-02 out-of-scope detail stays empty', hidden.status === 200 && hidden.body.total === 0);
    const search = await get(target.base, '/production/stage-inventory?search=Product');
    check('C1-03 search and count share scoped predicate', search.status === 200 && search.body.total === 1);
    const page0 = await get(target.base, '/production/stage-inventory?offset=0&limit=1');
    const page1 = await get(target.base, '/production/stage-inventory?offset=1&limit=1');
    check('C1-04 pagination and count consistent', page0.body.total === 1 && page0.body.data.length === 1 &&
      page1.body.data.length === 0);
    const activity = await get(target.base, '/production/worker-activities');
    check('C1-05 quantity visible, wage hidden', activity.status === 200 && activity.body.total === 1 &&
      activity.body.data[0].quantity === 3 && activity.body.data[0].compensation.visibility === 'hidden' &&
      !JSON.stringify(activity.body).includes('5.75'));
    const summary = await get(target.base, '/production/operations-summary');
    const expectedStageQuantity = (await db.stageInventory.aggregate({ where: { tenantId,
      factoryId: factoryA, productionStageId: 'a3-stage-1' }, _sum: { quantity: true } }))._sum.quantity;
    check('C1-06 aggregate filters before SUM', summary.status === 200 &&
      summary.body.data.stageQuantity === expectedStageQuantity && summary.body.data.activityQuantity === 3);
    const stock = await get(target.base, '/warehouse/stock');
    check('C1-07 warehouse read W2 cannot borrow write W1', stock.status === 200 &&
      stock.body.total === 1 && ids(stock).join() === 'a3-stock-2');
    const material = await get(target.base, '/warehouse/material-stock');
    check('C1-08 material stock W2 only', material.status === 200 && material.body.total === 1 &&
      ids(material).join() === 'a3-material-stock-2');
    const whSummary = await get(target.base, '/warehouse/stock-summary');
    check('C1-09 warehouse SUM before response', whSummary.status === 200 &&
      whSummary.body.data.productQuantity === 31 && whSummary.body.data.materialQuantity === '9');
    const machine = await get(target.base, '/machines');
    check('C1-10 active assignment restricts machine and nested assignments', machine.status === 200 &&
      machine.body.total === 1 && ids(machine).join() === 'a3-machine-1' &&
      machine.body.data[0].assignments.length === 1 &&
      !JSON.stringify(machine.body).includes('Mechanic B'));
    const machineSearch = await get(target.base, '/machines?search=M2');
    check('C1-10A machine search preserves ASSIGNED scope and count',
      machineSearch.status === 200 && machineSearch.body.total === 0);
    const zoneSearch = await get(target.base, '/warehouse/zones?search=Zone%201');
    check('C1-10B zone search preserves warehouse scope and count',
      zoneSearch.status === 200 && zoneSearch.body.total === 0);
    const task = await get(target.base, '/machines/tasks');
    check('C1-11 task assignee does not grant another machine', task.status === 200 &&
      task.body.total === 1 && ids(task).join() === 'a3-task-1');
    const runSearch = await get(target.base, '/production/runs?search=M2');
    check('C1-20 search cannot replace ASSIGNED machine predicate',
      runSearch.status === 200 && runSearch.body.total === 0 && runSearch.body.data.length === 0);
    const runDetail = await get(target.base, '/production/runs?id=pwc1-run-unassigned');
    check('C1-21 detail cannot replace ASSIGNED machine predicate',
      runDetail.status === 200 && runDetail.body.total === 0);
    const unsupported = [
      '/production/lookups/employees', '/production/lookups/product-variants',
      '/production/lookups/work-shifts', '/production/shift-context',
      '/production/shift-reconciliations', '/production/shift-reconciliations/readiness?workDate=2026-10-30&workShiftId=a3-shift',
      '/production/warehouse-handoff-stage', '/machines/lookups', '/machines/piece-rates',
    ];
    for (const path of unsupported) {
      const response = await get(target.base, path);
      check(`C1-UNSUPPORTED ${path}`, response.status === 403);
    }
    const covered = [
      '/production/runs', '/production/stage-inventory', '/production/recent-movements',
      '/production/worker-activities', '/production/defects', '/production/operations-summary',
      '/warehouse/stock', '/warehouse/material-stock', '/warehouse/movements',
      '/warehouse/zones', '/warehouse/stock-summary', '/warehouse/low-stock-thresholds',
      '/machines', '/machines/assignments/active', '/machines/tasks',
      '/machines/inspection-rounds/mine', '/machines/quality-issues',
    ];
    for (const path of covered) {
      const response = await get(target.base, path);
      check(`C1-ROUTE ${path}`, response.status === 200);
    }
    for (const path of unsupported) {
      const response = await get(target.base, path, factoryA, fullToken);
      check(`C1-FACTORY ${path}`, response.status === 200);
    }
    const hiddenRate = await get(target.base, '/machines/piece-rates', factoryA, fullToken);
    check('C1-FACTORY rate amount remains separately gated', hiddenRate.status === 200 &&
      hiddenRate.body.total === 1 && hiddenRate.body.data[0].compensation.visibility === 'hidden' &&
      !JSON.stringify(hiddenRate.body).includes('123.45'));
    const compFactory = await db.permission.findUniqueOrThrow({ where: { key: 'production.compensation.view' } });
    await db.rolePermission.create({ data: { tenantId, roleId: fullRole.id,
      permissionId: compFactory.id, scopeMode: 'FACTORY_ALL' } });
    const visibleRate = await get(target.base, '/machines/piece-rates', factoryA, fullToken);
    check('C1-FACTORY separate compensation grant reveals actual rate',
      visibleRate.status === 200 && visibleRate.body.total === 1 &&
      visibleRate.body.data[0].compensation.visibility === 'visible' &&
      visibleRate.body.data[0].compensation.value.amount === '123.45');
    const foreign = await get(target.base, '/warehouse/stock', 'a3-foreign-factory');
    check('C1-12 foreign tenant factory ID denied at JWT context', foreign.status === 403);
    const factoryBStock = await get(target.base, '/warehouse/stock', factoryB);
    check('C1-13 factory B read never sees factory A', factoryBStock.status === 200 &&
      factoryBStock.body.total === 0);
    const correction = await post(target.base, '/warehouse/stock-corrections', {
      itemType: 'PRODUCT', productVariantId: 'a3-variant', warehouseZoneId: 'a3-zone-1',
      newQuantity: '22', reason: 'PW-C1 disposable factory isolation check',
    });
    const afterWriteB = await get(target.base, '/warehouse/stock', factoryB);
    check('C1-17 factory A API write does not appear in factory B target read',
      correction.status === 201 && afterWriteB.status === 200 && afterWriteB.body.total === 0);
    const writes = [];
    const observations = [];
    for (let i = 0; i < 12; i++) {
      writes.push(db.stockMovement.create({ data: { id: `pwc1-concurrent-${Date.now()}-${i}`,
        tenantId, factoryId: factoryA, warehouseId: 'a3-warehouse-2', warehouseZoneId: 'a3-zone-2',
        itemType: 'PRODUCT', movementType: 'CORRECTION', productVariantId: 'a3-variant',
        quantity: '1', unit: 'pair', recordedByUserId: userId, occurredAt: new Date(),
      } }));
      observations.push(get(target.base, '/warehouse/movements?limit=100'));
    }
    const concurrent = await Promise.all([...writes, ...observations]);
    check('C1-18 concurrent inserts keep each page/count snapshot consistent',
      concurrent.slice(writes.length).every((row) => row.status === 200 &&
        row.body.total === row.body.data.length));
    const revisions = await get(target.base, '/auth/me');
    check('C1-14 context revision remains server derived', revisions.status === 200 &&
      typeof revisions.body.data.accessV2.authorizationRevision === 'string');
  } finally { await target.instance.close(); }

  const legacy = await app(false);
  try {
    const activity = await get(legacy.base, '/production/worker-activities');
    check('C1-15 legacy activity response shape unchanged', activity.status === 200 &&
      Array.isArray(activity.body.data) && activity.body.total === undefined &&
      activity.body.data.some((row) => row.id === 'a3-activity-2' && row.salaryRateAmount === '10'));
    const stage = await get(legacy.base, '/production/stage-inventory');
    check('C1-16 legacy factory-wide stage inventory unchanged', stage.status === 200 &&
      stage.body.data.length === 2 && stage.body.total === undefined);
    const compRole = await db.role.findFirstOrThrow({ where: { tenantId, name: 'Comp S1' } });
    const compPermission = await db.permission.findUniqueOrThrow({ where: { key: 'production.compensation.view' } });
    if (!(await db.rolePermission.count({ where: { tenantId, roleId: compRole.id,
      permissionId: compPermission.id } })))
      await db.rolePermission.create({ data: { tenantId, roleId: compRole.id,
        permissionId: compPermission.id, scopeMode: 'STAGE_SELECTED' } });
    const operator = await db.platformAdmin.upsert({ where: { email: 'pwc1-operator@disposable.local' },
      create: { id: 'pwc1-operator', email: 'pwc1-operator@disposable.local', name: 'PW-C1 test operator' },
      update: {} });
    const backfill = new A2BackfillService(db);
    const reviewed = await backfill.inventory(tenantId);
    const mapped = await backfill.backfill(tenantId, operator.id, reviewed.sourceDigest);
    const verified = await backfill.verify(tenantId, operator.id);
    check('C1-19A reviewed A2 backfill verifies at current revision',
      mapped.done && verified.status === 'VERIFIED' && verified.unknown === 0);
    const activated = await backfill.activateShadow(tenantId, operator.id);
    check('C1-19B operator activates SHADOW through guarded path', activated.mode === 'SHADOW');
    const shadowResponse = await get(legacy.base, '/production/stage-inventory');
    let shadowStat;
    for (let i = 0; i < 20; i++) {
      shadowStat = await db.authorizationShadowStat.findFirst({ where: { tenantId,
        operationId: 'ProductionController.getStageInventory' } });
      if (shadowStat?.classification === 'TARGET_STRICTER') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check('C1-19 SHADOW mismatch leaves legacy authority and response intact',
      shadowResponse.status === 200 && shadowResponse.body.data.length === 2 &&
      shadowResponse.body.total === undefined && shadowStat?.classification === 'TARGET_STRICTER');
    const shadowActivity = await get(legacy.base, '/production/worker-activities');
    let wageStat;
    for (let i = 0; i < 20; i++) {
      wageStat = await db.authorizationShadowStat.findFirst({ where: { tenantId,
        operationId: 'ProductionController.getWorkerActivities.compensation' } });
      if (wageStat?.classification === 'TARGET_STRICTER') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check('C1-22 SHADOW wage subset cannot emit a false MATCH',
      shadowActivity.status === 200 && shadowActivity.body.data.length === 2 &&
      wageStat?.classification === 'TARGET_STRICTER');
  } finally { await legacy.instance.close(); }
  console.log(`PW-C1 HTTP integration assertions: ${passed}`);
} finally { await db.$disconnect(); }
