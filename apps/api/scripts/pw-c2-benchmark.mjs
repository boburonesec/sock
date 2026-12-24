// Synthetic PW-C2 disclosure benchmark on the same disposable DB as PW-C1.
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const { PrismaClient, createPrismaAdapter } = require('../dist/src/prisma/client.js');
const { A3PwService } = require('../dist/src/modules/identity/authorization/a3-pw.service.js');
const { PwC1ReadService } = require('../dist/src/modules/identity/authorization/pw-c1-read.service.js');
const { A2ShadowService } = require('../dist/src/modules/identity/authorization/a2-shadow.service.js');
const raw = process.env.PW_C1_TEST_DATABASE_URL;
if (!raw || raw !== process.env.DATABASE_URL || !['localhost', '127.0.0.1'].includes(new URL(raw).hostname) ||
    !/^paypoq_a3_[a-z0-9_]+$/.test(new URL(raw).pathname.slice(1)))
  throw new Error('PW-C2 benchmark requires a local disposable database.');
const db = new PrismaClient({ adapter: createPrismaAdapter(), log: [{ emit: 'event', level: 'query' }] });
let queries = 0; db.$on('query', () => { queries++; });
const context = { tenantId: 'a3-tenant', userId: 'pwc2-user', activeFactoryId: 'a3-factory-a',
  accessibleFactoryIds: ['a3-factory-a', 'a3-factory-b'], roles: [], permissions: [],
  branchMode: 'MULTI', authorizationMode: 'SHADOW' };
const partial = { ...context, userId: 'pwc2-mismatch', accessibleFactoryIds: ['a3-factory-a'] };
const reads = new PwC1ReadService(db, new A3PwService(db), {});
const percentile = (values, fraction) => values.slice().sort((a,b) => a-b)[Math.floor((values.length-1)*fraction)];
async function measure(label, count, fn) {
  const times = []; const before = queries;
  for (let i = 0; i < count; i++) { const start = performance.now(); await fn(); times.push(performance.now()-start); }
  console.log(JSON.stringify({ label, samples: count,
    p50Ms: +percentile(times,.5).toFixed(3), p95Ms: +percentile(times,.95).toFixed(3),
    queries: queries-before, queriesPerCall: (queries-before)/count }));
}
try {
  for (let start=0; start<40_000; start+=1000) {
    await db.workerActivity.createMany({ data: Array.from({ length:1000 }, (_,n) => ({
      id: `pwc2-synthetic-${start+n}`, tenantId:'a3-tenant', factoryId:'a3-factory-a',
      employeeId:'a3-mechanic', productionStageId: n%2 ? 'a3-stage-2' : 'a3-stage-1',
      productVariantId:'a3-variant', quantity: 2, baseSalaryRateAmount: '1.00',
      shiftPremiumAmount: '0.25', salaryRateAmount:'1.25', activityDate:new Date('2026-10-30'),
      enteredByUserId:'a3-user',
    })), skipDuplicates:true });
  }
  await db.$executeRawUnsafe('ANALYZE "WorkerActivity"');
  console.log(JSON.stringify({ syntheticActivities: await db.workerActivity.count({
    where:{ id:{ startsWith:'pwc2-synthetic-' } } }) }));
  for (const limit of [1,50,100]) {
    await measure(`worker v2 visible limit=${limit}`, 15,
      () => reads.read('production.worker-activities', context, { limit:String(limit) }));
    await measure(`worker v2 hidden limit=${limit}`, 15,
      () => reads.read('production.worker-activities', partial, { limit:String(limit) }));
  }
  await measure('v2 operations summary aggregate', 20,
    () => reads.read('production.operations-summary', context));
  await measure('v2 operations summary hidden aggregate', 20,
    () => reads.read('production.operations-summary', partial));
  await measure('v2 machine piece rate', 20, () => reads.read('machines.rates', context));
  const observer = new A2ShadowService(db);
  await measure('v2 shadow field comparison bounded at 101', 20,
    () => observer.observe({ operationId:'ProductionController.getWorkerActivities',
      context, requiredAll:['production.view'], requiredAny:[], legacyAllowed:true }));
  const bounded = await db.authorizationShadowStat.findFirst({ where: { tenantId:'a3-tenant',
    operationId:'ProductionController.getWorkerActivities.compensation',
    classification:'UNSUPPORTED_OPERATION' } });
  if (!bounded) throw new Error('Shadow field comparison exceeded limit but did not mark unsupported.');
  const plan = await db.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT COALESCE(SUM("quantity" * "salaryRateAmount"),0) FROM "WorkerActivity"
    WHERE "tenantId"='a3-tenant' AND "factoryId"='a3-factory-a'`);
  console.log(JSON.stringify({ label:'earned-total-plan', plan:plan[0]['QUERY PLAN'][0] }));
} finally { await db.$disconnect(); }
