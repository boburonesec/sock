// A3 target-only integration checks against a disposable, fully migrated DB.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const { AuthService } = require('../dist/src/modules/identity/auth/auth.service.js');
const { compilePwScope, pwWhere } = require('../dist/src/modules/identity/authorization/a3-pw-policy.js');

const raw = process.env.A3_TEST_DATABASE_URL;
if (!raw || process.env.DATABASE_URL !== raw) throw new Error('A3_TEST_DATABASE_URL must equal DATABASE_URL.');
const url = new URL(raw);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^paypoq_a3(?:_[a-z0-9_]+)?$/.test(url.pathname.slice(1)))
  throw new Error('A3 test requires local disposable paypoq_a3 database.');
const db = createPrismaClient();
const service = new A3PwService(db);
let passed = 0;
function check(label, actual) { assert.ok(actual, label); passed++; console.log(`PASS ${label}`); }
const tenantId = 'a3-tenant';
const userId = 'a3-user';
const factoryId = 'a3-factory-a';
const factoryB = 'a3-factory-b';
const stage1 = 'a3-stage-1';
const stage2 = 'a3-stage-2';
const warehouse1 = 'a3-warehouse-1';
const warehouse2 = 'a3-warehouse-2';
const context = { tenantId, userId, activeFactoryId: factoryId,
  accessibleFactoryIds: [factoryId, factoryB], roles: [], permissions: [],
  branchMode: 'MULTI', authorizationMode: 'SHADOW' };

