// C3c-1: actual Nest controller, A3 policy and MachineService on a migrated disposable A3 database.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { Global, Module, ValidationPipe } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaModule } = require('../dist/src/prisma/prisma.module.js');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { MachineModule } = require('../dist/src/modules/machine/machine.module.js');
const { MachineController } = require('../dist/src/modules/machine/machine.controller.js');
const { ProductionModule } = require('../dist/src/modules/production/production.module.js');
const { ProductionController } = require('../dist/src/modules/production/production.controller.js');
const { WarehouseModule } = require('../dist/src/modules/warehouse/warehouse.module.js');
const { WarehouseController } = require('../dist/src/modules/warehouse/warehouse.controller.js');
const { PW_C3C_MACHINE_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3c-machine.port.js');
const { PwC3cMachineService } = require('../dist/src/modules/identity/authorization/pw-c3c-machine.service.js');
const { PW_C3C_QUALITY_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3c-quality.port.js');
const { PwC3cQualityService } = require('../dist/src/modules/identity/authorization/pw-c3c-quality.service.js');
const { PW_C3C_PRODUCTION_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3c-production.port.js');
const { PwC3cProductionService } = require('../dist/src/modules/identity/authorization/pw-c3c-production.service.js');
const { PW_C3C_WAREHOUSE_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3c-warehouse.port.js');
const { PwC3cWarehouseService } = require('../dist/src/modules/identity/authorization/pw-c3c-warehouse.service.js');
const { PW_C3B_TARGET_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3b-mutation.port.js');
const { PwC3bMutationService } = require('../dist/src/modules/identity/authorization/pw-c3b-mutation.service.js');
const { PW_C3A_TARGET_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3a-mutation.port.js');
const { PwC3aMutationService } = require('../dist/src/modules/identity/authorization/pw-c3a-mutation.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const { validationExceptionFactory } = require('../dist/src/common/pipes/validation-exception.factory.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('C3c-1 requires a migrated local disposable A3 database.');
class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, MachineModule, ProductionModule, WarehouseModule],
  providers: [{ provide: PW_C3C_MACHINE_MUTATION, useClass: PwC3cMachineService },
    { provide: PW_C3C_QUALITY_MUTATION, useClass: PwC3cQualityService },
    { provide: PW_C3C_PRODUCTION_MUTATION, useClass: PwC3cProductionService },
    { provide: PW_C3C_WAREHOUSE_MUTATION, useClass: PwC3cWarehouseService },
    { provide: PW_C3B_TARGET_MUTATION, useClass: PwC3bMutationService },
    { provide: PW_C3A_TARGET_MUTATION, useClass: PwC3aMutationService }],
  exports: [PW_C3C_MACHINE_MUTATION, PW_C3C_QUALITY_MUTATION,
    PW_C3C_PRODUCTION_MUTATION, PW_C3C_WAREHOUSE_MUTATION,
    PW_C3B_TARGET_MUTATION, PW_C3A_TARGET_MUTATION] })(TargetModule);
const db = new PrismaClient({ adapter: createPrismaAdapter(),
  log: [{ emit: 'event', level: 'query' }] });
let queryCount = 0;
db.$on('query', () => { queryCount++; });
const tenantId = 'a3-tenant', factoryId = 'a3-factory-a';
let passed = 0;
function check(label, value) { assert.ok(value, label); passed++; console.log(`PASS ${label}`); }
async function waitForLock(client, predicate, label) {
  for (let n = 0; n < 300; n++) {
    if (await predicate(client)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
function token(user) { return jwt.sign({ tenantId },
  process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: user, expiresIn: 900 }); }
async function boot(target) {
  const builder = Test.createTestingModule({ imports: target ? [TargetModule, AppModule] : [AppModule] });
  builder.overrideProvider(PrismaService).useValue(db);
  const mod = await builder.compile();
  check(target ? 'C3c-1 trusted machine port present' : 'C3c-1 production AppModule lacks port',
    Boolean(mod.get(MachineController).targetMutation) === target);
  check(target ? 'C3c-2 trusted quality port present' : 'C3c-2 production AppModule lacks port',
    Boolean(mod.get(MachineController).targetQuality) === target);
  check(target ? 'C3c-3 trusted production port present' : 'C3c-3 production AppModule lacks port',
    Boolean(mod.get(ProductionController).targetC3c) === target);
  check(target ? 'C3c-4 trusted warehouse port present' : 'C3c-4 production AppModule lacks port',
    Boolean(mod.get(WarehouseController).targetC3c) === target);
  const app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true,
    forbidNonWhitelisted: true, exceptionFactory: validationExceptionFactory }));
  await app.init(); await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl() };
}
async function call(base, path, body, user, method = 'POST', extra = {}) {
  const started = performance.now(), beforeQueries = queryCount;
  const res = await fetch(base + path, { method, headers: {
    authorization: `Bearer ${token(user)}`, 'x-factory-id': factoryId,
    'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  const result = { status: res.status, body: await res.json(),
    ms: +(performance.now() - started).toFixed(3), queries: queryCount - beforeQueries };
  return result;
}
async function grant(user, name, key, mode) {
  const permission = await db.permission.upsert({ where: { key },
    create: { key, name: key }, update: {} });
  const role = await db.role.create({ data: { tenantId, name } });
  await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode: mode } });
  const binding = await db.userRole.create({ data: { tenantId, userId: user,
    roleId: role.id, scopeKind: 'FACTORY', factoryId } });
  return binding;
}
let target, legacy;
try {
  const admin = 'pwc3c-machine-admin';
  await db.user.create({ data: { id: admin, tenantId, name: 'Machine admin',
    email: 'pwc3c-machine-admin@disposable.local' } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: admin, factoryId } });
  await grant(admin, 'c3c-machine-admin', 'machines.write', 'FACTORY_ALL');
  await grant(admin, 'c3c-machine-rate', 'machines.rates.manage', 'FACTORY_ALL');
  await grant('a3-user', 'c3c-machine-assigned', 'machines.write', 'ASSIGNED');
  await grant('a3-user', 'c3c-maintenance-legacy', 'maintenance.write', 'ASSIGNED');
  await grant('a3-user', 'c3c-maintenance-assign', 'maintenance.task.assign', 'ASSIGNED');
  await grant('a3-user', 'c3c-maintenance-update', 'maintenance.task.update', 'ASSIGNED');
  await grant(admin, 'c3c-quality-legacy', 'quality.write', 'FACTORY_ALL');
  await grant(admin, 'c3c-quality-config', 'quality.configuration.manage', 'FACTORY_ALL');
  await grant(admin, 'c3c-production-approve', 'production.approve', 'FACTORY_ALL');
  await grant(admin, 'c3c-run-manage', 'production.runs.manage', 'FACTORY_ALL');
  await grant(admin, 'c3c-production-write', 'production.write', 'FACTORY_ALL');
  await grant(admin, 'c3c-shift-submit', 'production.shift.submit', 'FACTORY_ALL');
  await grant(admin, 'c3c-shift-accept', 'production.shift.accept', 'FACTORY_ALL');
  await grant('a3-user', 'c3c-quality-assigned', 'quality.write', 'ASSIGNED');
  await grant('a3-user', 'c3c-quality-measure', 'quality.measurements.write', 'ASSIGNED');
  await grant('a3-user', 'c3c-quality-hold-legacy', 'production.write', 'FACTORY_ALL');
  await grant('a3-user', 'c3c-quality-hold', 'production.run.hold', 'ASSIGNED');
  await grant('a3-user', 'c3c-defect-legacy', 'production.write', 'FACTORY_ALL');
  await grant('a3-user', 'c3c-intake-assigned', 'production.output.receive', 'ASSIGNED');
  const defectBinding = await grant('a3-user', 'c3c-defect-stage',
    'production.defect.create', 'STAGE_SELECTED');
  await db.roleBindingStageScope.create({ data: { tenantId, factoryId,
    bindingId: defectBinding.id, stageId: 'a3-stage-1' } });
  await grant('a3-user', 'c3c-warehouse-legacy', 'warehouse.write', 'FACTORY_ALL');
  for (const [name, key] of [['receipt', 'warehouse.material_receipt.create'],
    ['threshold', 'warehouse.threshold.manage'], ['correction', 'warehouse.correction.create']]) {
    const binding = await grant('a3-user', `c3c-warehouse-${name}`, key, 'WAREHOUSE_SELECTED');
    await db.roleBindingWarehouseScope.create({ data: { tenantId, factoryId,
      bindingId: binding.id, warehouseId: 'a3-warehouse-1' } });
  }
  await grant(admin, 'c3c-finished-receipt', 'warehouse.receipt.create', 'FACTORY_ALL');
  await grant(admin, 'c3c-admin-warehouse-legacy', 'warehouse.write', 'FACTORY_ALL');
  target = await boot(true); legacy = await boot(false);

  const before = await db.machine.count({ where: { tenantId, factoryId } });
  const deniedCreate = await call(target.base, '/machines', { code: 'C3C-DENY', name: 'Denied' }, 'a3-user');
  check('C3C-01 assigned cannot create an unowned machine', deniedCreate.status === 403 &&
    await db.machine.count({ where: { tenantId, factoryId } }) === before);
  const created = await call(target.base, '/machines', { code: 'C3C-NEW', name: 'C3c machine' }, admin);
  check('C3C-01 factory grant creates machine with safe v2 ack', created.status === 201 &&
    created.body.contractVersion === 2 && !!created.body.data.machineId &&
    await db.machine.count({ where: { tenantId, factoryId } }) === before + 1);
  const updated = await call(target.base, '/machines/a3-machine-1',
    { code: 'M1', name: 'Assigned machine', status: 'ACTIVE' }, 'a3-user', 'PATCH');
  check('C3C-01 assigned actor updates only active assigned machine', updated.status === 200 &&
    updated.body.data.machineId === 'a3-machine-1');
  const foreignUpdate = await call(target.base, '/machines/a3-machine-2',
    { code: 'M2', name: 'Forbidden', status: 'ACTIVE' }, 'a3-user', 'PATCH');
  check('C3C-01 foreign assignment update denied without effect', foreignUpdate.status === 404 &&
    (await db.machine.findUniqueOrThrow({ where: { id: 'a3-machine-2' } })).name === 'Machine 2');
  const assignment = { machineId: 'a3-machine-2', mechanicId: 'a3-other-mechanic',
    workShiftId: 'a3-shift', validFrom: new Date(Date.now() - 60000).toISOString() };
  const deniedAssignment = await call(target.base, '/machines/assignments', assignment, 'a3-user');
  check('C3C-02 assigned actor cannot bootstrap assignment on foreign machine',
    deniedAssignment.status === 404 && await db.machineMechanicAssignment.count({
      where: { tenantId, machineId: 'a3-machine-2' } }) === 0);
  const assigned = await call(target.base, '/machines/assignments', assignment, admin);
  check('C3C-02 factory grant creates assignment through locked parent', assigned.status === 201 &&
    assigned.body.contractVersion === 2 && assigned.body.data.machineId === 'a3-machine-2');
  const raceMachine = await call(target.base, '/machines',
    { code: 'C3C-RACE', name: 'Concurrent assignment' }, admin);
  const raceAssignment = { ...assignment, machineId: raceMachine.body.data.machineId };
  const raceResults = await Promise.all([1, 2].map(() =>
    call(target.base, '/machines/assignments', raceAssignment, admin)));
  check('C3C-02 concurrent overlapping assignment commits once',
    raceResults.filter((r) => r.status === 201).length === 1 &&
    raceResults.filter((r) => r.status === 409).length === 1 &&
    await db.machineMechanicAssignment.count({ where: { tenantId,
      machineId: raceMachine.body.data.machineId } }) === 1);
  const rateBody = { productId: 'a3-product', workRole: 'MECHANIC', amount: 8.25,
    effectiveFrom: '2020-01-01T00:00:00.000Z' };
  const deniedRate = await call(target.base, '/machines/piece-rates', rateBody, 'a3-user');
  check('C3C-09 assigned actor cannot manage factory rate', deniedRate.status === 403);
  const rate = await call(target.base, '/machines/piece-rates', rateBody, admin);
  check('C3C-08/09 target rate ack has no monetary disclosure', rate.status === 201 &&
    rate.body.contractVersion === 2 && !JSON.stringify(rate.body).includes('8.25') &&
    (await db.machinePieceRate.findUniqueOrThrow({ where: { id: rate.body.data.rateId } })).amount.toString() === '8.25');
  const publicResponse = await call(legacy.base, '/machines', { code: 'C3C-PUBLIC', name: 'Legacy' },
    admin, 'POST', { 'x-target-mutation': 'true' });
  check('C3C-22/23 public header cannot activate target; v1 response retained',
    publicResponse.status === 201 && !('contractVersion' in publicResponse.body) &&
    !!publicResponse.body.data.id);
  const taskBody = { machineId: 'a3-machine-1', assigneeMechanicId: 'a3-mechanic',
    type: 'REPAIR', priority: 'MEDIUM', description: 'C3c assigned task' };
  const task = await call(target.base, '/machines/tasks', taskBody, 'a3-user');
  check('C3C-05 assigned actor creates task on owned machine', task.status === 201 &&
    task.body.contractVersion === 2 && task.body.data.machineId === 'a3-machine-1');
  const alienTask = await call(target.base, '/machines/tasks',
    { ...taskBody, machineId: 'a3-machine-2' }, 'a3-user');
  check('C3C-05 assignee cannot widen to another machine', alienTask.status === 404);
  const ownUpdate = await call(target.base, `/machines/tasks/${task.body.data.taskId}`,
    { status: 'IN_PROGRESS' }, 'a3-user', 'PATCH');
  check('C3C-05 own task update uses same transaction', ownUpdate.status === 200 &&
    ownUpdate.body.data.status === 'IN_PROGRESS');
  const alienUpdate = await call(target.base, '/machines/tasks/a3-task-2',
    { status: 'IN_PROGRESS' }, 'a3-user', 'PATCH');
  check('C3C-05 foreign machine task update denied without effect', alienUpdate.status === 404 &&
    (await db.maintenanceTask.findUniqueOrThrow({ where: { id: 'a3-task-2' } })).status === 'OPEN');
  const slotsBody = { workShiftId: 'a3-shift', slots: [
    { slotNumber: 1, minuteOffset: 15 }, { slotNumber: 2, minuteOffset: 60 },
    { slotNumber: 3, minuteOffset: 120 }] };
  const slots = await call(target.base, '/machines/inspection-slots', slotsBody, admin);
  check('C3C-Q factory grant configures exact shift with safe ack', slots.status === 201 &&
    slots.body.contractVersion === 2 && slots.body.data.slotCount === 3);
  const foreignSlots = await call(target.base, '/machines/inspection-slots',
    { ...slotsBody, workShiftId: 'a3-shift-foreign' }, admin);
  check('C3C-Q foreign shift cannot get slots', foreignSlots.status === 400);
  const handoff = await call(target.base, '/production/warehouse-handoff-stage',
    { productionStageId: 'a3-stage-1' }, admin, 'PATCH');
  check('C3C-S factory grant changes handoff stage with safe ack',
    handoff.status === 200 && handoff.body.contractVersion === 2 &&
    (await db.factory.findUniqueOrThrow({ where: { id: factoryId } })).warehouseHandoffStageId === 'a3-stage-1');
  const handoffDenied = await call(target.base, '/production/warehouse-handoff-stage',
    { productionStageId: 'a3-stage-2' }, 'a3-user', 'PATCH');
  check('C3C-S no approve grant cannot change handoff stage', handoffDenied.status === 403 &&
    (await db.factory.findUniqueOrThrow({ where: { id: factoryId } })).warehouseHandoffStageId === 'a3-stage-1');
  const spec = await db.productMeasurementSpecification.create({ data: {
    tenantId, productId: 'a3-product', version: 1, status: 'ACTIVE',
    effectiveFrom: new Date('2020-01-01'), createdByUserId: admin,
    metrics: { create: { code: 'WIDTH', name: 'Width', unit: 'mm',
      target: 10, min: 9, max: 11, displayOrder: 1 } },
  }, include: { metrics: true } });
  const metricId = spec.metrics[0].id;
  const run = await db.productionRun.create({ data: { tenantId, factoryId,
    machineId: 'a3-machine-1', productVariantId: 'a3-variant',
    operatorEmployeeId: 'a3-mechanic', mechanicEmployeeId: 'a3-mechanic',
    workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: admin } });
  const slot = await db.inspectionScheduleSlot.findFirstOrThrow({ where: {
    tenantId, factoryId, workShiftId: 'a3-shift', slotNumber: 1 } });
  const round = await db.inspectionRound.create({ data: { tenantId, factoryId,
    machineId: 'a3-machine-1', productionRunId: run.id,
    mechanicEmployeeId: 'a3-mechanic', specificationId: spec.id,
    scheduleSlotId: slot.id, scheduledAt: new Date(), dedupeKey: 'c3c-quality-round' } });
  const invalidRound = await call(target.base,
    '/machines/inspection-rounds/missing/measurements',
    { measurements: [{ metricId, value: 12 }] }, 'a3-user');
  check('C3C-Q missing round has no measurements', invalidRound.status === 404);
  const measured = await call(target.base,
    `/machines/inspection-rounds/${round.id}/measurements`,
    { measurements: [{ metricId, value: 12 }] }, 'a3-user');
  check('C3C-Q assigned measurement creates attention issue atomically',
    measured.status === 201 && measured.body.contractVersion === 2 &&
    measured.body.data.status === 'ATTENTION' &&
    await db.qualityIssue.count({ where: { tenantId, inspectionRoundId: round.id } }) === 1);
  const savedMeasurement = await db.inspectionMeasurement.findFirstOrThrow({ where: {
    tenantId, roundId: round.id } });
  const replayMeasurement = await call(target.base,
    `/machines/inspection-rounds/${round.id}/measurements`,
    { measurements: [{ metricId, value: 10 }] }, 'a3-user');
  const retainedMeasurement = await db.inspectionMeasurement.findFirstOrThrow({ where: {
    tenantId, roundId: round.id } });
  check('C3C-Q completed round cannot rewrite historical measurement',
    replayMeasurement.status === 409 && retainedMeasurement.id === savedMeasurement.id &&
    retainedMeasurement.value.toString() === savedMeasurement.value.toString() &&
    await db.inspectionMeasurement.count({ where: { tenantId, roundId: round.id } }) === 1);
  const issue = await db.qualityIssue.findFirstOrThrow({ where: {
    tenantId, inspectionRoundId: round.id } });
  const held = await call(target.base, `/machines/quality-issues/${issue.id}/hold`, {}, 'a3-user');
  check('C3C-Q assigned hold changes linked running run', held.status === 201 &&
    held.body.contractVersion === 2 &&
    (await db.productionRun.findUniqueOrThrow({ where: { id: run.id } })).status === 'HOLD');
  const heldAgain = await call(target.base, `/machines/quality-issues/${issue.id}/hold`, {}, 'a3-user');
  check('C3C-Q hold cannot repeat after state changed', heldAgain.status === 409);
  const rechecked = await call(target.base, `/machines/quality-issues/${issue.id}/recheck`,
    { measurements: [{ metricId, value: 10 }] }, 'a3-user');
  check('C3C-Q assigned recheck resolves issue with linked round',
    rechecked.status === 201 && rechecked.body.contractVersion === 2 &&
    rechecked.body.data.status === 'RESOLVED' &&
    await db.inspectionRound.count({ where: { tenantId, dedupeKey: `quality-recheck:${issue.id}` } }) === 1);
  const secondIssue = await db.qualityIssue.create({ data: { tenantId, factoryId,
    inspectionRoundId: round.id, machineId: 'a3-machine-1', productionRunId: run.id,
    mechanicEmployeeId: 'a3-mechanic', details: [], recheckDueAt: new Date() } });
  const directResolve = await call(target.base,
    `/machines/quality-issues/${secondIssue.id}/resolve`, { note: 'Checked' }, 'a3-user');
  check('C3C-Q assigned resolver closes issue without leaking detail',
    directResolve.status === 201 && directResolve.body.data.status === 'RESOLVED' &&
    !JSON.stringify(directResolve.body).includes('details'));
  const resolved = await call(target.base, `/machines/quality-issues/${issue.id}/resolve`, {}, 'a3-user');
  check('C3C-Q resolved issue cannot be resolved again', resolved.status === 409);
  const wipBefore = await db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-1' } });
  const wagesBefore = await db.workerActivity.count({ where: { tenantId, factoryId } });
  const defect = await call(target.base, '/production/defects',
    { stageId: 'a3-stage-1', employeeId: 'a3-mechanic', productVariantId: 'a3-variant',
      quantity: 1, reason: 'C3c quality observation' }, 'a3-user');
  check('C3C-13 selected-stage defect records observation only', defect.status === 201 &&
    defect.body.contractVersion === 2 && !!defect.body.data.defectId &&
    (await db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-1' } })).quantity === wipBefore.quantity &&
    await db.workerActivity.count({ where: { tenantId, factoryId } }) === wagesBefore);
  const deniedDefect = await call(target.base, '/production/defects',
    { stageId: 'a3-stage-2', quantity: 1, reason: 'C3c unauthorized stage' }, 'a3-user');
  check('C3C-13 selected-stage defect cannot use foreign stage', deniedDefect.status === 404);
  const receiptBody = { materialId: 'a3-material', quantity: '1.000', unit: 'kg',
    warehouseZoneId: 'a3-zone-1' };
  const receipt = await call(target.base, '/warehouse/material-receipts', receiptBody, 'a3-user');
  check('C3C-14 selected warehouse receipt writes stock and ledger', receipt.status === 201 &&
    receipt.body.contractVersion === 2 && !!receipt.body.data.stockMovementId);
  const foreignReceipt = await call(target.base, '/warehouse/material-receipts',
    { ...receiptBody, warehouseZoneId: 'a3-zone-2' }, 'a3-user');
  check('C3C-14 selected warehouse cannot receive into other warehouse', foreignReceipt.status === 404);
  const threshold = await call(target.base, '/warehouse/low-stock-thresholds',
    { warehouseId: 'a3-warehouse-1', materialId: 'a3-material', quantity: '5.000' },
    'a3-user', 'PUT');
  check('C3C-16 selected warehouse threshold update succeeds', threshold.status === 200 &&
    threshold.body.contractVersion === 2 && threshold.body.data.warehouseId === 'a3-warehouse-1');
  const deniedThreshold = await call(target.base, '/warehouse/low-stock-thresholds',
    { warehouseId: 'a3-warehouse-2', materialId: 'a3-material', quantity: '8.000' },
    'a3-user', 'PUT');
  check('C3C-16 other warehouse threshold cannot mutate', deniedThreshold.status === 404 &&
    (await db.lowStockThreshold.findUniqueOrThrow({ where: { id: 'a3-threshold-2' } })).quantity.toString() === '4');
  const correctionBody = { itemType: 'MATERIAL', materialId: 'a3-material',
    warehouseZoneId: 'a3-zone-1', newQuantity: '2.000', reason: 'C3c stock correction' };
  const correction = await call(target.base, '/warehouse/stock-corrections',
    correctionBody, 'a3-user');
  check('C3C-15 material correction and ledger share transaction', correction.status === 201 &&
    correction.body.contractVersion === 2 && correction.body.data.afterQuantity === '2');
  const deniedCorrection = await call(target.base, '/warehouse/stock-corrections',
    { ...correctionBody, warehouseZoneId: 'a3-zone-2' }, 'a3-user');
  check('C3C-15 foreign warehouse correction denied without effect', deniedCorrection.status === 404 &&
    (await db.materialStock.findUniqueOrThrow({ where: { id: 'a3-material-stock-2' } })).quantity.toString() === '9');
  const productCorrection = await call(target.base, '/warehouse/stock-corrections',
    { itemType: 'PRODUCT', productVariantId: 'a3-variant',
      warehouseZoneId: 'a3-zone-1', newQuantity: '14', reason: 'Counted product' }, 'a3-user');
  check('C3C-15 product correction uses scoped warehouse transaction',
    productCorrection.status === 201 && productCorrection.body.contractVersion === 2 &&
    String(productCorrection.body.data.afterQuantity) === '14');
  await db.productionRun.update({ where: { id: run.id }, data: { status: 'COMPLETED' } });
  await db.productionStage.create({ data: { id: 'c3c-empty-stage', tenantId,
    factoryId, name: 'Empty handoff stage', sortOrder: 99 } });
  await call(target.base, '/production/warehouse-handoff-stage',
    { productionStageId: 'c3c-empty-stage' }, admin, 'PATCH');
  const shiftBody = { workShiftId: 'a3-shift', workDate: '2020-01-01' };
  const submitDenied = await call(target.base, '/production/shift-reconciliations/submit',
    shiftBody, 'a3-user');
  check('C3C-S partial grant cannot submit full shift', submitDenied.status === 403);
  const submitted = await call(target.base, '/production/shift-reconciliations/submit',
    shiftBody, admin);
  check('C3C-S factory grant submits full shift with safe ack', submitted.status === 201 &&
    submitted.body.contractVersion === 2 && submitted.body.data.status === 'READY_FOR_HANDOVER');
  const returned = await call(target.base, '/production/shift-reconciliations/return',
    { ...shiftBody, reason: 'Review again' }, admin);
  check('C3C-S return uses submit grant and moves state to OPEN', returned.status === 201 &&
    returned.body.data.status === 'OPEN');
  const resubmitted = await call(target.base, '/production/shift-reconciliations/submit',
    shiftBody, admin);
  check('C3C-S re-submit after return retains record', resubmitted.status === 201 &&
    resubmitted.body.data.reconciliationId === submitted.body.data.reconciliationId);
  const accepts = await Promise.all([1, 2].map(() => call(target.base,
    '/production/shift-reconciliations/accept', { ...shiftBody, reason: 'Accepted' }, admin)));
  console.log('C3C-S concurrent statuses', accepts.map((r) => r.status).join(','));
  check('C3C-S concurrent accept commits once',
    accepts.filter((r) => r.status === 201 && r.body.data?.status === 'ACCEPTED').length === 1 &&
    accepts.filter((r) => r.status === 409).length === 1);
  const doubleAccept = await call(target.base, '/production/shift-reconciliations/accept',
    { ...shiftBody, reason: 'Again' }, admin);
  check('C3C-S double accept rejected', doubleAccept.status === 409);
  const shadow = new A2ShadowService(db);
  const businessState = async () => ({
    machines: await db.machine.count({ where: { tenantId } }),
    tasks: await db.maintenanceTask.count({ where: { tenantId } }),
    measurements: await db.inspectionMeasurement.count({ where: { tenantId } }),
    issues: await db.qualityIssue.count({ where: { tenantId } }),
    movements: await db.stockMovement.count({ where: { tenantId } }),
    audits: await db.auditLog.count({ where: { tenantId } }),
    run: (await db.productionRun.findUniqueOrThrow({ where: { id: run.id } })).status,
    stock: (await db.materialStock.findUniqueOrThrow({ where: { id: 'a3-material-stock-2' } })).quantity.toString(),
  });
  const stateBeforeShadow = await businessState();
  const shadowCases = [
    ['MachineController.task', 'a3-user', 'a3-machine-1', 'a3-mechanic'],
    ['MachineController.updateTask', 'a3-user', task.body.data.taskId],
    ['MachineController.inspect', 'a3-user', round.id],
    ['MachineController.slots', admin, 'a3-shift'],
    ['MachineController.hold', 'a3-user', issue.id],
    ['MachineController.recheck', 'a3-user', issue.id],
    ['MachineController.resolve', 'a3-user', issue.id],
    ['ProductionController.createDefect', 'a3-user', 'a3-stage-1'],
    ['ProductionController.submitShiftReconciliation', admin, 'a3-shift'],
    ['ProductionController.returnShiftReconciliation', admin, 'a3-shift'],
    ['ProductionController.acceptShiftReconciliation', admin, 'a3-shift'],
    ['ProductionController.configureWarehouseHandoffStage', admin, 'a3-stage-1'],
    ['WarehouseController.createMaterialReceipt', 'a3-user', 'a3-zone-1', 'a3-material'],
    ['WarehouseController.createStockCorrection', 'a3-user', 'a3-zone-1', 'a3-material'],
    ['WarehouseController.upsertLowStockThreshold', 'a3-user', 'a3-warehouse-1', 'a3-material'],
  ];
  for (const [operationId, userId, resourceId, secondaryId] of shadowCases) {
    const context = { tenantId, userId, activeFactoryId: factoryId,
      accessibleFactoryIds: [factoryId], authorizationMode: 'SHADOW' };
    const observe = (id) => shadow.observe({ operationId, context,
      requiredAll: [], requiredAny: [], legacyAllowed: true,
      resourceId: id, secondaryId,
      ...(operationId === 'WarehouseController.createStockCorrection'
        ? { itemType: 'MATERIAL' } : {}) });
    await observe(resourceId);
    await observe('c3c-missing-object');
    const stats = await db.authorizationShadowStat.findMany({ where: { tenantId, operationId },
      select: { classification: true } });
    check(`C3C-SHADOW ${operationId} probes exact object and labels mutable match unsupported`,
      stats.some((row) => row.classification === 'TARGET_STRICTER') &&
      stats.every((row) => row.classification !== 'MATCH_ALLOWED'));
  }
  const slotShadowContext = { tenantId, userId: admin, activeFactoryId: factoryId,
    accessibleFactoryIds: [factoryId], authorizationMode: 'SHADOW' };
  await shadow.observe({ operationId: 'MachineController.slots',
    context: slotShadowContext, legacyAllowed: false, requiredAll: ['quality.write'],
    requiredAny: [], resourceId: 'a3-shift' });
  await shadow.observe({ operationId: 'MachineController.slots',
    context: slotShadowContext, legacyAllowed: true, requiredAll: ['quality.write'],
    requiredAny: [] });
  const slotClasses = (await db.authorizationShadowStat.findMany({ where: {
    tenantId, operationId: 'MachineController.slots' }, select: { classification: true } }))
    .map((row) => row.classification);
  check('C3C-SHADOW broader and unsupported remain distinct from stricter',
    slotClasses.includes('TARGET_BROADER') &&
    slotClasses.includes('TARGET_STRICTER') &&
    slotClasses.includes('UNSUPPORTED_OPERATION'));
  check('C3C-SHADOW 15 observers make no business writes',
    JSON.stringify(await businessState()) === JSON.stringify(stateBeforeShadow));
  let nextShift, nextSubmitted, holdRun, holdIssue;
  await db.$executeRawUnsafe(`CREATE FUNCTION c3c_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER c3c_fail_audit_trigger BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION c3c_fail_audit()`);
  const withAuditFailure = async (action, work) => {
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION c3c_fail_audit() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = '${action}' THEN
        RAISE EXCEPTION 'injected c3c audit failure' USING ERRCODE = 'P0001';
      END IF; RETURN NEW; END; $$`);
    return work();
  };
  try {
    const taskBeforeFailure = await db.maintenanceTask.findUniqueOrThrow({
      where: { id: task.body.data.taskId } });
    const taskAudits = await db.auditLog.count({ where: { tenantId,
      action: 'MAINTENANCE_TASK_UPDATED' } });
    const failedTask = await withAuditFailure('MAINTENANCE_TASK_UPDATED', () =>
      call(target.base, `/machines/tasks/${task.body.data.taskId}`,
        { status: 'COMPLETED', resolution: 'Done' }, 'a3-user', 'PATCH'));
    check('C3C-FAIL task state rolls back when audit fails', failedTask.status >= 400 &&
      (await db.maintenanceTask.findUniqueOrThrow({ where: { id: task.body.data.taskId } })).status === taskBeforeFailure.status &&
      await db.auditLog.count({ where: { tenantId, action: 'MAINTENANCE_TASK_UPDATED' } }) === taskAudits);

    const stockBeforeFailure = await db.materialStock.findFirstOrThrow({ where: {
      tenantId, warehouseZoneId: 'a3-zone-1', materialId: 'a3-material' } });
    const movementsBeforeFailure = await db.stockMovement.count({ where: { tenantId } });
    const failedCorrection = await withAuditFailure('STOCK_CORRECTED', () =>
      call(target.base, '/warehouse/stock-corrections',
        { ...correctionBody, newQuantity: '7.000' }, 'a3-user'));
    check('C3C-FAIL stock and ledger roll back when correction audit fails',
      failedCorrection.status >= 400 &&
      (await db.materialStock.findUniqueOrThrow({ where: { id: stockBeforeFailure.id } })).quantity.toString() === stockBeforeFailure.quantity.toString() &&
      await db.stockMovement.count({ where: { tenantId } }) === movementsBeforeFailure);

    const receiptBeforeFailure = await db.materialStock.findUniqueOrThrow({
      where: { id: stockBeforeFailure.id } });
    const failedReceipt = await withAuditFailure('MATERIAL_RECEIVED', () =>
      call(target.base, '/warehouse/material-receipts', receiptBody, 'a3-user'));
    check('C3C-FAIL material receipt stock and ledger roll back on audit failure',
      failedReceipt.status >= 400 &&
      (await db.materialStock.findUniqueOrThrow({ where: { id: receiptBeforeFailure.id } })).quantity.toString() === receiptBeforeFailure.quantity.toString() &&
      await db.stockMovement.count({ where: { tenantId } }) === movementsBeforeFailure);

    nextShift = { workShiftId: 'a3-shift', workDate: '2020-01-02' };
    nextSubmitted = await call(target.base, '/production/shift-reconciliations/submit',
      nextShift, admin);
    check('C3C-FAIL setup next shift for acceptance rollback', nextSubmitted.status === 201);
    const shiftAudits = await db.auditLog.count({ where: { tenantId,
      action: 'SHIFT_RECONCILIATION_ACCEPTED' } });
    const failedAccept = await withAuditFailure('SHIFT_RECONCILIATION_ACCEPTED', () =>
      call(target.base, '/production/shift-reconciliations/accept',
        { ...nextShift, reason: 'Verified' }, admin));
    check('C3C-FAIL shift acceptance rolls back when audit fails',
      failedAccept.status >= 400 &&
      (await db.shiftReconciliation.findUniqueOrThrow({ where: {
        id: nextSubmitted.body.data.reconciliationId } })).status === 'READY_FOR_HANDOVER' &&
      await db.auditLog.count({ where: { tenantId,
        action: 'SHIFT_RECONCILIATION_ACCEPTED' } }) === shiftAudits);

    holdRun = await db.productionRun.create({ data: { tenantId, factoryId,
      machineId: 'a3-machine-1', productVariantId: 'a3-variant',
      operatorEmployeeId: 'a3-mechanic', mechanicEmployeeId: 'a3-mechanic',
      workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: admin } });
    const holdRound = await db.inspectionRound.create({ data: { tenantId, factoryId,
      machineId: 'a3-machine-1', productionRunId: holdRun.id,
      mechanicEmployeeId: 'a3-mechanic', specificationId: spec.id,
      scheduleSlotId: slot.id, scheduledAt: new Date(), dedupeKey: 'c3c-fail-hold-round' } });
    holdIssue = await db.qualityIssue.create({ data: { tenantId, factoryId,
      inspectionRoundId: holdRound.id, machineId: 'a3-machine-1',
      productionRunId: holdRun.id, mechanicEmployeeId: 'a3-mechanic',
      details: [], recheckDueAt: new Date() } });
    const holdAudits = await db.auditLog.count({ where: { tenantId,
      action: 'QUALITY_ISSUE_RUN_HELD' } });
    const failedHold = await withAuditFailure('QUALITY_ISSUE_RUN_HELD', () =>
      call(target.base, `/machines/quality-issues/${holdIssue.id}/hold`, {}, 'a3-user'));
    check('C3C-FAIL quality HOLD rolls back when audit fails',
      failedHold.status >= 400 &&
      (await db.productionRun.findUniqueOrThrow({ where: { id: holdRun.id } })).status === 'RUNNING' &&
      await db.auditLog.count({ where: { tenantId,
        action: 'QUALITY_ISSUE_RUN_HELD' } }) === holdAudits);

    await db.$executeRawUnsafe(`CREATE FUNCTION c3c_fail_measurement() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected quality write failure'
      USING ERRCODE = 'P0001'; END; $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER c3c_fail_measurement_trigger BEFORE INSERT
      ON "InspectionMeasurement" FOR EACH ROW EXECUTE FUNCTION c3c_fail_measurement()`);
    try {
      const roundsBeforeFailure = await db.inspectionRound.count({ where: { tenantId } });
      const failedRecheck = await call(target.base,
        `/machines/quality-issues/${holdIssue.id}/recheck`,
        { measurements: [{ metricId, value: 10 }] }, 'a3-user');
      check('C3C-FAIL quality recheck round and issue roll back on measurement failure',
        failedRecheck.status >= 400 &&
        await db.inspectionRound.count({ where: { tenantId } }) === roundsBeforeFailure &&
        (await db.qualityIssue.findUniqueOrThrow({ where: { id: holdIssue.id } })).status === 'ATTENTION');
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER c3c_fail_measurement_trigger ON "InspectionMeasurement"');
      await db.$executeRawUnsafe('DROP FUNCTION c3c_fail_measurement()');
    }
  } finally {
    await db.$executeRawUnsafe('DROP TRIGGER c3c_fail_audit_trigger ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION c3c_fail_audit()');
  }
  const revocationMachine = await db.machine.create({ data: { tenantId, factoryId,
    code: 'C3C-REVOCATION', name: 'Revocation machine' } });
  const revocationCases = [
    { label: 'machine assignment', role: 'c3c-machine-admin', user: admin,
      path: '/machines/assignments', method: 'POST', status: 201,
      body: { ...assignment, machineId: revocationMachine.id } },
    { label: 'task update', role: 'c3c-maintenance-update', user: 'a3-user',
      path: `/machines/tasks/${task.body.data.taskId}`, method: 'PATCH', status: 200,
      body: { status: 'COMPLETED', resolution: 'Done after revocation barrier' } },
    { label: 'quality HOLD', role: 'c3c-quality-hold', user: 'a3-user',
      path: `/machines/quality-issues/${holdIssue.id}/hold`, method: 'POST', status: 201,
      body: {} },
    { label: 'shift acceptance', role: 'c3c-shift-accept', user: admin,
      path: '/production/shift-reconciliations/accept', method: 'POST', status: 201,
      body: { ...nextShift, reason: 'Checked after revocation barrier' } },
    { label: 'stock correction', role: 'c3c-warehouse-correction', user: 'a3-user',
      path: '/warehouse/stock-corrections', method: 'POST', status: 201,
      body: { ...correctionBody, newQuantity: '3.000' } },
  ];
  const auditActions = ['MACHINE_MECHANIC_ASSIGNED', 'MAINTENANCE_TASK_UPDATED',
    'QUALITY_ISSUE_RUN_HELD', 'SHIFT_RECONCILIATION_ACCEPTED', 'STOCK_CORRECTED'];
  await db.$executeRawUnsafe(`CREATE FUNCTION c3c_pause_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER c3c_pause_audit_trigger BEFORE INSERT
    ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION c3c_pause_audit()`);
  const blocker = new Client({ connectionString: raw });
  await blocker.connect();
  const revocationWaits = [];
  let peakConnections = 0;
  try {
    for (let index = 0; index < revocationCases.length; index++) {
      const item = revocationCases[index];
      const key = 88443300 + index;
      const row = await db.rolePermission.findFirstOrThrow({ where: { tenantId,
        role: { name: item.role } }, select: { id: true, tenantId: true,
          roleId: true, permissionId: true, scopeMode: true } });
      await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION c3c_pause_audit()
        RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          IF NEW."action" = '${auditActions[index]}' THEN
            PERFORM pg_advisory_xact_lock(${key}::bigint);
          END IF; RETURN NEW; END; $$`);
      await blocker.query('SELECT pg_advisory_lock($1::bigint)', [key]);
      let requestPromise, revokePromise;
      try {
        requestPromise = call(target.base, item.path, item.body, item.user, item.method);
        await waitForLock(blocker, async (client) => (await client.query(`SELECT 1
          FROM pg_locks WHERE locktype = 'advisory' AND objid = $1
            AND NOT granted LIMIT 1`, [key])).rowCount > 0,
        `${item.label} business write`);
        const revokeStarted = performance.now();
        revokePromise = (async () => db.rolePermission.delete({ where: { id: row.id } }))();
        await waitForLock(blocker, async (client) => (await client.query(`SELECT 1
          FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE a.datname = current_database() AND NOT l.granted
            AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`)).rowCount > 0,
        `${item.label} revocation`);
        peakConnections = Math.max(peakConnections, Number((await blocker.query(`SELECT count(*)::int AS total
          FROM pg_stat_activity WHERE datname = current_database()`)).rows[0].total));
        await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
        const [completed] = await Promise.all([requestPromise, revokePromise]);
        revocationWaits.push(+(performance.now() - revokeStarted).toFixed(3));
        const denied = await call(target.base, item.path, item.body, item.user, item.method);
        check(`C3C-REVOKE ${item.label} commits before queued revocation; next call denied`,
          completed.status === item.status && denied.status === 403);
        if (item.label === 'quality HOLD')
          await db.productionRun.update({ where: { id: holdRun.id },
            data: { status: 'COMPLETED' } });
      } finally {
        await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
        if (!await db.rolePermission.findUnique({ where: { id: row.id } }))
          await db.rolePermission.create({ data: row });
      }
    }
  } finally {
    await blocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER c3c_pause_audit_trigger ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION c3c_pause_audit()');
  }
  const raceAtAudit = async (action, key, first, second, label) => {
    await db.$executeRawUnsafe(`CREATE FUNCTION c3c_race_pause() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = '${action}'
      THEN PERFORM pg_advisory_xact_lock(${key}::bigint); END IF;
      RETURN NEW; END; $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER c3c_race_pause_trigger BEFORE INSERT
      ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION c3c_race_pause()`);
    const gate = new Client({ connectionString: raw });
    await gate.connect();
    try {
      await gate.query('SELECT pg_advisory_lock($1::bigint)', [key]);
      const firstPromise = first();
      await waitForLock(gate, async (client) => (await client.query(`SELECT 1
        FROM pg_locks WHERE locktype = 'advisory' AND objid = $1
          AND NOT granted LIMIT 1`, [key])).rowCount > 0, `${label} first write`);
      const secondPromise = second();
      await waitForLock(gate, async (client) => (await client.query(`SELECT 1
        FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE a.datname = current_database() AND NOT l.granted
          AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`)).rowCount > 0,
      `${label} second lock`);
      await gate.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
      return Promise.all([firstPromise, secondPromise]);
    } finally {
      await gate.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
      await gate.end();
      await db.$executeRawUnsafe('DROP TRIGGER c3c_race_pause_trigger ON "AuditLog"');
      await db.$executeRawUnsafe('DROP FUNCTION c3c_race_pause()');
    }
  };
  const concurrencyMachine = await db.machine.create({ data: { tenantId, factoryId,
    code: 'C3C-RUN-RACE', name: 'Assignment/run race' } });
  const raceOperator = await db.employee.create({ data: { tenantId, factoryId,
    name: 'C3c race operator', workProfile: 'MACHINE_OPERATOR' } });
  const [racedAssignment, racedRun] = await raceAtAudit('MACHINE_MECHANIC_ASSIGNED',
    88443401,
    () => call(target.base, '/machines/assignments', {
      machineId: concurrencyMachine.id, mechanicId: 'a3-mechanic',
      workShiftId: 'a3-shift', validFrom: new Date(Date.now() - 60000).toISOString(),
    }, admin),
    () => call(target.base, '/production/runs', {
      machineId: concurrencyMachine.id, productVariantId: 'a3-variant',
      operatorEmployeeId: raceOperator.id, workShiftId: 'a3-shift',
    }, admin), 'assignment versus run create');
  check('C3C-RACE assignment/run creation serializes on parent machine',
    racedAssignment.status === 201 && [201, 409].includes(racedRun.status) &&
    await db.machineMechanicAssignment.count({ where: { tenantId,
      machineId: concurrencyMachine.id } }) === 1 &&
    (racedRun.status !== 201 || (await db.productionRun.findFirstOrThrow({ where: {
      tenantId, machineId: concurrencyMachine.id } })).mechanicEmployeeId === 'a3-mechanic'));

  const qualityRaceRun = await db.productionRun.create({ data: { tenantId, factoryId,
    machineId: 'a3-machine-1', productVariantId: 'a3-variant',
    operatorEmployeeId: raceOperator.id, mechanicEmployeeId: 'a3-mechanic',
    workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: admin } });
  const qualityRaceRound = await db.inspectionRound.create({ data: { tenantId, factoryId,
    machineId: 'a3-machine-1', productionRunId: qualityRaceRun.id,
    mechanicEmployeeId: 'a3-mechanic', specificationId: spec.id,
    scheduleSlotId: slot.id, scheduledAt: new Date(), dedupeKey: 'c3c-hold-complete-race' } });
  const qualityRaceIssue = await db.qualityIssue.create({ data: { tenantId, factoryId,
    inspectionRoundId: qualityRaceRound.id, machineId: 'a3-machine-1',
    productionRunId: qualityRaceRun.id, mechanicEmployeeId: 'a3-mechanic',
    details: [], recheckDueAt: new Date() } });
  const [racedHold, racedCompletion] = await raceAtAudit('QUALITY_ISSUE_RUN_HELD',
    88443402,
    () => call(target.base, `/machines/quality-issues/${qualityRaceIssue.id}/hold`, {}, 'a3-user'),
    () => call(target.base, `/production/runs/${qualityRaceRun.id}/status`,
      { status: 'COMPLETED' }, admin, 'PATCH'), 'quality HOLD versus completion');
  check('C3C-RACE quality HOLD wins before run completion without lost status',
    racedHold.status === 201 && racedCompletion.status === 409 &&
    (await db.productionRun.findUniqueOrThrow({ where: { id: qualityRaceRun.id } })).status === 'HOLD');

  const [racedTask, reassignedTask] = await raceAtAudit('MAINTENANCE_TASK_UPDATED',
    88443403,
    () => call(target.base, `/machines/tasks/${task.body.data.taskId}`,
      { status: 'OPEN' }, 'a3-user', 'PATCH'),
    () => (async () => db.maintenanceTask.update({ where: { id: task.body.data.taskId },
      data: { assigneeMechanicId: 'a3-other-mechanic' } }))(),
    'task update versus reassignment');
  const staleTask = await call(target.base, `/machines/tasks/${task.body.data.taskId}`,
    { status: 'IN_PROGRESS' }, 'a3-user', 'PATCH');
  check('C3C-RACE task reassignment waits and stale actor loses access',
    racedTask.status === 200 && reassignedTask.assigneeMechanicId === 'a3-other-mechanic' &&
    staleTask.status === 404);
  // Keep the benchmark on an authorized task; the denied stale actor outcome
  // above is already proven and the fixture remains disposable.
  await db.maintenanceTask.update({ where: { id: task.body.data.taskId },
    data: { assigneeMechanicId: 'a3-mechanic' } });

  await db.productionRun.update({ where: { id: qualityRaceRun.id },
    data: { status: 'COMPLETED' } });
  if (racedRun.status === 201) await db.productionRun.update({ where: {
    id: racedRun.body.data.runId }, data: { status: 'COMPLETED' } });
  const shiftRaceBody = { workShiftId: 'a3-shift', workDate: '2020-01-03' };
  const shiftRaceSetup = await call(target.base, '/production/shift-reconciliations/submit',
    shiftRaceBody, admin);
  check('C3C-RACE shift/handoff setup is ready', shiftRaceSetup.status === 201);
  const [racedAccept, racedHandoff] = await raceAtAudit('SHIFT_RECONCILIATION_ACCEPTED',
    88443404,
    () => call(target.base, '/production/shift-reconciliations/accept',
      { ...shiftRaceBody, reason: 'Race accepted' }, admin),
    () => call(target.base, '/production/warehouse-handoff-stage',
      { productionStageId: 'a3-stage-1' }, admin, 'PATCH'),
    'shift acceptance versus handoff configuration');
  check('C3C-RACE shift accept and handoff serialize on factory',
    racedAccept.status === 201 && racedHandoff.status === 200 &&
    (await db.shiftReconciliation.findUniqueOrThrow({ where: {
      id: shiftRaceSetup.body.data.reconciliationId } })).status === 'ACCEPTED' &&
    (await db.factory.findUniqueOrThrow({ where: { id: factoryId } })).warehouseHandoffStageId === 'a3-stage-1');

  const stockBeforeRace = await db.materialStock.findFirstOrThrow({ where: {
    tenantId, warehouseZoneId: 'a3-zone-1', materialId: 'a3-material' } });
  const movementsBeforeRace = await db.stockMovement.count({ where: { tenantId } });
  const [racedMaterial, racedCorrection] = await raceAtAudit('MATERIAL_RECEIVED',
    88443405,
    () => call(target.base, '/warehouse/material-receipts', receiptBody, 'a3-user'),
    () => call(target.base, '/warehouse/stock-corrections',
      { ...correctionBody, newQuantity: '30.000' }, 'a3-user'),
    'material receipt versus stock correction');
  const stockAfterRace = await db.materialStock.findUniqueOrThrow({ where: {
    id: stockBeforeRace.id } });
  const movementsAfterRace = await db.stockMovement.count({ where: { tenantId } });
  check('C3C-RACE material receipt/correction preserve stock-ledger state',
    racedMaterial.status === 201 && [201, 409].includes(racedCorrection.status) &&
    (racedCorrection.status === 201
      ? stockAfterRace.quantity.toString() === '30' && movementsAfterRace === movementsBeforeRace + 2
      : stockAfterRace.quantity.sub(stockBeforeRace.quantity).toString() === '1' &&
        movementsAfterRace === movementsBeforeRace + 1));

  const operatorRate = await call(target.base, '/machines/piece-rates', {
    ...rateBody, workRole: 'MACHINE_OPERATOR', amount: 5.25 }, admin);
  check('C3C-RACE intake rate setup is ready', operatorRate.status === 201);
  const intakeRaceRun = await db.productionRun.create({ data: { tenantId, factoryId,
    machineId: concurrencyMachine.id, productVariantId: 'a3-variant',
    operatorEmployeeId: raceOperator.id, mechanicEmployeeId: 'a3-mechanic',
    workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: admin } });
  const activeRaceAssignment = await db.machineMechanicAssignment.findFirstOrThrow({
    where: { tenantId, machineId: concurrencyMachine.id } });
  const intakePath = `/production/runs/${intakeRaceRun.id}/intakes`;
  const [racedIntake, reassignedMechanic] = await raceAtAudit('PRODUCTION_RUN_INTAKE_CREATED',
    88443406,
    () => call(target.base, intakePath,
      { quantity: 1, idempotencyKey: 'c3c-intake-race-first' }, 'a3-user'),
    () => (async () => db.machineMechanicAssignment.update({ where: {
      id: activeRaceAssignment.id }, data: { validTo: new Date() } }))(),
    'mechanic reassignment versus intake');
  const staleIntake = await call(target.base, intakePath,
    { quantity: 1, idempotencyKey: 'c3c-intake-race-second' }, 'a3-user');
  check('C3C-RACE intake serializes with mechanic reassignment; stale actor denied',
    racedIntake.status === 201 && !!reassignedMechanic.validTo &&
    [403, 404].includes(staleIntake.status) &&
    await db.productionRunIntake.count({ where: { productionRunId: intakeRaceRun.id } }) === 1);

  const sourceWipBefore = await db.stageInventory.findFirstOrThrow({ where: {
    tenantId, factoryId, productionStageId: 'a3-stage-1',
    productVariantId: 'a3-variant' } });
  const ledgerBeforeFinished = await db.stockMovement.count({ where: {
    tenantId, movementType: 'PRODUCTION_RECEIPT' } });
  const [racedFinished, racedStageChange] = await raceAtAudit('FINISHED_PRODUCT_RECEIVED',
    88443407,
    () => call(target.base, '/warehouse/finished-product-receipts', {
      warehouseZoneId: 'a3-zone-1', productVariantId: 'a3-variant', quantity: 1 }, admin),
    () => call(target.base, '/production/warehouse-handoff-stage',
      { productionStageId: 'a3-stage-2' }, admin, 'PATCH'),
    'finished receipt versus handoff configuration');
  const sourceWipAfter = await db.stageInventory.findUniqueOrThrow({ where: {
    id: sourceWipBefore.id } });
  check('C3C-RACE finished receipt and handoff configuration serialize on factory',
    racedFinished.status === 201 && racedStageChange.status === 200 &&
    sourceWipAfter.quantity === sourceWipBefore.quantity - 1 &&
    await db.stockMovement.count({ where: { tenantId,
      movementType: 'PRODUCTION_RECEIPT' } }) === ledgerBeforeFinished + 1 &&
    (await db.factory.findUniqueOrThrow({ where: { id: factoryId } })).warehouseHandoffStageId === 'a3-stage-2');
  const benchmark = { machineCreate: [], taskUpdate: [], stockCorrection: [], shadow: [] };
  for (let i = 0; i < 12; i++) {
    const createdSample = await call(target.base, '/machines',
      { code: `C3C-BENCH-${i}`, name: `Benchmark machine ${i}` }, admin);
    check(`C3C-PERF machine sample ${i + 1}`, createdSample.status === 201);
    benchmark.machineCreate.push(createdSample);
    const taskSample = await call(target.base,
      `/machines/tasks/${task.body.data.taskId}`,
      { status: 'IN_PROGRESS' }, 'a3-user', 'PATCH');
    check(`C3C-PERF task sample ${i + 1}`, taskSample.status === 200);
    benchmark.taskUpdate.push(taskSample);
    const stockSample = await call(target.base, '/warehouse/stock-corrections',
      { ...correctionBody, newQuantity: `${i + 4}.000` }, 'a3-user');
    check(`C3C-PERF stock sample ${i + 1}`, stockSample.status === 201);
    benchmark.stockCorrection.push(stockSample);
    const beforeQuery = queryCount, started = performance.now();
    await shadow.observe({ operationId: 'MachineController.updateTask',
      context: { tenantId, userId: 'a3-user', activeFactoryId: factoryId,
        accessibleFactoryIds: [factoryId], authorizationMode: 'SHADOW' },
      requiredAll: ['maintenance.write'], requiredAny: [], legacyAllowed: true,
      resourceId: task.body.data.taskId });
    benchmark.shadow.push({ ms: +(performance.now() - started).toFixed(3),
      queries: queryCount - beforeQuery });
  }
  const percentile = (values, fraction) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.ceil(sorted.length * fraction) - 1];
  };
  const performanceSummary = Object.fromEntries(Object.entries(benchmark).map(([name, samples]) => [name, {
    n: samples.length, p50Ms: percentile(samples.map((row) => row.ms), .5),
    p95Ms: percentile(samples.map((row) => row.ms), .95),
    medianQueries: percentile(samples.map((row) => row.queries), .5),
  }]));
  const stats = await db.$queryRawUnsafe(`SELECT deadlocks::int AS deadlocks,
    xact_rollback::int AS rollbacks FROM pg_stat_database
    WHERE datname = current_database()`);
  console.log('C3C-PERFORMANCE', JSON.stringify({ measured: performanceSummary, revocationWaits,
    peakConnections, concurrencyConflictResponses: raceResults.filter((r) => r.status === 409).length +
      accepts.filter((r) => r.status === 409).length,
    database: stats[0] }));
  console.log(`PW-C3c machine Nest/PostgreSQL assertions: ${passed}`);
} finally {
  if (target) await target.app.close(); if (legacy) await legacy.app.close(); await db.$disconnect();
}
