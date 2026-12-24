// G0 policy-source integrity on actual Nest services and a migrated disposable DB.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
require('reflect-metadata');
const { Global, Module } = require('@nestjs/common');
const { Test } = require('@nestjs/testing');
const { Client } = require('pg');
const jwt = require('jsonwebtoken');
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { AppModule } = require('../dist/src/app.module.js');
const { PrismaModule } = require('../dist/src/prisma/prisma.module.js');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');
const { IdentityModule } = require('../dist/src/modules/identity/identity.module.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { AuthService } = require('../dist/src/modules/identity/auth/auth.service.js');
const { WarehouseModule } = require('../dist/src/modules/warehouse/warehouse.module.js');
const { PwC3cWarehouseService } = require('../dist/src/modules/identity/authorization/pw-c3c-warehouse.service.js');

const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || raw !== process.env.A3_TEST_DATABASE_URL ||
    !['127.0.0.1', 'localhost'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('G0 requires a migrated local disposable A3 database.');
class TargetModule {}
Global()(TargetModule);
Module({ imports: [PrismaModule, IdentityModule, WarehouseModule],
  providers: [PwC3cWarehouseService], exports: [PwC3cWarehouseService] })(TargetModule);
const db = new PrismaClient({ adapter: createPrismaAdapter(), log: [{ emit: 'event', level: 'query' }] });
let queries = 0, passed = 0, app;
db.$on('query', () => { queries++; });
const tenantId = 'a3-tenant', userId = 'a3-user', factoryId = 'a3-factory-a';
const warehouse1 = 'a3-warehouse-1', warehouse2 = 'a3-warehouse-2';
const stage1 = 'a3-stage-1', stage2 = 'a3-stage-2';
function check(id, value) { assert.ok(value, id); passed++; console.log(`PASS ${id}`); }
function token() { return jwt.sign({ tenantId },
  process.env.JWT_ACCESS_SECRET ?? 'local-development-jwt-secret-change-me',
  { subject: userId, expiresIn: 900 }); }
async function waitFor(client, sql, args, label) {
  for (let n = 0; n < 300; n++) {
    if ((await client.query(sql, args)).rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for ${label}`);
}
async function state() { return db.tenant.findUniqueOrThrow({ where: { id: tenantId },
  select: { authorizationRevision: true, authorizationBackfillStatus: true,
    authorizationBackfillSourceDigest: true, authorizationBackfillSourceRevision: true,
    authorizationMappingDigest: true, authorizationVerifiedDigest: true,
    authorizationVerifiedRevision: true } }); }
const context = async (auth) => ({ tenantId, userId, activeFactoryId: factoryId,
  accessibleFactoryIds: [factoryId, 'a3-factory-b'], roles: [], permissions: [],
  branchMode: 'MULTI', authorizationMode: 'LEGACY',
  authorizationRevision: (await state()).authorizationRevision.toString(), ...auth });
const correction = (zoneId = 'a3-zone-1') => ({ itemType: 'MATERIAL',
  materialId: 'a3-material', warehouseZoneId: zoneId,
  newQuantity: '7.000', reason: 'G0 scoped correction' });
let mod;
try {
  const builder = Test.createTestingModule({ imports: [TargetModule, AppModule] });
  builder.overrideProvider(PrismaService).useValue(db);
  mod = await builder.compile();
  app = mod.createNestApplication(); await app.init(); await app.listen(0, '127.0.0.1');
  const policy = mod.get(A3PwService), backfill = mod.get(A2BackfillService);
  const auth = mod.get(AuthService), target = mod.get(PwC3cWarehouseService);
  const shadow = new A2ShadowService(db);
  const operatorId = 'g0-operator';
  await db.platformAdmin.create({ data: { id: operatorId,
    email: 'g0-operator@disposable.local', name: 'G0 operator' } });
  const permission = await db.permission.upsert({ where: { key: 'warehouse.correction.create' },
    create: { key: 'warehouse.correction.create', name: 'warehouse.correction.create' }, update: {} });
  const role = await db.role.create({ data: { tenantId, name: 'G0 correction' } });
  const binding = await db.userRole.create({ data: { tenantId, userId,
    roleId: role.id, scopeKind: 'FACTORY', factoryId } });
  const grant = await db.rolePermission.create({ data: { tenantId, roleId: role.id,
    permissionId: permission.id, scopeMode: 'FACTORY_ALL' } });
  const inventory = await backfill.inventory(tenantId);
  await backfill.backfill(tenantId, operatorId, inventory.sourceDigest);
  const verified = await backfill.verify(tenantId, operatorId);
  check('G0-00 baseline verified from persisted source', verified.status === 'VERIFIED' &&
    (await state()).authorizationVerifiedDigest === verified.verifiedDigest);

  const beforeScope = await state(), beforeQuery = queries, scopeStart = performance.now();
  await db.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'WAREHOUSE_SELECTED' } });
  const afterScope = await state();
  const mappingCost = { ms: +(performance.now() - scopeStart).toFixed(3), queries: queries - beforeQuery };
  check('G0-01/BF-01 scope reduction bumps revision and invalidates verification',
    afterScope.authorizationRevision === beforeScope.authorizationRevision + 1n &&
    afterScope.authorizationBackfillStatus === 'STALE' &&
    afterScope.authorizationVerifiedDigest === null &&
    afterScope.authorizationVerifiedRevision === null &&
    afterScope.authorizationMappingDigest === null &&
    afterScope.authorizationBackfillSourceDigest === beforeScope.authorizationBackfillSourceDigest &&
    (await backfill.inventory(tenantId)).sourceDigest === inventory.sourceDigest);
  await assert.rejects(async () => policy.authorizedTransaction({ ...await context(),
    authorizationRevision: beforeScope.authorizationRevision.toString() }, async () => true),
  (error) => error.getStatus?.() === 409);
  check('G0-08 stale revision cannot authorize post-reduction target write', true);
  await assert.rejects(async () => target.stockCorrection(await context(), correction()),
    (error) => error.getStatus?.() === 403);
  check('G0-03/REV-03 empty selected warehouse grants no stock mutation',
    (await db.materialStock.findUniqueOrThrow({ where: { id: 'a3-material-stock-1' } })).quantity.toString() === '3');
  const accessAfterScope = await auth.buildMeResponse(await context());
  check('G0-13 AccessV2 returns new decimal revision and removes empty capability',
    accessAfterScope.accessV2.authorizationRevision === afterScope.authorizationRevision.toString() &&
    !accessAfterScope.accessV2.capabilities.includes('warehouse.correction.create'));

  await db.roleBindingWarehouseScope.create({ data: { tenantId, factoryId,
    bindingId: binding.id, warehouseId: warehouse1 } });
  const selectedState = await state();
  const selectedSession = await policy.load(await context());
  check('G0-04/BF-02 selected warehouse row advances revision and restricts object',
    selectedState.authorizationRevision === afterScope.authorizationRevision + 1n &&
    policy.scope(selectedSession, 'warehouse.correction.create', 'WAREHOUSE').ids.join() === warehouse1);
  await policy.assertWarehouse(selectedSession, warehouse1, 'warehouse.correction.create');
  await assert.rejects(() => policy.assertWarehouse(selectedSession, warehouse2,
    'warehouse.correction.create'), (error) => error.getStatus?.() === 404);
  await db.$transaction(async (tx) => {
    await tx.roleBindingWarehouseScope.deleteMany({ where: { bindingId: binding.id } });
    await tx.roleBindingWarehouseScope.create({ data: { tenantId, factoryId,
      bindingId: binding.id, warehouseId: warehouse2 } });
  });
  const replacedState = await state();
  const replacedScope = policy.scope(await policy.load(await context()),
    'warehouse.correction.create', 'WAREHOUSE');
  check('G0-04/REV-04 warehouse replacement is atomic and revision counts two row changes',
    replacedState.authorizationRevision === selectedState.authorizationRevision + 2n &&
    replacedScope.ids.join() === warehouse2);
  const noOpRevision = replacedState.authorizationRevision;
  await db.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'WAREHOUSE_SELECTED' } });
  check('G0-17 unchanged scope does not bump revision',
    (await state()).authorizationRevision === noOpRevision);
  const beforeRollback = await state();
  await assert.rejects(() => db.$transaction(async (tx) => {
    await tx.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'FACTORY_ALL' } });
    throw new Error('G0_ROLLBACK');
  }), /G0_ROLLBACK/);
  check('G0-06 rollback restores both grant and revision',
    (await db.rolePermission.findUniqueOrThrow({ where: { id: grant.id } })).scopeMode === 'WAREHOUSE_SELECTED' &&
    (await state()).authorizationRevision === beforeRollback.authorizationRevision);

  const stageRole = await db.role.create({ data: { tenantId, name: 'G0 stage' } });
  const stagePermission = await db.permission.upsert({ where: { key: 'production.defect.create' },
    create: { key: 'production.defect.create', name: 'production.defect.create' }, update: {} });
  const stageBinding = await db.userRole.create({ data: { tenantId, userId,
    roleId: stageRole.id, scopeKind: 'FACTORY', factoryId } });
  await db.rolePermission.create({ data: { tenantId, roleId: stageRole.id,
    permissionId: stagePermission.id, scopeMode: 'STAGE_SELECTED' } });
  await db.roleBindingStageScope.create({ data: { tenantId, factoryId,
    bindingId: stageBinding.id, stageId: stage1 } });
  const stageBefore = await state();
  await db.$transaction(async (tx) => {
    await tx.roleBindingStageScope.deleteMany({ where: { bindingId: stageBinding.id } });
    await tx.roleBindingStageScope.create({ data: { tenantId, factoryId,
      bindingId: stageBinding.id, stageId: stage2 } });
  });
  check('G0-03 selected stage replacement advances revision and restricts scope',
    (await state()).authorizationRevision === stageBefore.authorizationRevision + 2n &&
    policy.scope(await policy.load(await context()), 'production.defect.create', 'STAGE').ids.join() === stage2);

  const oldPermission = await db.permission.upsert({ where: { key: 'warehouse.threshold.manage' },
    create: { key: 'warehouse.threshold.manage', name: 'warehouse.threshold.manage' }, update: {} });
  const combinedRole = await db.role.create({ data: { tenantId, name: 'G0 combined edit' } });
  const combinedGrant = await db.rolePermission.create({ data: { tenantId,
    roleId: combinedRole.id, permissionId: permission.id, scopeMode: 'FACTORY_ALL' } });
  const combinedBefore = await state();
  await db.rolePermission.update({ where: { id: combinedGrant.id }, data: {
    permissionId: oldPermission.id, scopeMode: 'WAREHOUSE_SELECTED' } });
  check('G0-17 action and scope changed together increment exactly once',
    (await state()).authorizationRevision === combinedBefore.authorizationRevision + 1n);
  await assert.rejects(() => db.permission.update({ where: { id: permission.id },
    data: { key: 'warehouse.correction.renamed' } }));
  check('G0-16 global permission action key cannot silently change all tenants',
    (await db.permission.findUniqueOrThrow({ where: { id: permission.id } })).key === 'warehouse.correction.create');

  const broadBefore = await state();
  await db.$executeRaw`UPDATE "RolePermission" SET "scopeMode" = 'FACTORY_ALL'
    WHERE "id" = ${grant.id} AND "tenantId" = ${tenantId}`;
  const broadAfter = await state();
  check('G0-02/G0-18 old-style SQL scope widening is revision-fenced on migrated DB',
    broadAfter.authorizationRevision === broadBefore.authorizationRevision + 1n &&
    (await db.rolePermission.findUniqueOrThrow({ where: { id: grant.id } })).scopeMode === 'FACTORY_ALL');
  const beforeBroaderObserver = await db.stockMovement.count({ where: { tenantId } });
  await shadow.observe({ operationId: 'WarehouseController.createStockCorrection',
    context: { ...await context(), authorizationMode: 'SHADOW' },
    requiredAll: ['warehouse.write'], requiredAny: [], legacyAllowed: false,
    resourceId: 'a3-zone-1', secondaryId: 'a3-material', itemType: 'MATERIAL' });
  check('G0-15 changed wider scope is TARGET_BROADER without a business write',
    !!await db.authorizationShadowStat.findFirst({ where: { tenantId,
      operationId: 'WarehouseController.createStockCorrection', classification: 'TARGET_BROADER' } }) &&
    await db.stockMovement.count({ where: { tenantId } }) === beforeBroaderObserver);
  await db.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'WAREHOUSE_SELECTED' } });

  const shadowBefore = await db.stockMovement.count({ where: { tenantId } });
  await shadow.observe({ operationId: 'WarehouseController.createStockCorrection',
    context: { ...await context(), authorizationMode: 'SHADOW' },
    requiredAll: ['warehouse.write'], requiredAny: [], legacyAllowed: true,
    resourceId: 'a3-zone-1', secondaryId: 'a3-material', itemType: 'MATERIAL' });
  const shadowStat = await db.authorizationShadowStat.findFirst({ where: {
    tenantId, operationId: 'WarehouseController.createStockCorrection', classification: 'TARGET_STRICTER' } });
  check('G0-15 SHADOW reads changed scope, emits stricter and makes no business write',
    !!shadowStat && await db.stockMovement.count({ where: { tenantId } }) === shadowBefore);
  const mixed = policy.scope(await policy.load(await context()),
    'warehouse.correction.create', 'WAREHOUSE');
  check('G0-10/REV-07 separate read grant cannot widen write scope',
    mixed.ids.join() === warehouse2 && !mixed.ids.includes(warehouse1));

  const latest = await state();
  const newSource = await backfill.inventory(tenantId);
  await backfill.restartStale(tenantId, operatorId, newSource.sourceDigest);
  const resumed = await backfill.backfill(tenantId, operatorId, newSource.sourceDigest, 2, 1);
  check('G0-11/BF-04 stale checkpoint restarts without replacing explicit selections',
    resumed.status === 'IN_PROGRESS' &&
    (await db.roleBindingWarehouseScope.findFirstOrThrow({ where: { bindingId: binding.id } })).warehouseId === warehouse2 &&
    latest.authorizationBackfillStatus === 'STALE');
  await backfill.backfill(tenantId, operatorId, newSource.sourceDigest, 2);
  const reverified = await backfill.verify(tenantId, operatorId);
  check('G0-11 verified digest recomputed after mapping changes',
    reverified.status === 'VERIFIED' && reverified.verifiedDigest !== verified.verifiedDigest);
  await backfill.activateShadow(tenantId, operatorId);
  const shadowReady = await auth.buildMeResponse(await context({ authorizationMode: 'SHADOW' }));
  check('G0-13 SHADOW /auth/me uses current revision',
    shadowReady.accessV2.authorizationRevision === (await state()).authorizationRevision.toString());
  await db.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'UNKNOWN' } });
  await assert.rejects(() => auth.getContextFromAccessToken(token(), factoryId),
    (error) => error.getStatus?.() === 503);
  check('G0-09/BF-05 changed SHADOW mapping is stale, UNKNOWN never widens',
    (await state()).authorizationVerifiedDigest === null &&
    (await db.rolePermission.findUniqueOrThrow({ where: { id: grant.id } })).scopeMode === 'UNKNOWN');
  await backfill.deactivateShadow(tenantId, operatorId);
  const staleMe = await fetch(`${await app.getUrl()}/auth/me`, { headers: {
    authorization: `Bearer ${token()}`, 'x-factory-id': factoryId } });
  check('G0-13 public LEGACY /auth/me returns latest revision after recovery',
    staleMe.status === 200 &&
    (await staleMe.json()).data.accessV2.authorizationRevision === (await state()).authorizationRevision.toString());

  const beforeArchive = await state();
  await db.role.update({ where: { id: role.id }, data: { deletedAt: new Date() } });
  check('G0-05 role archive invalidates revision and removes target binding',
    (await state()).authorizationRevision === beforeArchive.authorizationRevision + 1n &&
    (await policy.load(await context())).bindings.some((row) => row.roleArchived));
  await db.role.update({ where: { id: role.id }, data: { deletedAt: null } });
  const beforeMembership = await state();
  await db.userFactoryAccess.delete({ where: { tenantId_userId_factoryId: {
    tenantId, userId, factoryId } } });
  check('G0-05/REV-06 membership removal invalidates revision and request context',
    (await state()).authorizationRevision === beforeMembership.authorizationRevision + 1n &&
    await auth.getContextFromAccessToken(token(), factoryId).then(() => false, () => true));
  await db.userFactoryAccess.create({ data: { tenantId, userId, factoryId } });

  const beforeBindingRemoval = await state();
  await db.$transaction(async (tx) => {
    await tx.roleBindingStageScope.deleteMany({ where: { bindingId: stageBinding.id } });
    await tx.userRole.delete({ where: { id: stageBinding.id } });
  });
  check('G0-05 selected binding removal invalidates revision atomically',
    (await state()).authorizationRevision === beforeBindingRemoval.authorizationRevision + 2n &&
    await db.userRole.findUnique({ where: { id: stageBinding.id } }) === null);

  const foreignTenant = 'a3-foreign-tenant';
  const foreignRole = await db.role.create({ data: { tenantId: foreignTenant, name: 'G0 foreign' } });
  const foreignGrant = await db.rolePermission.create({ data: { tenantId: foreignTenant,
    roleId: foreignRole.id, permissionId: permission.id, scopeMode: 'FACTORY_ALL' } });
  const ownBeforeForeign = await state();
  const foreignBefore = await db.tenant.findUniqueOrThrow({ where: { id: foreignTenant } });
  await db.rolePermission.update({ where: { id: foreignGrant.id }, data: {
    scopeMode: 'WAREHOUSE_SELECTED' } });
  check('G0-16 cross-tenant scope edit increments only its owning tenant',
    (await state()).authorizationRevision === ownBeforeForeign.authorizationRevision &&
    (await db.tenant.findUniqueOrThrow({ where: { id: foreignTenant } })).authorizationRevision ===
      foreignBefore.authorizationRevision + 1n);

  // Real target stock mutation holds Tenant FOR SHARE. A scope reduction must
  // queue behind it, then deny the next request after its own commit.
  await db.rolePermission.update({ where: { id: grant.id }, data: {
    scopeMode: 'WAREHOUSE_SELECTED' } });
  const raceBefore = await state(), stockBefore = await db.materialStock.findUniqueOrThrow({
    where: { id: 'a3-material-stock-2' } });
  const ledgerBefore = await db.stockMovement.count({ where: { tenantId } });
  const auditBefore = await db.auditLog.count({ where: { tenantId, action: 'STOCK_CORRECTED' } });
  const key = 88444001, blocker = new Client({ connectionString: raw });
  await db.$executeRawUnsafe(`CREATE FUNCTION g0_pause_audit() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'STOCK_CORRECTED'
      THEN PERFORM pg_advisory_xact_lock(${key}::bigint); END IF;
      RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER g0_pause_audit_trigger BEFORE INSERT
    ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION g0_pause_audit()`);
  await blocker.connect();
  let racedWrite, reduction, lockWaitMs;
  try {
    await blocker.query('SELECT pg_advisory_lock($1::bigint)', [key]);
    const oldContext = await context();
    const write = target.stockCorrection(oldContext, correction('a3-zone-2'));
    await waitFor(blocker, `SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
      AND objid = $1 AND NOT granted LIMIT 1`, [key], 'G0 stock correction audit');
    const started = performance.now();
    const change = (async () => db.rolePermission.update({ where: { id: grant.id },
      data: { scopeMode: 'UNKNOWN' } }))();
    await waitFor(blocker, `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE a.datname = current_database() AND NOT l.granted
      AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`, [],
    'G0 queued scope reduction');
    await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
    [racedWrite, reduction] = await Promise.all([write, change]);
    lockWaitMs = +(performance.now() - started).toFixed(3);
    await assert.rejects(() => target.stockCorrection(oldContext,
      correction('a3-zone-2')), (error) => error.getStatus?.() === 409);
  } finally {
    await blocker.query('SELECT pg_advisory_unlock($1::bigint)', [key]);
    await blocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER g0_pause_audit_trigger ON "AuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION g0_pause_audit()');
  }
  await assert.rejects(async () => target.stockCorrection(await context(),
    correction('a3-zone-2')), (error) => error.getStatus?.() === 403);
  console.log('G0-RACE-STATE', JSON.stringify({ contractVersion: racedWrite.contractVersion,
    scopeMode: reduction.scopeMode,
    revisionDelta: ((await state()).authorizationRevision - raceBefore.authorizationRevision).toString(),
    stock: (await db.materialStock.findUniqueOrThrow({ where: { id: stockBefore.id } })).quantity.toString(),
    ledgerDelta: await db.stockMovement.count({ where: { tenantId } }) - ledgerBefore,
    auditDelta: await db.auditLog.count({ where: { tenantId, action: 'STOCK_CORRECTED' } }) - auditBefore }));
  check('G0-07/REV-01/REV-02 in-flight stock write precedes reduction; next denied',
    racedWrite.contractVersion === 2 && reduction.scopeMode === 'UNKNOWN' &&
    (await state()).authorizationRevision === raceBefore.authorizationRevision + 1n &&
    (await db.materialStock.findUniqueOrThrow({ where: { id: stockBefore.id } })).quantity.toString() === '7' &&
    await db.stockMovement.count({ where: { tenantId } }) === ledgerBefore + 1 &&
    await db.auditLog.count({ where: { tenantId, action: 'STOCK_CORRECTED' } }) === auditBefore + 1);

  // A stale editor can use a compare-and-set predicate. One concurrent edit
  // wins; the second sees zero rows, rather than silently overwriting it.
  await db.rolePermission.update({ where: { id: grant.id }, data: { scopeMode: 'FACTORY_ALL' } });
  const editBefore = await state(), editKey = 88444002;
  const editBlocker = new Client({ connectionString: raw });
  await db.$executeRawUnsafe(`CREATE FUNCTION g0_pause_grant() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN IF OLD."id" = '${grant.id}' AND
      OLD."scopeMode" = 'FACTORY_ALL' THEN PERFORM pg_advisory_xact_lock(${editKey}::bigint);
      END IF; RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER g0_pause_grant_trigger BEFORE UPDATE OF "scopeMode"
    ON "RolePermission" FOR EACH ROW EXECUTE FUNCTION g0_pause_grant()`);
  await editBlocker.connect();
  let editResults;
  try {
    await editBlocker.query('SELECT pg_advisory_lock($1::bigint)', [editKey]);
    const first = (async () => db.rolePermission.updateMany({ where: {
      id: grant.id, tenantId, scopeMode: 'FACTORY_ALL' },
      data: { scopeMode: 'WAREHOUSE_SELECTED' } }))();
    await waitFor(editBlocker, `SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
      AND objid = $1 AND NOT granted LIMIT 1`, [editKey], 'G0 first grant edit');
    const second = (async () => db.rolePermission.updateMany({ where: {
      id: grant.id, tenantId, scopeMode: 'FACTORY_ALL' },
      data: { scopeMode: 'UNKNOWN' } }))();
    await waitFor(editBlocker, `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE a.datname = current_database() AND NOT l.granted
      AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`, [],
    'G0 second grant edit');
    await editBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [editKey]);
    editResults = await Promise.all([first, second]);
  } finally {
    await editBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [editKey]);
    await editBlocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER g0_pause_grant_trigger ON "RolePermission"');
    await db.$executeRawUnsafe('DROP FUNCTION g0_pause_grant()');
  }
  check('G0-17/REV-08 concurrent compare-and-set edits have one winner',
    editResults[0].count + editResults[1].count === 1 &&
    (await state()).authorizationRevision === editBefore.authorizationRevision + 1n &&
    (await db.rolePermission.findUniqueOrThrow({ where: { id: grant.id } })).scopeMode === 'WAREHOUSE_SELECTED');

  // Backfill may finish before a queued source edit, but it cannot leave a
  // stale COMPLETE/VERIFIED checkpoint after that edit commits.
  const backfillSource = await backfill.inventory(tenantId);
  await backfill.restartStale(tenantId, operatorId, backfillSource.sourceDigest);
  const bfKey = 88444003, bfBlocker = new Client({ connectionString: raw });
  await db.$executeRawUnsafe(`CREATE FUNCTION g0_pause_backfill() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'AUTH_A2_BACKFILL_CHUNK'
      THEN PERFORM pg_advisory_xact_lock(${bfKey}::bigint); END IF;
      RETURN NEW; END; $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER g0_pause_backfill_trigger BEFORE INSERT
    ON "PlatformAuditLog" FOR EACH ROW EXECUTE FUNCTION g0_pause_backfill()`);
  await bfBlocker.connect();
  let backfillRace;
  try {
    await bfBlocker.query('SELECT pg_advisory_lock($1::bigint)', [bfKey]);
    const filling = backfill.backfill(tenantId, operatorId, backfillSource.sourceDigest, 2);
    await waitFor(bfBlocker, `SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
      AND objid = $1 AND NOT granted LIMIT 1`, [bfKey], 'G0 backfill checkpoint');
    const changing = (async () => db.rolePermission.update({ where: { id: grant.id },
      data: { scopeMode: 'UNKNOWN' } }))();
    await waitFor(bfBlocker, `SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE a.datname = current_database() AND NOT l.granted
      AND l.locktype <> 'advisory' AND a.pid <> pg_backend_pid() LIMIT 1`, [],
    'G0 concurrent mapping edit');
    await bfBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [bfKey]);
    backfillRace = await Promise.allSettled([filling, changing]);
  } finally {
    await bfBlocker.query('SELECT pg_advisory_unlock($1::bigint)', [bfKey]);
    await bfBlocker.end();
    await db.$executeRawUnsafe('DROP TRIGGER g0_pause_backfill_trigger ON "PlatformAuditLog"');
    await db.$executeRawUnsafe('DROP FUNCTION g0_pause_backfill()');
  }
  check('G0-11/BF-03 concurrent backfill and mapping edit cannot leave stale COMPLETE',
    backfillRace[1].status === 'fulfilled' &&
    (await state()).authorizationBackfillStatus === 'STALE' &&
    (await state()).authorizationVerifiedDigest === null);

  const beforeGrantRemoval = await state();
  await db.rolePermission.delete({ where: { id: grant.id } });
  check('G0-05 grant revocation is atomic with revision',
    (await state()).authorizationRevision === beforeGrantRemoval.authorizationRevision + 1n);
  const countBeforeBackfill = await db.rolePermission.count({ where: { tenantId, roleId: role.id } });
  await backfill.restartStale(tenantId, operatorId, (await backfill.inventory(tenantId)).sourceDigest);
  await backfill.backfill(tenantId, operatorId, (await backfill.inventory(tenantId)).sourceDigest);
  check('G0-12/BF-06 backfill never restores removed grant',
    countBeforeBackfill === 0 && await db.rolePermission.count({ where: { tenantId, roleId: role.id } }) === 0);

  const samples = [];
  for (let i = 0; i < 12; i++) {
    const before = queries, started = performance.now();
    await db.rolePermission.update({ where: { id: foreignGrant.id }, data: {
      scopeMode: i % 2 ? 'WAREHOUSE_SELECTED' : 'FACTORY_ALL' } });
    samples.push({ ms: +(performance.now() - started).toFixed(3),
      clientQueries: queries - before });
  }
  const sorted = samples.map((row) => row.ms).sort((a, b) => a - b);
  const perf = { n: samples.length, p50Ms: sorted[5], p95Ms: sorted[11],
    medianClientQueries: samples.map((row) => row.clientQueries).sort((a, b) => a - b)[5] };
  check('G0-PERF repeated scope mutations each advance only owning tenant',
    (await db.tenant.findUniqueOrThrow({ where: { id: foreignTenant } })).authorizationRevision ===
      foreignBefore.authorizationRevision + 13n);
  const foreignLifecycleBefore = (await db.tenant.findUniqueOrThrow({
    where: { id: foreignTenant } })).authorizationRevision;
  const ownLifecycleBefore = (await state()).authorizationRevision;
  await db.factory.update({ where: { id: 'a3-foreign-factory' },
    data: { deletedAt: new Date() } });
  check('G0-16 factory availability change invalidates only owning tenant',
    (await db.tenant.findUniqueOrThrow({ where: { id: foreignTenant } })).authorizationRevision ===
      foreignLifecycleBefore + 1n &&
    (await state()).authorizationRevision === ownLifecycleBefore);
  const beforeTruncate = await state();
  await db.$executeRawUnsafe('TRUNCATE TABLE "RolePermission"');
  const afterTruncate = await state();
  check('G0-16 direct SQL TRUNCATE cannot leave a surviving tenant verified',
    afterTruncate.authorizationRevision === beforeTruncate.authorizationRevision + 1n &&
    afterTruncate.authorizationVerifiedDigest === null &&
    afterTruncate.authorizationBackfillStatus === 'STALE');
  console.log('G0-PERFORMANCE', JSON.stringify({ scopeMutation: mappingCost,
    revocationLockWaitMs: lockWaitMs,
    repeatedScopeMutation: perf,
    finalRevision: (await state()).authorizationRevision.toString() }));
  console.log(`PW-C4-G0 PostgreSQL assertions: ${passed}`);
} finally {
  if (app) await app.close();
  await db.$disconnect();
}
