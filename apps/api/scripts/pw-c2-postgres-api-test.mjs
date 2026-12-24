// PW-C2 real controller + target provider on the PW-C1 disposable fixture.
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
const { PW_C1_TARGET_READ, PwC1ReadService } = require('../dist/src/modules/identity/authorization/pw-c1-read.service.js');
const { ProductionController } = require('../dist/src/modules/production/production.controller.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('PW-C2 requires the local PW-C1 disposable database.');

class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, ProductionModule],
  providers: [{ provide: PW_C1_TARGET_READ, useClass: PwC1ReadService }],
  exports: [PW_C1_TARGET_READ] })(TargetModule);
const db = createPrismaClient();
const tenantId = 'a3-tenant', factoryA = 'a3-factory-a', factoryB = 'a3-factory-b';
const userId = 'pwc2-user';
const token = (id) => jwt.sign({ tenantId }, process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: id, expiresIn: 900 });
let passed = 0;
const check = (id, yes) => { assert.ok(yes, id); passed++; console.log(`PASS ${id}`); };
async function boot(target) {
  const mod = await Test.createTestingModule({ imports: target ? [TargetModule, AppModule] : [AppModule] }).compile();
  check(target ? 'DISC-COMPOSITION target provider' : 'DISC-COMPOSITION production provider absent',
    Boolean(mod.get(ProductionController).target) === target);
  const app = mod.createNestApplication(); await app.init(); await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl() };
}
async function get(base, path, user = userId, factory = factoryA, headers = {}) {
  const r = await fetch(base + path, { headers: { authorization: `Bearer ${token(user)}`,
    'x-factory-id': factory, ...headers } });
  return { status: r.status, body: await r.json() };
}
async function grant(name, key, scopeMode, factoryId, stageId) {
  const role = await db.role.create({ data: { tenantId, name } });
  const permission = await db.permission.findUniqueOrThrow({ where: { key } });
  await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode } });
  const binding = await db.userRole.create({ data: { tenantId, userId, roleId: role.id,
    scopeKind: 'FACTORY', factoryId } });
  if (stageId) await db.roleBindingStageScope.create({ data: {
    tenantId, factoryId, bindingId: binding.id, stageId,
  } });
  return binding;
}
const containsMoney = (value) => /salaryRateAmount|baseSalaryRateAmount|shiftPremiumAmount|earnedAmount|123\.45|5\.75/.test(JSON.stringify(value));

