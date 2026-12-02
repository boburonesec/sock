// Real Nest/ProductionService target composition on a fresh migrated A3 fixture.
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
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { ProductionModule } = require('../dist/src/modules/production/production.module.js');
const { ProductionController } = require('../dist/src/modules/production/production.controller.js');
const { PW_C3B_TARGET_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3b-mutation.port.js');
const { PwC3bMutationService } = require('../dist/src/modules/identity/authorization/pw-c3b-mutation.service.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');
const { validationExceptionFactory } = require('../dist/src/common/pipes/validation-exception.factory.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('PW-C3b requires a migrated local disposable A3 database.');
class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, ProductionModule],
  providers: [{ provide: PW_C3B_TARGET_MUTATION, useClass: PwC3bMutationService }],
  exports: [PW_C3B_TARGET_MUTATION] })(TargetModule);

const db = new PrismaClient({ adapter: createPrismaAdapter(), log: [{ emit: 'event', level: 'query' }] });
let queries = 0; db.$on('query', () => { queries++; });
const transactionTimings = [];
const authorizationMeasurements = [];
const tenantId = 'a3-tenant', factoryId = 'a3-factory-a', userId = 'a3-user';
const machine = 'a3-machine-1', otherMachine = 'a3-machine-2';
const variant = 'a3-variant', shift = 'a3-shift', stage = 'a3-stage-1';
let passed = 0;
function check(label, value) { assert.ok(value, label); passed++; console.log(`PASS ${label}`); }
function token(user) { return jwt.sign({ tenantId },
  process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: user, expiresIn: 900 }); }
