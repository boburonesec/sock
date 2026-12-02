// Synthetic local benchmark. Requires a disposable, migrated A3 fixture DB.
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const raw = process.env.A3_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL) throw new Error('A3 disposable DATABASE_URL required.');
const url = new URL(raw);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/^paypoq_a3(?:_[a-z0-9_]+)?$/.test(url.pathname.slice(1)))
  throw new Error('A3 benchmark is local-disposable only.');
const db = new PrismaClient({ adapter: createPrismaAdapter(), log: [{ emit: 'event', level: 'query' }] });
let queryEvents = 0;
db.$on('query', () => { queryEvents++; });
const service = new A3PwService(db);
const context = { tenantId: 'a3-tenant', userId: 'a3-user', activeFactoryId: 'a3-factory-a',
  accessibleFactoryIds: ['a3-factory-a', 'a3-factory-b'], roles: [], permissions: [],
  branchMode: 'MULTI', authorizationMode: 'SHADOW' };
const percentile = (values, p) => values.slice().sort((a, b) => a - b)[Math.floor((values.length - 1) * p)].toFixed(3);
async function sample(name, n, action) {
  const before = queryEvents;
  const times = [];
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    await action();
    times.push(performance.now() - start);
  }
  console.log(JSON.stringify({ name, samples: n, p50Ms: percentile(times, 0.5),
    p95Ms: percentile(times, 0.95), queryEvents: queryEvents - before }));
}
try {
  const session = await service.load(context);
  console.log(JSON.stringify({ fixtureBindings: session.bindings.length,
    stockMovements: await db.stockMovement.count({ where: { tenantId: context.tenantId } }) }));
  const start = performance.now();
  for (let i = 0; i < 100_000; i++) service.scope(session, 'warehouse.view', 'WAREHOUSE');
  console.log(JSON.stringify({ name: 'policy-compile', iterations: 100_000,
    microsecondsPerCompile: ((performance.now() - start) * 1000 / 100_000).toFixed(3) }));
  await sample('scoped-movement-page+count', 30, () => service.stockMovementPage(session, 0, 50));
  await sample('warehouse-summary', 30, () => service.warehouseSummary(session));
  const observer = new A2ShadowService(db);
  await sample('shadow-stock-observation', 20, () => observer.observe({
    operationId: 'WarehouseController.getStock', context,
    requiredAll: ['warehouse.view'], requiredAny: [], legacyAllowed: true,
  }));
  const before = queryEvents, parallelStart = performance.now();
  await Promise.all(Array.from({ length: 16 }, () => service.stockMovementPage(session, 0, 50)));
  console.log(JSON.stringify({ name: 'parallel-16-movement-pages', wallMs: (performance.now() - parallelStart).toFixed(3),
    queryEvents: queryEvents - before }));
} finally { await db.$disconnect(); }