try {
  await db.user.create({ data: { id: userId, tenantId, name: 'PW-C2 quantity reader',
    email: 'pwc2@disposable.local' } });
  await db.userFactoryAccess.createMany({ data: [
    { tenantId, userId, factoryId: factoryA }, { tenantId, userId, factoryId: factoryB },
  ] });
  const baseS1 = await grant('C2 base S1', 'production.view', 'STAGE_SELECTED', factoryA, 'a3-stage-1');
  await grant('C2 machine factory', 'machines.view', 'FACTORY_ALL', factoryA);
  await db.machinePieceRate.create({ data: { id: 'pwc2-rate', tenantId, factoryId: factoryA,
    productId: 'a3-product', workRole: 'MECHANIC', amount: '123.45', effectiveFrom: new Date('2020-01-01') } });
  await db.productionRun.create({ data: { id: 'pwc2-run', tenantId, factoryId: factoryA,
    machineId: 'a3-machine-1', productVariantId: 'a3-variant', operatorEmployeeId: 'a3-mechanic',
    mechanicEmployeeId: 'a3-mechanic', workShiftId: 'a3-shift', startedByUserId: 'a3-user',
    status: 'STOPPED' } });
  const snapshotBefore = await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' },
    select: { baseSalaryRateAmount: true, shiftPremiumAmount: true, salaryRateAmount: true } });
  const target = await boot(true);
  try {
    let activity = await get(target.base, '/production/worker-activities');
    check('DISC-01 quantity visible, compensation hidden at HTTP JSON', activity.status === 200 &&
      activity.body.contractVersion === 2 && activity.body.total === 1 &&
      activity.body.data[0].quantity === 3 &&
      JSON.stringify(activity.body.data[0].compensation) === '{"visibility":"hidden"}' &&
      !containsMoney(activity.body));
    const wrongStage = await grant('C2 compensation S2', 'production.compensation.view',
      'STAGE_SELECTED', factoryA, 'a3-stage-2');
    activity = await get(target.base, '/production/worker-activities');
    check('DISC-03/05 separate role and stage tuple cannot disclose S1', activity.body.total === 1 &&
      activity.body.data[0].compensation.visibility === 'hidden');
    await grant('C2 compensation factory B', 'production.compensation.view', 'FACTORY_ALL', factoryB);
    activity = await get(target.base, '/production/worker-activities');
    check('DISC-04 factory B grant does not disclose factory A', activity.body.data[0].compensation.visibility === 'hidden');
    const hiddenRate = await get(target.base, '/machines/piece-rates');
    check('DISC-06 quantity/base machine read has hidden rate', hiddenRate.status === 200 &&
      hiddenRate.body.contractVersion === 2 && hiddenRate.body.total === 1 &&
      JSON.stringify(hiddenRate.body.data[0].compensation) === '{"visibility":"hidden"}' &&
      !JSON.stringify(hiddenRate.body).includes('123.45'));
    const summaryHidden = await get(target.base, '/production/operations-summary');
    check('DISC-07 partial compensation cannot leak aggregate', summaryHidden.status === 200 &&
      summaryHidden.body.data.activityQuantity === 3 &&
      JSON.stringify(summaryHidden.body.data.compensation) === '{"visibility":"hidden"}' &&
      !containsMoney(summaryHidden.body));
    const matching = await grant('C2 compensation S1', 'production.compensation.view',
      'STAGE_SELECTED', factoryA, 'a3-stage-1');
    activity = await get(target.base, '/production/worker-activities');
    const value = activity.body.data[0].compensation.value;
    check('DISC-02 matching grant returns decimal strings', activity.body.data[0].compensation.visibility === 'visible' &&
      value.baseSalaryRateAmount === '4.25' && value.shiftPremiumAmount === '1.5' &&
      value.salaryRateAmount === '5.75' && value.earnedAmount === '17.25');
    check('DISC-08 employee nested salary/agreement omitted', !('employee' in activity.body.data[0]) &&
      !('salaryRateAmount' in activity.body.data[0]) && !('shiftPremiumAmount' in activity.body.data[0]));
    const summaryPartial = await get(target.base, '/production/operations-summary');
    check('DISC-09 authorized subset total marked as subset', summaryPartial.body.data.compensation.visibility === 'visible' &&
      summaryPartial.body.data.compensation.value.coverage === 'AUTHORIZED_BASE_SCOPE' &&
      summaryPartial.body.data.compensation.value.earnedAmount === '17.25');
    await db.workerActivity.create({ data: { id: 'pwc2-zero', tenantId, factoryId: factoryA,
      employeeId: 'a3-mechanic', productionStageId: 'a3-stage-1', productVariantId: 'a3-variant',
      quantity: 1, baseSalaryRateAmount: '0', shiftPremiumAmount: '0', salaryRateAmount: '0',
      activityDate: new Date(), enteredByUserId: 'a3-user' } });
    const zero = await get(target.base, '/production/worker-activities?id=pwc2-zero');
    check('DISC-10 actual zero remains visible string', zero.body.total === 1 &&
      zero.body.data[0].compensation.visibility === 'visible' &&
      zero.body.data[0].compensation.value.earnedAmount === '0');
    const sensitiveSearch = await get(target.base, '/production/worker-activities?search=5.75');
    check('DISC-SEARCH sensitive search unsupported', sensitiveSearch.status === 400);
    await db.rolePermission.deleteMany({ where: { tenantId, roleId: matching.roleId } });
    const noMatch = await get(target.base, '/production/worker-activities');
    check('DISC-17 revoked and unknown grants fail closed', noMatch.body.data.every((row) =>
      row.compensation.visibility === 'hidden'));
    const unknown = await grant('C2 unknown compensation', 'production.compensation.view', 'UNKNOWN', factoryA);
    const unknownResponse = await get(target.base, '/production/worker-activities');
    check('DISC-17B unknown scope does not become factory grant', unknownResponse.body.data.every((row) =>
      row.compensation.visibility === 'hidden'));
    await db.rolePermission.deleteMany({ where: { tenantId, roleId: unknown.roleId } });
    await db.rolePermission.deleteMany({ where: { tenantId, roleId: wrongStage.roleId } });
    await grant('C2 compensation factory A', 'production.compensation.view', 'FACTORY_ALL', factoryA);
    const rateVisible = await get(target.base, '/machines/piece-rates');
    check('DISC-FACTORY machine rate needs FACTORY_ALL disclosure', rateVisible.body.data[0].compensation.visibility === 'visible' &&
      rateVisible.body.data[0].compensation.value.amount === '123.45');
    const fullSummary = await get(target.base, '/production/operations-summary');
    check('DISC-09B partial base stays marked partial with broader compensation grant',
      fullSummary.body.data.compensation.value.coverage === 'AUTHORIZED_BASE_SCOPE');
    await grant('C2 base factory A', 'production.view', 'FACTORY_ALL', factoryA);
    const factorySummary = await get(target.base, '/production/operations-summary');
    check('DISC-09C full factory scope labelled FACTORY', factorySummary.body.data.compensation.visibility === 'visible' &&
      factorySummary.body.data.compensation.value.coverage === 'FACTORY');
    const nestedRoutes = ['/production/runs', '/production/shift-context',
      '/production/shift-reconciliations', '/machines/lookups'];
    for (const path of nestedRoutes) {
      const response = await get(target.base, path);
      check(`DISC-NESTED ${path}`, response.status === 200 &&
        !/premiumPerPiece|salaryAgreements|compensationType|salaryRateAmount|shiftPremiumAmount/.test(JSON.stringify(response.body)));
    }
    const snapshotAfter = await db.workerActivity.findUniqueOrThrow({ where: { id: 'a3-activity-1' },
      select: { baseSalaryRateAmount: true, shiftPremiumAmount: true, salaryRateAmount: true } });
    check('DISC-15 historical wage snapshots unchanged',
      ['baseSalaryRateAmount', 'shiftPremiumAmount', 'salaryRateAmount'].every((key) =>
        snapshotBefore[key].eq(snapshotAfter[key])));
  } finally { await target.app.close(); }

  const failurePort = new PwC1ReadService({ $transaction: async () => {
    throw new Error('private rate 123.45 employee a3-mechanic');
  } }, { load: async (context) => ({ context, bindings: [], loadedAt: new Date() }),
    scope: (_session, _action, _resource) => ({ kind: 'ALL', tenantId, factoryId: factoryA, userId }) }, {});
  class FailureModule {}
  Global()(FailureModule);
  Module({ providers: [{ provide: PW_C1_TARGET_READ, useValue: failurePort }],
    exports: [PW_C1_TARGET_READ] })(FailureModule);
  const failureMod = await Test.createTestingModule({ imports: [FailureModule, AppModule] }).compile();
  const failureApp = failureMod.createNestApplication();
  await failureApp.init(); await failureApp.listen(0, '127.0.0.1');
  try {
    const failed = await get(await failureApp.getUrl(), '/production/worker-activities');
    check('DISC-18 nested query error HTTP response has no private rate or employee ID',
      failed.status === 500 && !/123\.45|a3-mechanic/.test(JSON.stringify(failed.body)));
  } finally { await failureApp.close(); }

  const mismatchUser = 'pwc2-mismatch';
  await db.user.create({ data: { id: mismatchUser, tenantId, name: 'PW-C2 mismatch reader',
    email: 'pwc2-mismatch@disposable.local' } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: mismatchUser, factoryId: factoryA } });
  const mismatchBinding = await db.userRole.create({ data: { tenantId, userId: mismatchUser,
    roleId: baseS1.roleId, scopeKind: 'FACTORY', factoryId: factoryA } });
  await db.roleBindingStageScope.create({ data: { tenantId, factoryId: factoryA,
    bindingId: mismatchBinding.id, stageId: 'a3-stage-1' } });
  const rateUser = 'pwc2-rate-reader';
  await db.user.create({ data: { id: rateUser, tenantId, name: 'PW-C2 rate reader',
    email: 'pwc2-rate-reader@disposable.local' } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: rateUser, factoryId: factoryA } });
  const machineRole = await db.role.findFirstOrThrow({ where: { tenantId, name: 'C2 machine factory' } });
  await db.userRole.create({ data: { tenantId, userId: rateUser, roleId: machineRole.id,
    scopeKind: 'FACTORY', factoryId: factoryA } });

  const operator = await db.platformAdmin.create({ data: { id: 'pwc2-operator',
    email: 'pwc2-operator@disposable.local', name: 'PW-C2 test operator' } });
  const backfill = new A2BackfillService(db);
  const inventory = await backfill.inventory(tenantId);
  await backfill.backfill(tenantId, operator.id, inventory.sourceDigest);
  const verified = await backfill.verify(tenantId, operator.id);
  check('DISC-SHADOW verified source before activation', verified.status === 'VERIFIED');
  const activated = await backfill.activateShadow(tenantId, operator.id);
  check('DISC-SHADOW disposable tenant activated', activated.mode === 'SHADOW');

  const legacy = await boot(false);
  try {
    const response = await get(legacy.base, '/production/worker-activities?contractVersion=2',
      userId, factoryA, { 'x-target-contract': '2' });
    check('DISC-12/20 public client cannot select target contract', response.status === 200 &&
      response.body.contractVersion === undefined && response.body.total === undefined &&
      response.body.data.some((row) => row.id === 'a3-activity-1' && row.salaryRateAmount === '5.75'));
    check('DISC-13 SHADOW retains legacy response', response.body.data.some((row) =>
      row.id === 'a3-activity-2' && row.salaryRateAmount === '10'));
    const mismatch = await get(legacy.base, '/production/worker-activities', mismatchUser);
    check('DISC-13B SHADOW mismatch request still returns legacy rows', mismatch.status === 200 &&
      mismatch.body.data.some((row) => row.id === 'a3-activity-2'));
    const summary = await get(legacy.base, '/production/operations-summary', mismatchUser);
    check('DISC-SHADOW summary remains legacy', summary.status === 200 &&
      Array.isArray(summary.body.data.topWorkers) && summary.body.contractVersion === undefined);
    const rates = await get(legacy.base, '/machines/piece-rates', rateUser);
    check('DISC-SHADOW machine rates remain legacy', rates.status === 200 &&
      rates.body.data[0].amount === '123.45' && rates.body.contractVersion === undefined);
    const runs = await get(legacy.base, '/production/runs');
    check('DISC-SHADOW run response remains legacy', runs.status === 200 &&
      runs.body.data.some((row) => row.id === 'pwc2-run' && 'premiumPerPiece' in row.workShift));
    const machines = await get(legacy.base, '/machines');
    check('DISC-SHADOW machine response remains legacy', machines.status === 200 &&
      machines.body.data.some((row) => row.id === 'a3-machine-1'));
    let stat;
    for (let i = 0; i < 20; i++) {
      stat = await db.authorizationShadowStat.findFirst({ where: { tenantId,
        operationId: 'ProductionController.getWorkerActivities.compensation', classification: 'TARGET_STRICTER' } });
      if (stat) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check('DISC-14 row mismatch did not yield compensation MATCH', Boolean(stat));
    for (const [id, expected] of [
      ['ProductionController.getOperationsSummary.compensation', 'TARGET_STRICTER'],
      ['ProductionController.getOperationsSummary.derived-wage', 'TARGET_STRICTER'],
      ['MachineController.rates.compensation', 'TARGET_STRICTER'],
      ['ProductionController.getRuns.nested-compensation', 'TARGET_STRICTER'],
      ['MachineController.list.nested-compensation', 'UNSUPPORTED_OPERATION'],
    ]) {
      let fieldStat;
      for (let i = 0; i < 20; i++) {
        fieldStat = await db.authorizationShadowStat.findFirst({ where: { tenantId,
          operationId: id, classification: expected } });
        if (fieldStat) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      check(`DISC-SHADOW ${id}`, Boolean(fieldStat));
    }
    const telemetry = await db.authorizationShadowStat.findMany({ where: { tenantId },
      select: { operationId: true, classification: true, lastErrorClass: true } });
    check('DISC-18 telemetry excludes raw rates and employee IDs',
      !/123\.45|5\.75|a3-mechanic|pwc2-rate-reader/.test(JSON.stringify(telemetry)));
  } finally { await legacy.app.close(); }
  console.log(`PW-C2 HTTP security assertions: ${passed}`);
} finally { await db.$disconnect(); }