try {
  await db.tenant.create({ data: { id: tenantId, name: 'A3 fixture', branchMode: 'MULTI' } });
  await db.tenant.create({ data: { id: 'a3-foreign-tenant', name: 'A3 foreign' } });
  await db.factory.createMany({ data: [
    { id: factoryId, tenantId, name: 'Factory A' },
    { id: factoryB, tenantId, name: 'Factory B' },
    { id: 'a3-foreign-factory', tenantId: 'a3-foreign-tenant', name: 'Foreign' },
  ] });
  await db.employee.create({ data: { id: 'a3-mechanic', tenantId, factoryId,
    name: 'Mechanic A', workProfile: 'MECHANIC', jobRole: 'MECHANIC' } });
  await db.employee.create({ data: { id: 'a3-other-mechanic', tenantId, factoryId,
    name: 'Mechanic B', workProfile: 'MECHANIC', jobRole: 'MECHANIC' } });
  await db.user.create({ data: { id: userId, tenantId, employeeId: 'a3-mechanic',
    name: 'A3 tester', email: 'tester@a3.test' } });
  await db.userFactoryAccess.createMany({ data: [
    { tenantId, userId, factoryId }, { tenantId, userId, factoryId: factoryB },
  ] });
  await db.productionStage.createMany({ data: [
    { id: stage1, tenantId, factoryId, name: 'Stage 1', sortOrder: 1 },
    { id: stage2, tenantId, factoryId, name: 'Stage 2', sortOrder: 2 },
    { id: 'a3-stage-b', tenantId, factoryId: factoryB, name: 'Stage B', sortOrder: 1 },
    { id: 'a3-stage-foreign', tenantId: 'a3-foreign-tenant', factoryId: 'a3-foreign-factory', name: 'Foreign', sortOrder: 1 },
  ] });
  await db.factory.update({ where: { id: factoryId }, data: { warehouseHandoffStageId: stage2 } });
  await db.warehouse.createMany({ data: [
    { id: warehouse1, tenantId, factoryId, name: 'Warehouse 1' },
    { id: warehouse2, tenantId, factoryId, name: 'Warehouse 2' },
    { id: 'a3-warehouse-b', tenantId, factoryId: factoryB, name: 'Warehouse B' },
  ] });
  await db.warehouseZone.createMany({ data: [
    { id: 'a3-zone-1', tenantId, warehouseId: warehouse1, name: 'Zone 1' },
    { id: 'a3-zone-2', tenantId, warehouseId: warehouse2, name: 'Zone 2' },
  ] });
  await db.product.create({ data: { id: 'a3-product', tenantId, name: 'Product' } });
  await db.color.create({ data: { id: 'a3-color', tenantId, name: 'Color' } });
  await db.material.create({ data: { id: 'a3-material', tenantId, name: 'Material' } });
  await db.materialStock.createMany({ data: [
    { id: 'a3-material-stock-1', tenantId, factoryId, warehouseId: warehouse1,
      warehouseZoneId: 'a3-zone-1', materialId: 'a3-material', quantity: '3.000', unit: 'kg' },
    { id: 'a3-material-stock-2', tenantId, factoryId, warehouseId: warehouse2,
      warehouseZoneId: 'a3-zone-2', materialId: 'a3-material', quantity: '9.000', unit: 'kg' },
  ] });
  await db.lowStockThreshold.createMany({ data: [
    { id: 'a3-threshold-1', tenantId, warehouseId: warehouse1, materialId: 'a3-material', quantity: '2.000' },
    { id: 'a3-threshold-2', tenantId, warehouseId: warehouse2, materialId: 'a3-material', quantity: '4.000' },
  ] });
  await db.season.create({ data: { id: 'a3-season', tenantId, name: 'Season' } });
  await db.productVariant.create({ data: { id: 'a3-variant', tenantId, productId: 'a3-product',
    colorId: 'a3-color', materialId: 'a3-material', seasonId: 'a3-season' } });
  await db.stageInventory.createMany({ data: [
    { id: 'a3-inventory-1', tenantId, factoryId, productionStageId: stage1, productVariantId: 'a3-variant', quantity: 11 },
    { id: 'a3-inventory-2', tenantId, factoryId, productionStageId: stage2, productVariantId: 'a3-variant', quantity: 29 },
  ] });
  await db.stageMovement.create({ data: { id: 'a3-movement', tenantId, factoryId,
    sourceStageId: stage1, destinationStageId: stage2, productVariantId: 'a3-variant',
    quantity: 3, recordedByUserId: userId, occurredAt: new Date() } });
  await db.workerActivity.createMany({ data: [
    { id: 'a3-activity-1', tenantId, factoryId, employeeId: 'a3-mechanic',
      productionStageId: stage1, productVariantId: 'a3-variant', quantity: 3,
      baseSalaryRateAmount: '4.25', shiftPremiumAmount: '1.50', salaryRateAmount: '5.75',
      activityDate: new Date(), enteredByUserId: userId },
    { id: 'a3-activity-2', tenantId, factoryId, employeeId: 'a3-mechanic',
      productionStageId: stage2, productVariantId: 'a3-variant', quantity: 7,
      baseSalaryRateAmount: '8.00', shiftPremiumAmount: '2.00', salaryRateAmount: '10.00',
      activityDate: new Date(), enteredByUserId: userId },
  ] });
  await db.stock.createMany({ data: [
    { id: 'a3-stock-1', tenantId, factoryId, warehouseId: warehouse1,
      warehouseZoneId: 'a3-zone-1', productVariantId: 'a3-variant', quantity: 13 },
    { id: 'a3-stock-2', tenantId, factoryId, warehouseId: warehouse2,
      warehouseZoneId: 'a3-zone-2', productVariantId: 'a3-variant', quantity: 31 },
  ] });
  await db.workShift.create({ data: { id: 'a3-shift', tenantId, factoryId,
    code: 'DAY', name: 'Day', startMinute: 480, endMinute: 1200 } });
  await db.machine.createMany({ data: [
    { id: 'a3-machine-1', tenantId, factoryId, code: 'M1', name: 'Machine 1' },
    { id: 'a3-machine-2', tenantId, factoryId, code: 'M2', name: 'Machine 2' },
  ] });
  await db.machineMechanicAssignment.create({ data: { tenantId, factoryId,
    machineId: 'a3-machine-1', mechanicId: 'a3-mechanic', workShiftId: 'a3-shift',
    validFrom: new Date('2020-01-01'), assignedByUserId: userId } });
  await db.maintenanceTask.createMany({ data: [
    { id: 'a3-task-1', tenantId, factoryId, machineId: 'a3-machine-1',
      assigneeMechanicId: 'a3-mechanic', type: 'REPAIR', description: 'Assigned machine', createdByUserId: userId },
    { id: 'a3-task-2', tenantId, factoryId, machineId: 'a3-machine-2',
      assigneeMechanicId: 'a3-mechanic', type: 'REPAIR', description: 'Unassigned machine', createdByUserId: userId },
  ] });
  const keys = ['warehouse.view', 'warehouse.write', 'warehouse.receipt.create',
    'production.view', 'production.write', 'production.movement.create',
    'production.approve', 'production.compensation.view', 'machines.view', 'maintenance.view'];
  for (const key of keys) await db.permission.upsert({ where: { key },
    create: { key, name: key }, update: {} });
  async function grant(name, key, mode, factory, selected) {
    const role = await db.role.create({ data: { tenantId, name } });
    const permission = await db.permission.findUniqueOrThrow({ where: { key } });
    const binding = await db.userRole.create({ data: { tenantId, userId, roleId: role.id,
      scopeKind: 'FACTORY', factoryId: factory } });
    await db.rolePermission.create({ data: { tenantId, roleId: role.id,
      permissionId: permission.id, scopeMode: mode } });
    if (mode === 'STAGE_SELECTED') await db.roleBindingStageScope.create({ data: {
      tenantId, factoryId: factory, bindingId: binding.id, stageId: selected,
    } });
    if (mode === 'WAREHOUSE_SELECTED') await db.roleBindingWarehouseScope.create({ data: {
      tenantId, factoryId: factory, bindingId: binding.id, warehouseId: selected,
    } });
    return { role, binding };
  }
  await grant('Write W1', 'warehouse.write', 'WAREHOUSE_SELECTED', factoryId, warehouse1);
  await grant('Receipt W1', 'warehouse.receipt.create', 'WAREHOUSE_SELECTED', factoryId, warehouse1);
  await grant('Read W2', 'warehouse.view', 'WAREHOUSE_SELECTED', factoryId, warehouse2);
  const s1 = await grant('View S1', 'production.view', 'STAGE_SELECTED', factoryId, stage1);
  await grant('Move S1', 'production.movement.create', 'STAGE_SELECTED', factoryId, stage1);
  await grant('Approve S1', 'production.approve', 'STAGE_SELECTED', factoryId, stage1);
  await grant('Assigned machines', 'machines.view', 'ASSIGNED', factoryId);
  await grant('Assigned task view', 'maintenance.view', 'ASSIGNED', factoryId);
  await grant('Read B', 'warehouse.view', 'FACTORY_ALL', factoryB);
  const session = await service.load(context);

  check('PW-01 B read exists, B write denied',
    service.scope({ ...session, context: { ...context, activeFactoryId: factoryB } }, 'warehouse.view', 'WAREHOUSE').kind === 'ALL' &&
    (() => { try { service.scope({ ...session, context: { ...context, activeFactoryId: factoryB } }, 'warehouse.write', 'WAREHOUSE'); return false; } catch { return true; } })());
  check('PW-02 write W1 and read W2 never cross-union',
    service.scope(session, 'warehouse.write', 'WAREHOUSE').kind === 'SELECTED' &&
    service.scope(session, 'warehouse.write', 'WAREHOUSE').ids.includes(warehouse1) &&
    !service.scope(session, 'warehouse.write', 'WAREHOUSE').ids.includes(warehouse2));
  const stock = await service.stockPage(session);
  check('PW-05 selected warehouse read filters unrelated stock', stock.total === 1 && stock.data[0].warehouseId === warehouse2);
  await service.assertWarehouse(session, warehouse1, 'warehouse.receipt.create');
  await service.assertReceiptTarget(session, 'a3-zone-1');
  await assert.rejects(() => service.assertWarehouse(session, warehouse2, 'warehouse.receipt.create'), (error) => error.getStatus?.() === 404);
  await assert.rejects(() => service.assertReceiptTarget(session, 'a3-zone-2'), (error) => error.getStatus?.() === 404);
  check('PW-05 target receipt warehouse eligibility is object scoped', true);
  const inventory = await service.stageInventoryPage(session);
  await assert.rejects(() => service.assertStageInventory(session, 'a3-inventory-2'), (error) => error.getStatus?.() === 404);
  check('PW-03 stage inventory list and detail exclude S2', inventory.total === 1 && inventory.data[0].productionStageId === stage1);
  const movement = await db.stageMovement.findMany({ where: pwWhere.stageMovement(service.scope(session, 'production.view', 'STAGE')) });
  check('PW-04 movement uses source, destination stock stays hidden', movement.length === 1 && inventory.total === 1);
  await assert.rejects(() => db.roleBindingStageScope.create({ data: {
    tenantId, factoryId, bindingId: s1.binding.id, stageId: 'a3-stage-b',
  } }));
  await assert.rejects(() => service.assertMachine(session, 'a3-machine-2', 'machines.view'), (error) => error.getStatus?.() === 404);
  check('PW-06 foreign or out-of-scope identifiers rejected', true);
  const stageScope = service.scope(session, 'production.view', 'STAGE');
  const searched = await db.stageInventory.count({ where: { ...pwWhere.stageInventory(stageScope), productVariantId: 'a3-variant' } });
  check('PW-07 page, count and search share scoped predicate', inventory.total === searched && searched === 1);
  check('PW-08 aggregate filters before sum', (await service.stageQuantityTotal(session)) === 11);
  const activities = await service.workerActivityPage(session);
  check('PW-09 quantity-only response omits all money', activities.total === 1 &&
    activities.data[0].compensation.visibility === 'hidden' && !JSON.stringify(activities).includes('5.75'));
  const privateRow = await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' } });
  check('PW-10 private wage snapshot survives redacted projection', privateRow.salaryRateAmount.toString() === '5.75');
  const machine = await service.machinePage(session);
  check('PW-12 ASSIGNED uses active real assignment', machine.total === 1 && machine.data[0].id === 'a3-machine-1');
  const tasks = await service.maintenanceTaskPage(session);
  await assert.rejects(() => service.assertTask(session, 'a3-task-2', 'maintenance.view'),
    (error) => error.getStatus?.() === 404);
  check('PW-12 assigned task cannot borrow ownership of an unassigned machine',
    tasks.total === 1 && tasks.data[0].id === 'a3-task-1');
  check('PW-13 partial stage cannot accept full shift', (() => {
    try { service.scope(session, 'production.approve', 'FACTORY'); return false; } catch { return true; }
  })());
  const observer = new A2ShadowService(db);
  await observer.observe({ operationId: 'WarehouseController.getStock', context,
    requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true });
  const shadow = await db.authorizationShadowStat.findFirst({ where: { tenantId,
    operationId: 'WarehouseController.getStock' } });
  check('PW-15 shadow records target stricter and leaves legacy authority intact', shadow?.classification === 'TARGET_STRICTER');
  for (const operationId of ['WarehouseController.getMaterialStock',
    'WarehouseController.getZones', 'WarehouseController.getLowStockThresholds']) {
    await observer.observe({ operationId, context,
      requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true });
    const stat = await db.authorizationShadowStat.findFirst({ where: { tenantId, operationId } });
    check(`PW-15 ${operationId} records scoped row-set mismatch`, stat?.classification === 'TARGET_STRICTER');
  }
  let failureStat, timeoutStat;
  const failureObserver = new A2ShadowService({ userRole: { findMany: async () => {
    throw new Error('private salary 999999');
  } }, authorizationShadowStat: { upsert: async (value) => { failureStat = value.create; } } });
  await failureObserver.observe({ operationId: 'WarehouseController.getStock', context,
    requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true });
  const timeoutObserver = new A2ShadowService({ userRole: { findMany: async () =>
    new Promise((resolve) => setTimeout(() => resolve([]), 500)) },
  authorizationShadowStat: { upsert: async (value) => { timeoutStat = value.create; } } });
  await timeoutObserver.observe({ operationId: 'WarehouseController.getStock', context,
    requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true });
  check('PW-16 shadow error and timeout retain safe fixed telemetry',
    failureStat?.classification === 'SHADOW_ERROR' && failureStat.lastErrorClass === 'EVALUATOR_ERROR' &&
    timeoutStat?.classification === 'SHADOW_ERROR' && timeoutStat.lastErrorClass === 'EVALUATOR_TIMEOUT' &&
    !String(failureStat.operationId).includes('999999'));
  check('PW-20 unknown mapping never becomes FACTORY_ALL', compilePwScope({
    action: 'warehouse.write', resource: 'WAREHOUSE', tenantId, factoryId, userId,
    membershipFactoryIds: [factoryId], bindings: [{ roleArchived: false,
      scopeKind: null, factoryId: null, grants: [{ key: 'warehouse.write', scopeMode: null }],
      stageIds: [], warehouseIds: [] }],
  }).status === 'UNKNOWN_MAPPING');
  await grant('View S2', 'production.view', 'STAGE_SELECTED', factoryId, stage2);
  const comp = await grant('Comp S1', 'production.compensation.view', 'STAGE_SELECTED', factoryId, stage1);
  const mixed = await service.workerActivityPage(await service.load(context));
  check('PW-11 compensation scope does not follow wider quantity scope', mixed.total === 2 &&
    mixed.data.find((row) => row.productionStageId === stage1)?.compensation.visibility === 'visible' &&
    mixed.data.find((row) => row.productionStageId === stage2)?.compensation.visibility === 'hidden');
  const beforeRevocation = (await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).authorizationRevision.toString();
  const auth = new AuthService(db, {}, {});
  const me = await auth.buildMeResponse({ ...context, authorizationRevision: beforeRevocation });
  check('PW-18 accessV2 exposes a string revision and scoped UX hints',
    me.accessV2.schemaVersion === 2 && me.accessV2.authorizationRevision === beforeRevocation &&
    me.accessV2.scopeSummary.partial === true && me.accessV2.activeFactoryId === factoryId);
  await db.rolePermission.deleteMany({ where: { tenantId, roleId: comp.role.id } });
  check('PW-17 revoked grant absent after new policy load',
    (await service.workerActivityPage(await service.load(context))).data.every((row) => row.compensation.visibility === 'hidden'));
  await assert.rejects(() => service.authorizedTransaction({ ...context, authorizationRevision: beforeRevocation },
    async () => true), (error) => error.getStatus?.() === 409);
  const currentRevision = (await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).authorizationRevision.toString();
  check('PW-17 stale mutation revision fails under tenant row lock',
    await service.authorizedTransaction({ ...context, authorizationRevision: currentRevision }, async (_tx, fresh) =>
      fresh.bindings.length === (await service.load(context)).bindings.length));
  check('PW-19 historical wage snapshot unchanged by policy reads',
    (await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' } })).salaryRateAmount.toString() === '5.75');
  const mutationContext = { ...context, authorizationRevision: currentRevision };
  const move = () => service.authorizedTransaction(mutationContext, async (tx, fresh) => {
    await service.assertSourceStage(fresh, stage1, 'production.movement.create', tx);
    const changed = await tx.stageInventory.updateMany({ where: { id: 'a3-inventory-1', tenantId,
      factoryId, quantity: { gte: 8 } }, data: { quantity: { decrement: 8 } } });
    if (changed.count !== 1) throw new Error('INSUFFICIENT_STAGE_STOCK');
    await tx.stageInventory.update({ where: { id: 'a3-inventory-2' }, data: { quantity: { increment: 8 } } });
    return 'move';
  });
  const receipt = () => service.authorizedTransaction(mutationContext, async (tx, fresh) => {
    await service.assertReceiptTarget(fresh, 'a3-zone-1', tx);
    const changed = await tx.stageInventory.updateMany({ where: { id: 'a3-inventory-2', tenantId,
      factoryId, quantity: { gte: 5 } }, data: { quantity: { decrement: 5 } } });
    if (changed.count !== 1) throw new Error('INSUFFICIENT_HANDOFF_STOCK');
    await tx.stock.update({ where: { id: 'a3-stock-1' }, data: { quantity: { increment: 5 } } });
    return 'receipt';
  });
  const concurrent = await Promise.allSettled([move(), move(), receipt()]);
  const moved = concurrent.filter((row) => row.status === 'fulfilled' && row.value === 'move').length;
  const received = concurrent.filter((row) => row.status === 'fulfilled' && row.value === 'receipt').length;
  const [sourceAfter, destinationAfter, stockAfter] = await Promise.all([
    db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-1' } }),
    db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-2' } }),
    db.stock.findUniqueOrThrow({ where: { id: 'a3-stock-1' } }),
  ]);
  check('PW-14 concurrent guarded movement/receipt commits atomically in PostgreSQL',
    moved <= 1 && received <= 1 && sourceAfter.quantity === 11 - 8 * moved &&
    destinationAfter.quantity === 29 + 8 * moved - 5 * received &&
    stockAfter.quantity === 13 + 5 * received &&
    sourceAfter.quantity >= 0 && destinationAfter.quantity >= 0);
  console.log(`A3 PostgreSQL assertions: ${passed}`);
} finally {
  await db.$disconnect();
}
