// Factory-owned specification Q09/Q13 against real Nest and migrated PostgreSQL.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { inventory, applyMapping } from './pw-c3c-quality-backfill-core.mjs';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { Global, Module, ValidationPipe } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaModule } = require('../dist/src/prisma/prisma.module.js');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { MachineModule } = require('../dist/src/modules/machine/machine.module.js');
const { MachineController } = require('../dist/src/modules/machine/machine.controller.js');
const { MachineService } = require('../dist/src/modules/machine/machine.service.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const { PW_C3C_QUALITY_MUTATION } = require('../dist/src/modules/identity/authorization/pw-c3c-quality.port.js');
const { PwC3cQualityService } = require('../dist/src/modules/identity/authorization/pw-c3c-quality.service.js');
const { validationExceptionFactory } = require('../dist/src/common/pipes/validation-exception.factory.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('Quality spec test requires migrated disposable A3 PostgreSQL.');
class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, MachineModule],
  providers: [{ provide: PW_C3C_QUALITY_MUTATION, useClass: PwC3cQualityService }],
  exports: [PW_C3C_QUALITY_MUTATION] })(TargetModule);
const db = createPrismaClient();
const tenantId = 'a3-tenant', factoryA = 'a3-factory-a', factoryB = 'a3-factory-b';
let passed = 0;
function check(label, value) { assert.ok(value, label); passed++; console.log(`PASS ${label}`); }
async function waitForLock(client, predicate, label) {
  for (let n = 0; n < 200; n++) {
    if (await predicate(client)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
function token(userId) { return jwt.sign({ tenantId },
  process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: userId, expiresIn: 900 }); }
async function boot(target) {
  const builder = Test.createTestingModule({ imports: target ? [TargetModule, AppModule] : [AppModule] });
  builder.overrideProvider(PrismaService).useValue(db);
  const mod = await builder.compile();
  check(target ? 'SPEC target internal port present' : 'SPEC production AppModule has no target port',
    Boolean(mod.get(MachineController).targetQuality) === target);
  const app = mod.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true,
    forbidNonWhitelisted: true, exceptionFactory: validationExceptionFactory }));
  await app.init(); await app.listen(0, '127.0.0.1');
  return { app, mod, base: await app.getUrl() };
}
async function call(base, path, body, userId, factoryId, extra = {}) {
  const res = await fetch(base + path, { method: 'POST', headers: {
    authorization: `Bearer ${token(userId)}`, 'x-factory-id': factoryId,
    'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}
async function grant(userId, key, factoryId, mode = 'FACTORY_ALL') {
  const permission = await db.permission.upsert({ where: { key },
    create: { key, name: key }, update: {} });
  const role = await db.role.create({ data: { tenantId, name: `spec-${userId}-${key}-${factoryId}` } });
  await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode: mode } });
  return db.userRole.create({ data: { tenantId, userId, roleId: role.id,
    scopeKind: 'FACTORY', factoryId } });
}
const body = (target, max) => ({ metrics: [{ code: 'WIDTH', name: 'Width', unit: 'mm',
  target, min: target - 1, max, displayOrder: 1 }] });
let target, legacy;
try {
  const userA = 'a3-user', userB = 'spec-factory-b-user';
  await db.user.create({ data: { id: userB, tenantId, name: 'Factory B reviewer',
    email: 'spec-factory-b@disposable.local' } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: userB, factoryId: factoryB } });
  await grant(userA, 'quality.write', factoryA);
  await grant(userA, 'quality.write', factoryB);
  await grant(userA, 'quality.view', factoryA);
  const configA = await grant(userA, 'quality.configuration.manage', factoryA);
  await grant(userB, 'quality.write', factoryB);
  await grant(userB, 'quality.view', factoryB);
  await grant(userB, 'quality.configuration.manage', factoryB);
  const userC = 'spec-split-binding-user';
  await db.user.create({ data: { id: userC, tenantId, name: 'Split grants',
    email: 'spec-split-binding@disposable.local' } });
  await db.userFactoryAccess.create({ data: { tenantId, userId: userC, factoryId: factoryA } });
  await grant(userC, 'quality.write', factoryA);
  await grant(userC, 'quality.configuration.manage', factoryA, 'ASSIGNED');
  await grant(userC, 'machines.write', factoryA);
  target = await boot(true); legacy = await boot(false);

  const source = await call(legacy.base, '/machines/products/a3-product/specifications',
    body(10, 11), userA, factoryA);
  check('SPEC-06 legacy create retains v1 global shape', source.status === 201 &&
    !('contractVersion' in source.body) && source.body.data.factoryId === null);
  const globalId = source.body.data.id;
  const legacyActive = await call(legacy.base, `/machines/specifications/${globalId}/activate`,
    {}, userA, factoryA);
  check('SPEC-06 legacy activation remains global v1', legacyActive.status === 201 &&
    legacyActive.body.data.status === 'ACTIVE' && !('contractVersion' in legacyActive.body));
  const legacyMetric = source.body.data.metrics[0];

  const missingA = await call(target.base, `/machines/specifications/${globalId}/activate`,
    {}, userA, factoryA);
  check('SPEC-05 global source is not target authority', missingA.status === 400 &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: globalId } })).status === 'ACTIVE');
  const invalidClientFactory = await call(target.base, '/machines/products/a3-product/specifications',
    { ...body(12, 13), factoryId: factoryB }, userA, factoryA);
  check('SPEC-02 client factory override rejected', invalidClientFactory.status === 400);
  const foreignCreate = await call(target.base, '/machines/products/a3-product/specifications',
    body(22, 23), userA, factoryB);
  check('SPEC-04 global Product does not grant B configuration to A',
    foreignCreate.status === 403 && await db.productMeasurementSpecification.count({
      where: { tenantId, factoryId: factoryB } }) === 0);
  const splitBinding = await call(target.base, '/machines/products/a3-product/specifications',
    body(24, 25), userC, factoryA);
  check('SPEC-16 unrelated factory grant cannot upgrade assigned configuration action',
    splitBinding.status === 403);
  const specA = await call(target.base, '/machines/products/a3-product/specifications',
    body(12, 13), userA, factoryA);
  const specB = await call(target.base, '/machines/products/a3-product/specifications',
    body(20, 21), userB, factoryB);
  check('SPEC-01 same global Product has independent factory drafts',
    specA.status === 201 && specB.status === 201 &&
    specA.body.contractVersion === 2 && specB.body.contractVersion === 2 &&
    specA.body.data.factoryId === factoryA && specB.body.data.factoryId === factoryB &&
    !('metrics' in specA.body.data) && !('metrics' in specB.body.data));
  const idA = specA.body.data.specificationId, idB = specB.body.data.specificationId;
  const auditBefore = await db.auditLog.count({ where: { tenantId,
    action: { in: ['QUALITY_SPECIFICATION_CREATED', 'QUALITY_SPECIFICATION_ACTIVATED'] } } });
  const foreign = await call(target.base, `/machines/specifications/${idB}/activate`,
    {}, userA, factoryA);
  check('SPEC-03 A cannot activate B spec and writes no audit', foreign.status === 400 &&
    await db.auditLog.count({ where: { tenantId, action: {
      in: ['QUALITY_SPECIFICATION_CREATED', 'QUALITY_SPECIFICATION_ACTIVATED'] } } }) === auditBefore);
  const activatedA = await call(target.base, `/machines/specifications/${idA}/activate`,
    {}, userA, factoryA);
  check('SPEC-02 A activates only A without changing B draft', activatedA.status === 201 &&
    activatedA.body.data.status === 'ACTIVE' &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: idB } })).status === 'DRAFT');

  // Preserve an old global round and its measured limits while new factory
  // configurations become active. The two factories share the global Product.
  await db.workShift.create({ data: { id: 'spec-shift-b', tenantId,
    factoryId: factoryB, code: 'DAY', name: 'Day B', startMinute: 480, endMinute: 1200 } });
  await db.employee.create({ data: { id: 'spec-mechanic-b', tenantId, factoryId: factoryB,
    name: 'Mechanic B', workProfile: 'MECHANIC', jobRole: 'MECHANIC' } });
  await db.machine.create({ data: { id: 'spec-machine-b', tenantId, factoryId: factoryB,
    code: 'MB', name: 'Machine B' } });
  await db.inspectionScheduleSlot.createMany({ data: [
    { tenantId, factoryId: factoryA, workShiftId: 'a3-shift', slotNumber: 1, minuteOffset: 15 },
    { tenantId, factoryId: factoryB, workShiftId: 'spec-shift-b', slotNumber: 1, minuteOffset: 15 },
  ] });
  const runA = await db.productionRun.create({ data: { tenantId, factoryId: factoryA,
    machineId: 'a3-machine-1', productVariantId: 'a3-variant',
    operatorEmployeeId: 'a3-mechanic', mechanicEmployeeId: 'a3-mechanic',
    workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: userA } });
  const runB = await db.productionRun.create({ data: { tenantId, factoryId: factoryB,
    machineId: 'spec-machine-b', productVariantId: 'a3-variant',
    operatorEmployeeId: 'spec-mechanic-b', mechanicEmployeeId: 'spec-mechanic-b',
    workShiftId: 'spec-shift-b', status: 'RUNNING', startedByUserId: userB } });
  const [slotA, slotB] = await Promise.all([
    db.inspectionScheduleSlot.findFirstOrThrow({ where: { tenantId, factoryId: factoryA } }),
    db.inspectionScheduleSlot.findFirstOrThrow({ where: { tenantId, factoryId: factoryB } }),
  ]);
  const oldA = await db.inspectionRound.create({ data: { tenantId,
    factoryId: factoryA, machineId: runA.machineId, productionRunId: runA.id,
    mechanicEmployeeId: runA.mechanicEmployeeId, specificationId: globalId,
    scheduleSlotId: slotA.id, scheduledAt: new Date('2020-01-01'), dedupeKey: 'spec-old-a' } });
  await db.inspectionRound.create({ data: { tenantId, factoryId: factoryB,
    machineId: runB.machineId, productionRunId: runB.id,
    mechanicEmployeeId: runB.mechanicEmployeeId, specificationId: globalId,
    scheduleSlotId: slotB.id, scheduledAt: new Date('2020-01-01'), dedupeKey: 'spec-old-b' } });
  await db.inspectionMeasurement.create({ data: { tenantId, roundId: oldA.id,
    metricId: legacyMetric.id, value: 10, target: 10, min: 9, max: 11,
    isWithinRange: true, measuredAt: new Date('2020-01-01') } });
  check('SPEC-07 historical round and limits retain source identity',
    (await db.inspectionRound.findUniqueOrThrow({ where: { id: oldA.id } })).specificationId === globalId &&
    (await db.inspectionMeasurement.findFirstOrThrow({ where: { tenantId, roundId: oldA.id } })).max.toString() === '11');
  check('SPEC-18 DB blocks rewriting measured source metric',
    await db.productMeasurementMetric.update({ where: { id: legacyMetric.id },
      data: { max: 12 } }).then(() => false, () => true));
  check('SPEC-23 composite factory FK rejects foreign tenant factory',
    await db.productMeasurementSpecification.create({ data: { tenantId,
      factoryId: 'a3-foreign-factory', productId: 'a3-product', version: 900,
      createdByUserId: userA } }).then(() => false, () => true));

  const policy = target.mod.get(A3PwService), machine = target.mod.get(MachineService);
  const revision = (await db.tenant.findUniqueOrThrow({ where: { id: tenantId } })).authorizationRevision.toString();
  const context = (userId, factoryId) => ({ tenantId, userId, activeFactoryId: factoryId,
    accessibleFactoryIds: [factoryId], roles: [], permissions: [], branchMode: 'MULTI',
    authorizationMode: 'SHADOW', authorizationRevision: revision });
  check('SPEC-05 target resolver requires explicit B configuration',
    await machine.prepareTodayRoundsTarget(context(userB, factoryB), policy)
      .then(() => false, (error) => error?.getStatus?.() === 409));
  const activatedB = await call(target.base, `/machines/specifications/${idB}/activate`,
    {}, userB, factoryB);
  check('SPEC-01/11 independent factory activation', activatedB.status === 201 &&
    activatedB.body.data.status === 'ACTIVE' &&
    await db.productMeasurementSpecification.count({ where: {
      tenantId, factoryId: factoryA, status: 'ACTIVE' } }) === 1 &&
    await db.productMeasurementSpecification.count({ where: {
      tenantId, factoryId: factoryB, status: 'ACTIVE' } }) === 1);
  await machine.prepareTodayRoundsTarget(context(userA, factoryA), policy);
  await machine.prepareTodayRoundsTarget(context(userB, factoryB), policy);
  const [todayA, todayB] = await Promise.all([
    db.inspectionRound.findFirstOrThrow({ where: { tenantId, productionRunId: runA.id,
      dedupeKey: { not: 'spec-old-a' } } }),
    db.inspectionRound.findFirstOrThrow({ where: { tenantId, productionRunId: runB.id,
      dedupeKey: { not: 'spec-old-b' } } }),
  ]);
  check('SPEC-12 target resolver selects exact factory-owned active spec',
    todayA.specificationId === idA && todayB.specificationId === idB);
  const wrongRound = db.inspectionRound.create({ data: { tenantId, factoryId: factoryB,
    machineId: runB.machineId, productionRunId: runB.id,
    mechanicEmployeeId: runB.mechanicEmployeeId, specificationId: idA,
    scheduleSlotId: slotB.id, scheduledAt: new Date(), dedupeKey: 'spec-wrong-factory' } });
  check('SPEC-23 DB trigger rejects cross-factory round spec', await wrongRound.then(() => false, () => true));

  const operator = await db.platformAdmin.create({ data: { id: 'spec-backfill-operator',
    email: 'spec-backfill-operator@disposable.local', name: 'Spec operator' } });
  const rows = await inventory(db, tenantId);
  const sourceRow = rows.find((r) => r.sourceSpecificationId === globalId);
  check('SPEC-09 inventory flags multi-factory historical mapping',
    sourceRow?.disposition === 'REQUIRES_RECONCILIATION' &&
    sourceRow.referencedFactories.join(',') === [factoryA, factoryB].join(','));
  const mapping = { tenantId, factoryId: factoryA, sourceSpecificationId: globalId,
    sourceMetricDigest: sourceRow.sourceMetricDigest, reason: 'Reviewed factory copy' };
  check('SPEC-09 ambiguous source cannot auto-clone', await applyMapping(db,
    [mapping], operator.id).then(() => false, () => true));
  const copied = await applyMapping(db, [{ ...mapping, reconciled: true },
    { ...mapping, factoryId: factoryB, reconciled: true }], operator.id);
  const copiedAgain = await applyMapping(db, [{ ...mapping, reconciled: true },
    { ...mapping, factoryId: factoryB, reconciled: true }], operator.id);
  check('SPEC-08 explicit backfill is idempotent and creates drafts',
    copied.every((r) => r.status === 'CREATED_DRAFT') &&
    copiedAgain.every((r) => r.status === 'EXISTS') &&
    await db.platformAuditLog.count({ where: { action: 'QUALITY_SPECIFICATION_FACTORY_COPY',
      tenantId } }) === 2);
  check('SPEC-23 partial unique index rejects a second B active spec',
    await db.productMeasurementSpecification.update({ where: { id: copied[1].specificationId },
      data: { status: 'ACTIVE' } }).then(() => false, () => true));
  check('SPEC-07 backfill leaves historical references unchanged',
    (await db.inspectionRound.findUniqueOrThrow({ where: { id: oldA.id } })).specificationId === globalId);

  const newGlobal = await call(legacy.base, '/machines/products/a3-product/specifications',
    body(30, 31), userA, factoryA, { 'x-target-mutation': '1' });
  check('SPEC-19/20 public header cannot activate target', newGlobal.status === 201 &&
    !('contractVersion' in newGlobal.body) && newGlobal.body.data.factoryId === null);
  const unreferenced = (await inventory(db, tenantId)).find((r) =>
    r.sourceSpecificationId === newGlobal.body.data.id);
  const driftMapping = { tenantId, factoryId: factoryA,
    sourceSpecificationId: newGlobal.body.data.id,
    sourceMetricDigest: unreferenced.sourceMetricDigest,
    reason: 'Reviewed unreferenced source', reconciled: true };
  await applyMapping(db, [driftMapping], operator.id);
  await db.productMeasurementMetric.update({ where: { id: newGlobal.body.data.metrics[0].id },
    data: { max: 32 } });
  const drift = (await inventory(db, tenantId)).find((r) =>
    r.sourceSpecificationId === newGlobal.body.data.id);
  check('SPEC-22 changed global source is reported as drift, never overwritten',
    drift.copies.some((c) => c.sourceDrift) &&
    await applyMapping(db, [driftMapping], operator.id).then(() => false, () => true));
  const newGlobalActive = await call(legacy.base,
    `/machines/specifications/${newGlobal.body.data.id}/activate?target=1`, {},
    userA, factoryA, { 'x-target-mutation': '1' });
  check('SPEC-19 legacy activation archives only global rows',
    newGlobalActive.status === 201 && !('contractVersion' in newGlobalActive.body) &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: idA } })).status === 'ACTIVE' &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: idB } })).status === 'ACTIVE');

  const draft1 = await call(target.base, '/machines/products/a3-product/specifications',
    body(14, 15), userA, factoryA);
  const draft2 = await call(target.base, '/machines/products/a3-product/specifications',
    body(16, 17), userA, factoryA);
  const statuses = await Promise.all([draft1, draft2].map((r) => call(target.base,
    `/machines/specifications/${r.body.data.specificationId}/activate`, {}, userA, factoryA)));
  check('SPEC-10 parallel activation leaves one factory active spec',
    statuses.filter((r) => r.status === 201).length === 1 &&
    statuses.filter((r) => r.status === 409).length === 1 &&
    await db.productMeasurementSpecification.count({ where: { tenantId,
      factoryId: factoryA, productId: 'a3-product', status: 'ACTIVE' } }) === 1);
  check('SPEC-11 A activation does not change B selection',
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: idB } })).status === 'ACTIVE' &&
    (await db.inspectionRound.findUniqueOrThrow({ where: { id: todayB.id } })).specificationId === idB);
  check('SPEC-18 old measured limits survive new active version',
    (await db.inspectionMeasurement.findFirstOrThrow({ where: { tenantId, roundId: oldA.id } })).max.toString() === '11' &&
    (await db.inspectionRound.findUniqueOrThrow({ where: { id: oldA.id } })).specificationId === globalId);

  const priorActive = await db.productMeasurementSpecification.findFirstOrThrow({ where: {
    tenantId, factoryId: factoryA, productId: 'a3-product', status: 'ACTIVE' } });
  const inflightDraft = await call(target.base, '/machines/products/a3-product/specifications',
    body(26, 27), userA, factoryA);
  const inflightRun = await db.productionRun.create({ data: { tenantId, factoryId: factoryA,
    machineId: 'a3-machine-1', productVariantId: 'a3-variant',
    operatorEmployeeId: 'a3-mechanic', mechanicEmployeeId: 'a3-mechanic',
    workShiftId: 'a3-shift', status: 'RUNNING', startedByUserId: userA } });
  await db.$executeRawUnsafe(`CREATE FUNCTION spec_block_round() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(88442211::bigint); RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER spec_block_round_trigger BEFORE INSERT ON "InspectionRound"
    FOR EACH ROW EXECUTE FUNCTION spec_block_round()`);
  const blocker = new Client({ connectionString: raw });
  await blocker.connect();
  let prepared, inflightActivated;
  try {
    await blocker.query('SELECT pg_advisory_lock($1::bigint)', [88442211]);
    const preparePromise = machine.prepareTodayRoundsTarget(context(userA, factoryA), policy);
    await waitForLock(blocker, async (client) => (await client.query(`SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND objid = $1 AND NOT granted LIMIT 1`, [88442211])).rowCount > 0,
    'in-flight inspection insert');
    const activationPromise = call(target.base,
      `/machines/specifications/${inflightDraft.body.data.specificationId}/activate`,
      {}, userA, factoryA);
    await waitForLock(blocker, async (client) => (await client.query(`SELECT 1 FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
        AND query LIKE '%"Factory"%' AND pid <> pg_backend_pid() LIMIT 1`)).rowCount > 0,
    'activation factory lock');
    await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [88442211]);
    prepared = await preparePromise;
    inflightActivated = await activationPromise;
  } finally {
    await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [88442211]);
    await blocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER spec_block_round_trigger ON "InspectionRound"');
    await db.$executeRawUnsafe('DROP FUNCTION spec_block_round()');
  }
  const inflightRound = await db.inspectionRound.findFirstOrThrow({ where: {
    tenantId, productionRunId: inflightRun.id } });
  check('SPEC-13 in-flight round keeps pre-activation spec under factory lock',
    prepared > 0 && inflightActivated.status === 201 &&
    inflightRound.specificationId === priorActive.id &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: {
      id: inflightDraft.body.data.specificationId } })).status === 'ACTIVE');

  const rollbackDraft = await call(target.base, '/machines/products/a3-product/specifications',
    body(18, 19), userA, factoryA);
  const rollbackId = rollbackDraft.body.data.specificationId;
  const activeBeforeFailure = await db.productMeasurementSpecification.findFirstOrThrow({ where: {
    tenantId, factoryId: factoryA, productId: 'a3-product', status: 'ACTIVE' } });
  const auditBeforeFailure = await db.auditLog.count({ where: { tenantId,
    action: 'QUALITY_SPECIFICATION_ACTIVATED' } });
  await db.$executeRawUnsafe(`CREATE FUNCTION spec_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW."action" = 'QUALITY_SPECIFICATION_ACTIVATED' THEN
      RAISE EXCEPTION 'injected audit failure'; END IF; RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER spec_fail_audit_trigger BEFORE INSERT ON "AuditLog"
    FOR EACH ROW EXECUTE FUNCTION spec_fail_audit()`);
  let failedActivation;
  try { failedActivation = await call(target.base,
    `/machines/specifications/${rollbackId}/activate`, {}, userA, factoryA); }
  finally {
    await db.$executeRawUnsafe('DROP TRIGGER spec_fail_audit_trigger ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION spec_fail_audit()');
  }
  check('SPEC-15 audit failure rolls activation and archive back atomically',
    failedActivation.status === 500 &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: rollbackId } })).status === 'DRAFT' &&
    (await db.productMeasurementSpecification.findUniqueOrThrow({ where: { id: activeBeforeFailure.id } })).status === 'ACTIVE' &&
    await db.auditLog.count({ where: { tenantId,
      action: 'QUALITY_SPECIFICATION_ACTIVATED' } }) === auditBeforeFailure);

  const businessBeforeShadow = await Promise.all([
    db.productMeasurementSpecification.count({ where: { tenantId } }),
    db.productMeasurementMetric.count({ where: { tenantId } }),
    db.inspectionRound.count({ where: { tenantId } }),
  ]);
  const observer = new A2ShadowService(db);
  for (const [operationId, resourceId] of [
    ['MachineController.specification', 'a3-product'],
    ['MachineController.activate', globalId],
  ]) await observer.observe({ operationId, resourceId,
    context: context(userA, factoryA), requiredAll: ['quality.write'],
    requiredAny: [], legacyAllowed: true });
  const observations = await db.authorizationShadowStat.findMany({ where: { tenantId,
    operationId: { in: ['MachineController.specification', 'MachineController.activate'] } } });
  const businessAfterShadow = await Promise.all([
    db.productMeasurementSpecification.count({ where: { tenantId } }),
    db.productMeasurementMetric.count({ where: { tenantId } }),
    db.inspectionRound.count({ where: { tenantId } }),
  ]);
  check('SPEC-21/22 SHADOW observes both routes without business writes or false MATCH',
    observations.length === 2 && observations.every((r) =>
      r.classification === 'UNSUPPORTED_OPERATION') &&
    businessBeforeShadow.join(',') === businessAfterShadow.join(','));

  const activeBeforeOldProbe = await db.productMeasurementSpecification.findMany({ where: {
    tenantId, productId: 'a3-product', status: 'ACTIVE' },
    select: { id: true, factoryId: true } });
  let oldUpdateCount = 0;
  try {
    await db.$transaction(async (tx) => {
      // Exact pre-factory binary predicate from HEAD MachineService.activateSpecification.
      oldUpdateCount = (await tx.productMeasurementSpecification.updateMany({ where: {
        tenantId, productId: 'a3-product', status: 'ACTIVE' },
        data: { status: 'ARCHIVED' } })).count;
      throw new Error('rollback old-binary probe');
    });
  } catch (error) {
    if (error.message !== 'rollback old-binary probe') throw error;
  }
  const activeAfterOldProbe = await db.productMeasurementSpecification.findMany({ where: {
    tenantId, productId: 'a3-product', status: 'ACTIVE' },
    select: { id: true, factoryId: true } });
  check('SPEC-OLD old binary activation predicate would archive factory ACTIVE rows',
    activeBeforeOldProbe.some((row) => row.factoryId === factoryA) &&
    activeBeforeOldProbe.some((row) => row.factoryId === factoryB) &&
    oldUpdateCount >= 2 && activeAfterOldProbe.length === activeBeforeOldProbe.length);

  await db.$executeRawUnsafe(`CREATE FUNCTION spec_pause_activation() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'QUALITY_SPECIFICATION_ACTIVATED'
      THEN PERFORM pg_advisory_xact_lock(88443399::bigint); END IF;
      RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER spec_pause_activation_trigger BEFORE INSERT
    ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION spec_pause_activation()`);
  const revocationBlocker = new Client({ connectionString: raw });
  await revocationBlocker.connect();
  let inFlightActivation;
  try {
    await revocationBlocker.query('SELECT pg_advisory_lock($1::bigint)', [88443399]);
    const activationPromise = call(target.base,
      `/machines/specifications/${rollbackId}/activate`, {}, userA, factoryA);
    await waitForLock(revocationBlocker, async (client) => (await client.query(`SELECT 1
      FROM pg_locks WHERE locktype = 'advisory' AND objid = $1
        AND NOT granted LIMIT 1`, [88443399])).rowCount > 0,
    'specification activation audit');
    const revocationPromise = (async () => db.userRole.delete({ where: { id: configA.id } }))();
    await waitForLock(revocationBlocker, async (client) => (await client.query(`SELECT 1
      FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE a.datname = current_database() AND NOT l.granted
        AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`)).rowCount > 0,
    'specification grant revocation');
    await revocationBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [88443399]);
    [inFlightActivation] = await Promise.all([activationPromise, revocationPromise]);
  } finally {
    await revocationBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [88443399]);
    await revocationBlocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER spec_pause_activation_trigger ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION spec_pause_activation()');
  }
  const deniedAfterRevoke = await call(target.base,
    `/machines/specifications/${copied[0].specificationId}/activate`, {}, userA, factoryA);
  check('SPEC-17 in-flight activation commits before queued revocation; next denied',
    inFlightActivation.status === 201 && deniedAfterRevoke.status === 403);
  console.log(`PW-C3c factory specification Nest/PostgreSQL assertions: ${passed}`);
} finally {
  if (target) await target.app.close(); if (legacy) await legacy.app.close();
  await db.$disconnect();
}