async function call(base, method, path, body, user = userId, factory = factoryId, extra = {}) {
  const started = performance.now();
  const response = await fetch(base + path, { method, headers: {
    authorization: `Bearer ${token(user)}`, 'x-factory-id': factory,
    'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json(), ms: performance.now() - started };
}
const post = (base, path, body, user, factory, extra) => call(base, 'POST', path, body, user, factory, extra);
const patch = (base, path, body, user, factory, extra) => call(base, 'PATCH', path, body, user, factory, extra);
const runBody = (id = machine) => ({ machineId: id, productVariantId: variant,
  operatorEmployeeId: 'pwc3b-operator', workShiftId: shift });
const intakeBody = (key, quantity = 3, note) => ({ quantity, idempotencyKey: key, ...(note ? { note } : {}) });
async function boot(target) {
  const builder = Test.createTestingModule({ imports: target ? [TargetModule, AppModule] : [AppModule] });
  builder.overrideProvider(PrismaService).useValue(db);
  const mod = await builder.compile();
  if (target) {
    const policy = mod.get(A3PwService);
    for (const method of ['load', 'assertMachineForMutation', 'assertRunForMutation',
      'assertWorkerActivitySource']) {
      const originalMethod = policy[method].bind(policy);
      policy[method] = async (...args) => {
        const beforeQueries = queries; const before = performance.now();
        try { return await originalMethod(...args); }
        finally { authorizationMeasurements.push({ method, queries: queries - beforeQueries,
          ms: +(performance.now() - before).toFixed(3) }); }
      };
    }
    const original = policy.authorizedTransaction.bind(policy);
    policy.authorizedTransaction = async (...args) => {
      const start = performance.now();
      try { const value = await original(...args);
        transactionTimings.push({ ms: performance.now() - start, committed: true }); return value;
      } catch (error) {
        console.log(JSON.stringify({ kind: 'pwc3b-target-transaction-error',
          name: error?.constructor?.name, code: error?.code,
          metaCode: error?.meta?.code, causeCode: error?.cause?.code,
          metaKeys: Object.keys(error?.meta ?? {}),
          serializationText: /could not serialize|serialization failure/i.test(error?.message ?? ''),
          deadlockText: /deadlock detected/i.test(error?.message ?? '') }));
        transactionTimings.push({ ms: performance.now() - start, committed: false }); throw error;
      }
    };
  }
  check(target ? 'C3B-COMPOSITION trusted port present' : 'C3B-COMPOSITION AppModule has no target port',
    Boolean(mod.get(ProductionController).targetRunMutation) === target);
  const app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true,
    forbidNonWhitelisted: true, exceptionFactory: validationExceptionFactory }));
  await app.init(); await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl() };
}
async function grant(user, name, key, mode, selectedStage) {
  await db.permission.upsert({ where: { key }, create: { key, name: key }, update: {} });
  const role = await db.role.create({ data: { tenantId, name } });
  const permission = await db.permission.findUniqueOrThrow({ where: { key } });
  const rp = await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode: mode } });
  const binding = await db.userRole.create({ data: { tenantId, userId: user,
    roleId: role.id, scopeKind: 'FACTORY', factoryId } });
  if (selectedStage) await db.roleBindingStageScope.create({ data: {
    tenantId, factoryId, bindingId: binding.id, stageId: selectedStage } });
  return { role, rp, binding };
}
async function makeUser(id) {
  await db.user.create({ data: { id, tenantId, name: id, email: `${id}@disposable.local` } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: id, factoryId } });
  await grant(id, `${id}-legacy`, 'production.write', 'FACTORY_ALL');
}
async function state() {
  const [run, intake, batch, wip, marker, activity, audit] = await Promise.all([
    db.productionRun.count({ where: { tenantId, factoryId } }),
    db.productionRunIntake.count({ where: { tenantId, factoryId } }),
    db.productionBatch.count({ where: { tenantId, factoryId } }),
    db.stageInventory.findUniqueOrThrow({ where: { id: 'a3-inventory-1' }, select: { quantity: true } }),
    db.stageMovement.count({ where: { tenantId, factoryId } }),
    db.workerActivity.count({ where: { tenantId, factoryId } }),
    db.auditLog.count({ where: { tenantId, factoryId } }),
  ]);
  return { run, intake, batch, wip: wip.quantity, marker, activity, audit };
}
async function waitLock(kind, maxMs = 2500) {
  const end = performance.now() + maxMs;
  while (performance.now() < end) {
    const rows = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock' AND wait_event = '${kind}'`);
    if (rows[0].n > 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return false;
}

let target, legacy;
try {
  await db.employee.create({ data: { id: 'pwc3b-operator', tenantId, factoryId,
    name: 'Operator', workProfile: 'MACHINE_OPERATOR', jobRole: 'MACHINE_OPERATOR', workShiftId: shift } });
  await db.workShift.create({ data: { id: 'pwc3b-shift-b', tenantId,
    factoryId: 'a3-factory-b', code: 'DAY', name: 'Factory B day',
    startMinute: 480, endMinute: 1200 } });
  await db.machine.createMany({ data: [
    { id: 'pwc3b-machine-b', tenantId, factoryId: 'a3-factory-b', code: 'B1', name: 'Factory B machine' },
    { id: 'pwc3b-machine-foreign', tenantId: 'a3-foreign-tenant',
      factoryId: 'a3-foreign-factory', code: 'F1', name: 'Foreign machine' },
  ] });
  await db.employee.createMany({ data: [
    { id: 'pwc3b-mechanic-b', tenantId, factoryId: 'a3-factory-b', name: 'B mechanic',
      workProfile: 'MECHANIC', jobRole: 'MECHANIC' },
    { id: 'pwc3b-operator-b', tenantId, factoryId: 'a3-factory-b', name: 'B operator',
      workProfile: 'MACHINE_OPERATOR', jobRole: 'MACHINE_OPERATOR' },
  ] });
  await db.productionRun.create({ data: { id: 'pwc3b-run-b', tenantId,
    factoryId: 'a3-factory-b', machineId: 'pwc3b-machine-b', productVariantId: variant,
    operatorEmployeeId: 'pwc3b-operator-b', mechanicEmployeeId: 'pwc3b-mechanic-b',
    workShiftId: 'pwc3b-shift-b', status: 'RUNNING', startedAt: new Date(),
    startedByUserId: userId } });
  await db.employee.update({ where: { id: 'a3-mechanic' }, data: { workShiftId: shift } });
  await db.employeeStageAssignment.create({ data: { tenantId, factoryId,
    employeeId: 'a3-mechanic', productionStageId: stage } });
  await db.salaryRate.create({ data: { tenantId, factoryId, productionStageId: stage,
    amount: '4.25', effectiveFrom: new Date('2020-01-01') } });
  for (const [role, amount] of [['MECHANIC', '2.50'], ['MACHINE_OPERATOR', '3.75']])
    await db.machinePieceRate.create({ data: { tenantId, factoryId, productId: 'a3-product',
      workRole: role, amount, effectiveFrom: new Date('2020-01-01') } });
  await grant(userId, 'c3b-legacy', 'production.write', 'FACTORY_ALL');
  const manage = await grant(userId, 'c3b-manage', 'production.runs.manage', 'ASSIGNED');
  await grant(userId, 'c3b-output', 'production.output.receive', 'ASSIGNED');
  await grant(userId, 'c3b-activity', 'production.activity.create', 'STAGE_SELECTED', stage);
  await grant(userId, 'c3b-batch', 'production.legacy_intake.create', 'FACTORY_ALL');
  const assignedOnly = 'pwc3b-assigned-only'; await makeUser(assignedOnly);
  await grant(assignedOnly, 'c3b-assigned-only-batch', 'production.legacy_intake.create', 'ASSIGNED');
  const cross = 'pwc3b-cross'; await makeUser(cross);
  await grant(cross, 'c3b-cross-action', 'production.activity.create', 'STAGE_SELECTED');
  await grant(cross, 'c3b-cross-scope', 'production.view', 'STAGE_SELECTED', stage);
  target = await boot(true); legacy = await boot(false);

  const before = await state(); const firstQuery = queries;
  const started = await post(target.base, '/production/runs', runBody());
  const createQueries = queries - firstQuery;
  const afterStart = await state(); const runId = started.body.data?.runId;
  check('C3B-01/02/08 assigned active machine starts real RUNNING run', started.status === 201 &&
    started.body.contractVersion === 2 && started.body.data.status === 'RUNNING' &&
    afterStart.run === before.run + 1 && afterStart.audit === before.audit + 1);
  check('C3B-03 foreign/unassigned machine denied without write',
    (await post(target.base, '/production/runs', runBody(otherMachine))).status === 404 &&
    JSON.stringify(await state()) === JSON.stringify(afterStart));
  check('C3B-03 foreign factory/tenant machine and run IDs deny without effects',
    (await post(target.base, '/production/runs', runBody('pwc3b-machine-b'))).status === 404 &&
    (await post(target.base, '/production/runs', runBody('pwc3b-machine-foreign'))).status === 404 &&
    (await patch(target.base, '/production/runs/pwc3b-run-b/status',
      { status: 'COMPLETED' })).status === 404 &&
    (await post(target.base, '/production/runs/pwc3b-run-b/intakes',
      intakeBody('c3b-foreign-run-0013', 1))).status === 404 &&
    JSON.stringify(await state()) === JSON.stringify(afterStart));
  const intakeQuery = queries; const accepted = await post(target.base,
    `/production/runs/${runId}/intakes`, intakeBody('c3b-intake-key-0001', 3, 'first'));
  const intakeQueries = queries - intakeQuery; const afterIntake = await state();
  check('C3B-09/10/13 intake creates batch, WIP, marker, two wage activities and audit',
    accepted.status === 201 && accepted.body.data.workerActivityCount === 2 &&
    afterIntake.intake === afterStart.intake + 1 && afterIntake.batch === afterStart.batch + 1 &&
    afterIntake.wip === afterStart.wip + 3 && afterIntake.marker === afterStart.marker + 1 &&
    afterIntake.activity === afterStart.activity + 2 && afterIntake.audit === afterStart.audit + 1);
  const intakeId = accepted.body.data.intakeId;
  const wages = await db.workerActivity.findMany({ where: { productionRunIntakeId: intakeId },
    orderBy: { employeeId: 'asc' } });
  check('C3B-10 wage snapshots match current machine piece rates', wages.length === 2 &&
    wages.every((w) => w.source === 'MACHINE_OUTPUT' && w.quantity === 3 &&
      w.shiftPremiumAmount.toString() === '0') &&
    wages.map((w) => w.baseSalaryRateAmount.toString()).sort().join(',') === '2.5,3.75');
  const replay = await post(target.base, `/production/runs/${runId}/intakes`,
    intakeBody('c3b-intake-key-0001', 3, 'first'));
  check('C3B-15 same-key same-payload replays without effects', replay.status === 201 &&
    replay.body.data.intakeId === intakeId && replay.body.data.replayed === true &&
    JSON.stringify(await state()) === JSON.stringify(afterIntake));
  const mismatch = await post(target.base, `/production/runs/${runId}/intakes`,
    intakeBody('c3b-intake-key-0001', 4, 'first'));
  check('C3B-16 quantity mismatch is target-only 409', mismatch.status === 409 &&
    JSON.stringify(await state()) === JSON.stringify(afterIntake));
  const noteMismatch = await post(target.base, `/production/runs/${runId}/intakes`,
    intakeBody('c3b-intake-key-0001', 3, 'different'));
  check('C3B-17 note mismatch is target-only 409', noteMismatch.status === 409);
  check('C3B-07 ASSIGNED cannot invent manual batch authority',
    (await post(target.base, '/production/batches', { productVariantId: variant, quantity: 2 },
      assignedOnly)).status === 403);
  const batchBefore = await state();
  const manual = await post(target.base, '/production/batches', { productVariantId: variant, quantity: 2 });
  const batchAfter = await state();
  check('C3B-14 manual batch creates WIP/marker/audit but no wage', manual.status === 201 &&
    batchAfter.batch === batchBefore.batch + 1 && batchAfter.wip === batchBefore.wip + 2 &&
    batchAfter.marker === batchBefore.marker + 1 && batchAfter.activity === batchBefore.activity &&
    batchAfter.audit === batchBefore.audit + 2);
  const activityBefore = await state();
  const manualActivity = await post(target.base, '/production/worker-activities', {
    employeeId: 'a3-mechanic', stageId: stage, productVariantId: variant, quantity: 2 });
  const activityAfter = await state();
  check('C3B-05 manual activity snapshots server rate without WIP', manualActivity.status === 201 &&
    activityAfter.activity === activityBefore.activity + 1 && activityAfter.wip === activityBefore.wip &&
    activityAfter.audit === activityBefore.audit + 1);
  check('C3B-04 action and stage scope from different roles cannot union',
    (await post(target.base, '/production/worker-activities', {
      employeeId: 'a3-mechanic', stageId: stage, productVariantId: variant, quantity: 1 }, cross)).status === 403);
  check('C3B-05/06 other stage and foreign employee cannot create wage',
    (await post(target.base, '/production/worker-activities', {
      employeeId: 'a3-mechanic', stageId: 'a3-stage-2', productVariantId: variant, quantity: 1 })).status === 404 &&
    (await post(target.base, '/production/worker-activities', {
      employeeId: 'a3-other-mechanic', stageId: stage, productVariantId: variant, quantity: 1 })).status === 404);
  const activity = await db.workerActivity.findUniqueOrThrow({ where: {
    id: manualActivity.body.data.activityId } });
  check('C3B-07 manual wage snapshot uses server rate, not client rate',
    activity.baseSalaryRateAmount.toString() === '4.25' &&
    activity.shiftPremiumAmount.toString() === '0' &&
    activity.salaryRateAmount.toString() === '4.25');
  await db.employeeStageAssignment.deleteMany({ where: { tenantId, factoryId,
    employeeId: 'a3-mechanic', productionStageId: stage } });
  check('C3B-06 removed employee-stage assignment cannot create wage',
    (await post(target.base, '/production/worker-activities', {
      employeeId: 'a3-mechanic', stageId: stage, productVariantId: variant, quantity: 1 })).status === 404);
  await db.employeeStageAssignment.create({ data: { tenantId, factoryId,
    employeeId: 'a3-mechanic', productionStageId: stage } });
  check('C3B-29 target v2 responses omit employee and wage detail',
    [started, accepted, manual, manualActivity].every((r) => r.body.contractVersion === 2 &&
      !/employee|salary|rate|premium|mechanic|operator/i.test(JSON.stringify(r.body))));
  const historical = await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' } });
  check('C3B-30 historical wage snapshot preserved', historical.salaryRateAmount.toString() === '5.75');

  // Disposable trigger barriers pause after the target has locked the run and
  // checked the current machine assignment. No production-visible switch.
  await db.$executeRawUnsafe(`CREATE FUNCTION pwc3b_wait_intake() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(7633002); RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER pwc3b_wait BEFORE INSERT ON "ProductionRunIntake"
    FOR EACH ROW EXECUTE FUNCTION pwc3b_wait_intake()`);
  const latch = new Client({ connectionString: raw }); await latch.connect();
  await latch.query('SELECT pg_advisory_lock(7633002)');
  let racingIntake, racingStatus;
  try {
    racingIntake = post(target.base, `/production/runs/${runId}/intakes`,
      intakeBody('c3b-intake-race-0002', 2));
    check('C3B-11 intake reached post-lock barrier', await waitLock('advisory'));
    racingStatus = patch(target.base, `/production/runs/${runId}/status`, { status: 'COMPLETED' });
    check('C3B-24 status transition waits for intake run lock', await waitLock('transactionid'));
  } finally {
    await latch.query('SELECT pg_advisory_unlock(7633002)'); await latch.end();
  }
  const raceIntake = await racingIntake; const raceStatus = await racingStatus;
  console.log(JSON.stringify({ kind: 'pwc3b-intake-status-contention',
    status: [raceIntake.status, raceStatus.status],
    ms: [raceIntake.ms, raceStatus.ms].map((v) => +v.toFixed(3)) }));
  check('C3B-11/12 intake commits before completion; later intake rejected',
    raceIntake.status === 201 && raceStatus.status === 200 &&
    (await post(target.base, `/production/runs/${runId}/intakes`,
      intakeBody('c3b-intake-after-complete-0003', 1))).status === 409);
  const completeReplay = await post(target.base, `/production/runs/${runId}/intakes`,
    intakeBody('c3b-intake-key-0001', 3, 'first'));
  check('C3B-15 replay after run completion returns prior safe acknowledgement',
    completeReplay.status === 201 && completeReplay.body.data.replayed === true &&
    completeReplay.body.data.intakeId === intakeId);
  await db.$executeRawUnsafe('DROP TRIGGER pwc3b_wait ON "ProductionRunIntake"');

  const second = await post(target.base, '/production/runs', runBody());
  const run2 = second.body.data?.runId;
  check('C3B-08 completion frees machine for a new RUNNING run', second.status === 201);
  check('C3B-17 same key on another run conflicts after exact run authorization',
    (await post(target.base, `/production/runs/${run2}/intakes`,
      intakeBody('c3b-intake-key-0001', 3, 'first'))).status === 409);
  check('C3B-17 intake DTO has no worker shares; unknown field rejected',
    (await post(target.base, `/production/runs/${run2}/intakes`, {
      ...intakeBody('c3b-unknown-share-0011', 1), workerShares: [{ employeeId: 'a3-mechanic', quantity: 1 }],
    })).status === 400);
  const legacyMismatch = await post(legacy.base, `/production/runs/${runId}/intakes`,
    intakeBody('c3b-intake-key-0001', 99, 'changed'));
  check('C3B-16 public legacy replay retains historical run-id-only comparison',
    legacyMismatch.status === 201 && legacyMismatch.body.data.id === intakeId);
  const sameKey = await Promise.all([
    post(target.base, `/production/runs/${run2}/intakes`, intakeBody('c3b-parallel-key-0004', 2)),
    post(target.base, `/production/runs/${run2}/intakes`, intakeBody('c3b-parallel-key-0004', 2)),
  ]);
  const matching = sameKey.filter((r) => r.status === 201);
  const sameKeyRows = await db.productionRunIntake.findMany({ where: { tenantId,
    idempotencyKey: 'c3b-parallel-key-0004' } });
  check('C3B-18 concurrent same key creates exactly one intake/wage pair',
    matching.length >= 1 && sameKeyRows.length === 1 &&
    (await db.workerActivity.count({ where: { productionRunIntakeId: sameKeyRows[0].id } })) === 2);
  const different = await Promise.all([
    post(target.base, `/production/runs/${run2}/intakes`, intakeBody('c3b-parallel-diff-0005', 1)),
    post(target.base, `/production/runs/${run2}/intakes`, intakeBody('c3b-parallel-diff-0006', 1)),
  ]);
  check('C3B-25 parallel distinct intakes do not duplicate one key',
    different.every((r) => r.status === 201 || r.status === 409) &&
    (await db.productionRunIntake.count({ where: { tenantId,
      idempotencyKey: { in: ['c3b-parallel-diff-0005', 'c3b-parallel-diff-0006'] } } })) ===
      different.filter((r) => r.status === 201).length);

  await db.$executeRawUnsafe(`CREATE FUNCTION pwc3b_fail() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'disposable failure'; END $$`);
  for (const [table, label] of [['StageMovement', 'marker'], ['WorkerActivity', 'wage'],
    ['AuditLog', 'audit']]) {
    await db.$executeRawUnsafe(`CREATE TRIGGER pwc3b_fail_${label} BEFORE INSERT ON "${table}"
      FOR EACH ROW EXECUTE FUNCTION pwc3b_fail()`);
    const snap = await state();
    const result = await post(target.base, `/production/runs/${run2}/intakes`,
      intakeBody(`c3b-failure-${label}-0007`, 1));
    await db.$executeRawUnsafe(`DROP TRIGGER pwc3b_fail_${label} ON "${table}"`);
    check(`C3B-20/21 ${label} failure rolls back batch, WIP, activity and audit`,
      result.status === 500 && JSON.stringify(await state()) === JSON.stringify(snap));
  }
  await db.$executeRawUnsafe('DROP FUNCTION pwc3b_fail()');

  // Assignment revocation waits for the shared assignment row lock.
  const assignment = await db.machineMechanicAssignment.findFirstOrThrow({ where: {
    tenantId, factoryId, machineId: machine } });
  await db.$executeRawUnsafe(`CREATE TRIGGER pwc3b_wait BEFORE INSERT ON "ProductionRunIntake"
    FOR EACH ROW EXECUTE FUNCTION pwc3b_wait_intake()`);
  const latch2 = new Client({ connectionString: raw }); await latch2.connect();
  await latch2.query('SELECT pg_advisory_lock(7633002)');
  let assignmentIntake, removeAssignment;
  try {
    assignmentIntake = post(target.base, `/production/runs/${run2}/intakes`,
      intakeBody('c3b-assignment-race-0008', 1));
    check('C3B-22 assignment race reached post-lock barrier', await waitLock('advisory'));
    const removeStarted = performance.now();
    removeAssignment = db.machineMechanicAssignment.update({ where: { id: assignment.id },
      data: { validTo: new Date() } }).then((row) => {
        console.log(JSON.stringify({ kind: 'pwc3b-assignment-lock-wait',
          elapsedMs: +(performance.now() - removeStarted).toFixed(3) })); return row;
      });
    check('C3B-22 assignment update waits on target lock', await waitLock('transactionid'));
  } finally {
    await latch2.query('SELECT pg_advisory_unlock(7633002)'); await latch2.end();
  }
  const assignmentResult = await assignmentIntake; await removeAssignment;
  check('C3B-22 in-flight intake commits before assignment removal', assignmentResult.status === 201);
  check('C3B-22 post-removal assigned intake denied',
    (await post(target.base, `/production/runs/${run2}/intakes`,
      intakeBody('c3b-after-assignment-0009', 1))).status === 404);
  await db.machineMechanicAssignment.update({ where: { id: assignment.id }, data: { validTo: null } });
  await db.$executeRawUnsafe('DROP TRIGGER pwc3b_wait ON "ProductionRunIntake"');

  // Reverse commit order: status holds the run row, so a new intake loses.
  await db.$executeRawUnsafe(`CREATE FUNCTION pwc3b_wait_status() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(7633003); RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER pwc3b_wait_status BEFORE UPDATE ON "ProductionRun"
    FOR EACH ROW EXECUTE FUNCTION pwc3b_wait_status()`);
  const statusLatch = new Client({ connectionString: raw }); await statusLatch.connect();
  await statusLatch.query('SELECT pg_advisory_lock(7633003)');
  let statusFirst, intakeSecond;
  try {
    statusFirst = patch(target.base, `/production/runs/${run2}/status`, { status: 'COMPLETED' });
    check('C3B-11 status-first race reached post-lock barrier', await waitLock('advisory'));
    intakeSecond = post(target.base, `/production/runs/${run2}/intakes`,
      intakeBody('c3b-status-first-race-0012', 1));
    check('C3B-24 intake waits for status run lock', await waitLock('transactionid'));
  } finally {
    await statusLatch.query('SELECT pg_advisory_unlock(7633003)'); await statusLatch.end();
  }
  const completedFirst = await statusFirst; const rejectedIntake = await intakeSecond;
  console.log(JSON.stringify({ kind: 'pwc3b-status-first-contention',
    status: [completedFirst.status, rejectedIntake.status],
    ms: [completedFirst.ms, rejectedIntake.ms].map((v) => +v.toFixed(3)) }));
  check('C3B-11/12 completion commits first; later intake cannot create WIP/wage',
    completedFirst.status === 200 && rejectedIntake.status === 409 &&
    (await db.productionRunIntake.count({ where: { tenantId,
      idempotencyKey: 'c3b-status-first-race-0012' } })) === 0);
  await db.$executeRawUnsafe('DROP TRIGGER pwc3b_wait_status ON "ProductionRun"');
  await db.$executeRawUnsafe('DROP FUNCTION pwc3b_wait_status()');
  const third = await post(target.base, '/production/runs', runBody());
  const run3 = third.body.data?.runId;
  check('C3B-08 completed second run frees machine again', third.status === 201);

  const latch3 = new Client({ connectionString: raw }); await latch3.connect();
  await latch3.query('SELECT pg_advisory_lock(7633002)');
  await db.$executeRawUnsafe(`CREATE TRIGGER pwc3b_wait BEFORE INSERT ON "ProductionRunIntake"
    FOR EACH ROW EXECUTE FUNCTION pwc3b_wait_intake()`);
  let grantIntake, revoke;
  try {
    grantIntake = post(target.base, `/production/runs/${run3}/intakes`,
      intakeBody('c3b-grant-race-0010', 1));
    check('C3B-23 grant race reached post-lock barrier', await waitLock('advisory'));
    const revokeStarted = performance.now();
    revoke = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
      await tx.rolePermission.deleteMany({ where: { tenantId,
        role: { name: 'c3b-output' } } });
    }).then((value) => {
      console.log(JSON.stringify({ kind: 'pwc3b-grant-lock-wait',
        elapsedMs: +(performance.now() - revokeStarted).toFixed(3) })); return value;
    });
    check('C3B-23 revocation waits behind tenant lock', await waitLock('transactionid'));
  } finally {
    await latch3.query('SELECT pg_advisory_unlock(7633002)'); await latch3.end();
  }
  const grantResult = await grantIntake; await revoke;
  check('C3B-23 in-flight intake precedes grant revocation', grantResult.status === 201);
  check('C3B-19 revoked user cannot replay old intake',
    (await post(target.base, `/production/runs/${run3}/intakes`,
      intakeBody('c3b-grant-race-0010', 1))).status === 403);
  await db.$executeRawUnsafe('DROP TRIGGER pwc3b_wait ON "ProductionRunIntake"');
  await db.$executeRawUnsafe('DROP FUNCTION pwc3b_wait_intake()');

  // Keep the invalid ASSIGNED-on-FACTORY fixture out of A2 verification.
  await db.rolePermission.deleteMany({ where: { tenantId,
    role: { name: 'c3b-assigned-only-batch' } } });
  const operator = await db.platformAdmin.create({ data: { id: 'pwc3b-operator-admin',
    email: 'pwc3b-operator@disposable.local', name: 'C3b operator' } });
  const backfill = new A2BackfillService(db);
  const inventory = await backfill.inventory(tenantId);
  await backfill.backfill(tenantId, operator.id, inventory.sourceDigest);
  const verified = await backfill.verify(tenantId, operator.id);
  check('C3B-27 disposable mapping verified', verified.status === 'VERIFIED');
  await backfill.activateShadow(tenantId, operator.id);
  const legacyBefore = await state();
  const legacyBatch = await post(legacy.base, '/production/batches?target=1',
    { productVariantId: variant, quantity: 1 }, userId, factoryId, { 'x-target-mutation': '1' });
  const legacyAfter = await state();
  check('C3B-26/28 public header/query remains v1 and writes once',
    legacyBatch.status === 201 && legacyBatch.body.data?.batch?.id &&
    !('contractVersion' in legacyBatch.body) && legacyAfter.batch === legacyBefore.batch + 1);
  let shadow;
  for (let n=0;n<30;n++) {
    shadow = await db.authorizationShadowStat.findFirst({ where: { tenantId,
      operationId: 'ProductionController.createBatch' } });
    if (shadow) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  check('C3B-27 SHADOW eligibility writes no second batch',
    Boolean(shadow) && (await state()).batch === legacyAfter.batch);
  const shadowBefore = await state();
  const legacyStatus = await patch(legacy.base, `/production/runs/${run3}/status`,
    { status: 'COMPLETED' }, userId, factoryId, { 'x-target-mutation': '1' });
  const legacyRun = await post(legacy.base, '/production/runs?target=1', runBody(),
    userId, factoryId, { 'x-target-mutation': '1' });
  const legacyRunId = legacyRun.body.data?.id;
  const legacyIntake = await post(legacy.base, `/production/runs/${legacyRunId}/intakes?target=1`,
    intakeBody('c3b-legacy-shadow-0014', 1), userId, factoryId,
    { 'x-target-mutation': '1' });
  const legacyActivity = await post(legacy.base, '/production/worker-activities?target=1', {
    employeeId: 'a3-mechanic', stageId: stage, productVariantId: variant, quantity: 1,
  }, userId, factoryId, { 'x-target-mutation': '1' });
  const shadowAfter = await state();
  check('C3B-26 all four other public routes preserve v1 response objects',
    legacyStatus.status === 200 && legacyStatus.body.data?.machineId === machine &&
    legacyRun.status === 201 && legacyRun.body.data?.operatorEmployeeId === 'pwc3b-operator' &&
    legacyIntake.status === 201 && legacyIntake.body.data?.activities?.length === 2 &&
    legacyActivity.status === 201 && 'salaryRateAmount' in legacyActivity.body.data &&
    [legacyStatus, legacyRun, legacyIntake, legacyActivity].every((r) =>
      !('contractVersion' in r.body)));
  check('C3B-27 SHADOW comparison adds no extra run/intake/activity writes',
    shadowAfter.run === shadowBefore.run + 1 &&
    shadowAfter.intake === shadowBefore.intake + 1 &&
    shadowAfter.activity === shadowBefore.activity + 3);
  const observed = new Map();
  for (let attempt=0;attempt<30;attempt++) {
    for (const row of await db.authorizationShadowStat.findMany({ where: { tenantId,
      operationId: { in: ['ProductionController.createRun',
        'ProductionController.changeRunStatus', 'ProductionController.createRunIntake',
        'ProductionController.createBatch', 'ProductionController.createWorkerActivity'] } } }))
      observed.set(row.operationId, row.classification);
    if (observed.size === 5) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  check('C3B-27 all five SHADOW operation identities observed without false MATCH',
    observed.size === 5 && [...observed.values()].every((value) =>
      value !== 'MATCH_ALLOWED' && value !== 'MATCH_DENIED'));
  console.log(JSON.stringify({ kind: 'pwc3b-shadow-classes', classes: Object.fromEntries(observed) }));
  const committed = transactionTimings.filter((row) => row.committed).map((row) => row.ms).sort((a,b)=>a-b);
  const stats = await db.$queryRawUnsafe(`SELECT deadlocks::int AS deadlocks,
    xact_rollback::int AS rollbacks FROM pg_stat_database WHERE datname = current_database()`);
  const connections = await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname = current_database()`);
  console.log(JSON.stringify({ kind: 'pwc3b-transaction-diagnostics', committed: committed.length,
    p50Ms: +committed[Math.floor((committed.length-1)*.5)].toFixed(3),
    p95Ms: +committed[Math.floor((committed.length-1)*.95)].toFixed(3),
    deadlocks: stats[0].deadlocks, rollbacks: stats[0].rollbacks,
    visibleConnections: connections[0].n }));
  console.log(JSON.stringify({ kind: 'pwc3b-first-call', createRun: { ms: started.ms, queries: createQueries },
    intake: { ms: accepted.ms, queries: intakeQueries } }));
  console.log(JSON.stringify({ kind: 'pwc3b-authorization-diagnostics',
    measurements: Object.fromEntries(['load', 'assertMachineForMutation', 'assertRunForMutation',
      'assertWorkerActivitySource'].map((method) => {
      const rows = authorizationMeasurements.filter((row) => row.method === method);
      const sortedMs = rows.map((row) => row.ms).sort((a, b) => a - b);
      const sortedQueries = rows.map((row) => row.queries).sort((a, b) => a - b);
      return [method, { count: rows.length,
        p50Ms: sortedMs[Math.floor((sortedMs.length - 1) * .5)] ?? null,
        p95Ms: sortedMs[Math.floor((sortedMs.length - 1) * .95)] ?? null,
        p50Queries: sortedQueries[Math.floor((sortedQueries.length - 1) * .5)] ?? null }];
    })) }));
  console.log(`PW-C3b real Nest/PostgreSQL assertions: ${passed}`);
} finally {
  if (target) await target.app.close(); if (legacy) await legacy.app.close(); await db.$disconnect();
}
