// Synthetic PW-C1 read-path benchmark; local disposable paypoq_a3_* DB only.
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { PwC1ReadService } = require('../dist/src/modules/identity/authorization/pw-c1-read.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL) throw new Error('Disposable PW-C1 DATABASE_URL required.');
const url = new URL(raw);
if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/^paypoq_a3_[a-z0-9_]+$/.test(url.pathname.slice(1)))
  throw new Error('PW-C1 benchmark is local-disposable only.');
const db = new PrismaClient({ adapter: createPrismaAdapter(), log: [{ emit: 'event', level: 'query' }] });
let queryEvents = 0;
db.$on('query', () => { queryEvents++; });
const context = { tenantId: 'a3-tenant', userId: 'a3-user', activeFactoryId: 'a3-factory-a',
  accessibleFactoryIds: ['a3-factory-a', 'a3-factory-b'], roles: [], permissions: [],
  branchMode: 'MULTI', authorizationMode: 'SHADOW' };
const policy = new A3PwService(db);
const reads = new PwC1ReadService(db, policy, {});
const percentile = (numbers, fraction) => numbers.slice().sort((a, b) => a - b)[Math.floor((numbers.length - 1) * fraction)];
async function measure(label, repetitions, action) {
  const startQueries = queryEvents;
  const times = [];
  for (let i = 0; i < repetitions; i++) {
    const start = performance.now();
    await action();
    times.push(performance.now() - start);
  }
  console.log(JSON.stringify({ label, samples: repetitions,
    p50Ms: +percentile(times, 0.5).toFixed(3), p95Ms: +percentile(times, 0.95).toFixed(3),
    queries: queryEvents - startQueries, queriesPerCall: (queryEvents - startQueries) / repetitions }));
}
try {
  // One existing A3 fixture movement and any C1 concurrency rows are excluded
  // from the 40,000 synthetic IDs. Re-running the benchmark is idempotent.
  for (let start = 0; start < 40_000; start += 1000) {
    await db.stockMovement.createMany({ data: Array.from({ length: 1000 }, (_, n) => ({
      id: `pwc1-synthetic-${start + n}`, tenantId: 'a3-tenant', factoryId: 'a3-factory-a',
      warehouseId: 'a3-warehouse-2', warehouseZoneId: 'a3-zone-2',
      itemType: 'PRODUCT', movementType: 'CORRECTION', productVariantId: 'a3-variant',
      quantity: '1', unit: 'pair', recordedByUserId: 'a3-user', occurredAt: new Date(),
    })), skipDuplicates: true });
  }
  await db.$executeRawUnsafe('ANALYZE "StockMovement"');
  const count = await db.stockMovement.count({ where: { id: { startsWith: 'pwc1-synthetic-' } } });
  if (count !== 40_000) throw new Error(`Expected 40k synthetic rows; found ${count}.`);
  console.log(JSON.stringify({ syntheticMovements: count }));
  await measure('PW-C1 HTTP-equivalent target list+count', 30,
    () => reads.read('warehouse.movements', context, { limit: '50' }));
  await measure('PW-C1 movement list+count limit=1', 5,
    () => reads.read('warehouse.movements', context, { limit: '1' }));
  await measure('PW-C1 movement list+count limit=100', 5,
    () => reads.read('warehouse.movements', context, { limit: '100' }));
  await measure('PW-C1 warehouse summary', 30,
    () => reads.read('warehouse.stock-summary', context));
  const observer = new A2ShadowService(db);
  await measure('PW-C1 shadow observer', 20,
    () => observer.observe({ operationId: 'WarehouseController.getStock', context,
      requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true }));
  const session = await policy.load(context);
  const t0 = performance.now();
  for (let i = 0; i < 100_000; i++) policy.scope(session, 'warehouse.view', 'WAREHOUSE');
  console.log(JSON.stringify({ label: 'multi-role scope compile', bindings: session.bindings.length,
    microsecondsPerCompile: +((performance.now() - t0) * 1000 / 100_000).toFixed(3) }));
  for (const [label, sql] of [
    ['scoped-list', `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT id FROM "StockMovement" WHERE "tenantId" = 'a3-tenant' AND "factoryId" = 'a3-factory-a' AND "warehouseId" IN ('a3-warehouse-2') ORDER BY id ASC LIMIT 50`],
    ['scoped-count', `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT COUNT(*) FROM "StockMovement" WHERE "tenantId" = 'a3-tenant' AND "factoryId" = 'a3-factory-a' AND "warehouseId" IN ('a3-warehouse-2')`],
  ]) {
    const plan = await db.$queryRawUnsafe(sql);
    const root = plan[0]['QUERY PLAN'][0];
    console.log(JSON.stringify({ label, executionMs: root['Execution Time'], plan: root.Plan }));
  }
} finally { await db.$disconnect(); }
