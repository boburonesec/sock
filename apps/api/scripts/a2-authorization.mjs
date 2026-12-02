// Operator-only A2 command. Never imported by API startup or HTTP handlers.
// Build first. Inventory is read-only; every writer needs --apply and an
// active Platform Admin ID. No default database URL or tenant is accepted.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { A2BackfillService } = require('../dist/src/modules/identity/authorization/a2-backfill.service.js');

const [command, ...args] = process.argv.slice(2);
const option = (key) => args.find((arg) => arg.startsWith(`--${key}=`))?.slice(key.length + 3);
const apply = args.includes('--apply');
const tenantId = option('tenant-id');
const operatorId = option('operator-id');
const allowed = new Set(['--apply', '--tenant-id', '--operator-id', '--source-digest',
  '--verified-digest', '--owner-role-id', '--batch-size', '--max-chunks']);
if (!['inventory', 'backfill', 'verify', 'reconcile-owner', 'shadow', 'legacy', 'restart'].includes(command) ||
    args.some((arg) => !allowed.has(arg.split('=')[0])) ||
    !tenantId || !/^[A-Za-z0-9_-]{5,80}$/.test(tenantId) ||
    (command !== 'inventory' && (!apply || !operatorId)) ||
    !process.env.DATABASE_URL) {
  throw new Error('Usage: a2-authorization <inventory|backfill|verify|reconcile-owner|shadow|legacy|restart> --tenant-id=<id> [--apply --operator-id=<platform-admin-id>]; DATABASE_URL required.');
}
if (command === 'backfill' && (!option('source-digest') || !/^[a-f0-9]{64}$/.test(option('source-digest')))) {
  throw new Error('Backfill requires --source-digest=<reviewed inventory digest>.');
}
if (command === 'restart' && (!option('source-digest') || !/^[a-f0-9]{64}$/.test(option('source-digest')))) {
  throw new Error('Restart requires --source-digest=<reviewed current inventory digest>.');
}
if (command === 'reconcile-owner' && (!option('owner-role-id') || !option('source-digest'))) {
  throw new Error('Owner reconciliation requires exact role ID and reviewed source digest.');
}
if (command === 'shadow' && (!option('verified-digest') || !/^[a-f0-9]{64}$/.test(option('verified-digest')))) {
  throw new Error('Shadow activation requires --verified-digest=<reviewed verification digest>.');
}

const db = createPrismaClient();
const service = new A2BackfillService(db);
try {
  const inventory = await service.inventory(tenantId);
  if (command === 'backfill' && inventory.sourceDigest !== option('source-digest')) {
    throw new Error('Reviewed source digest changed; run inventory again.');
  }
  let result;
  if (command === 'inventory') result = inventory;
  else if (command === 'backfill') result = await service.backfill(tenantId, operatorId,
    option('source-digest'),
    Number(option('batch-size') ?? '50'), Number(option('max-chunks') ?? 'Infinity'));
  else if (command === 'verify') result = await service.verify(tenantId, operatorId);
  else if (command === 'reconcile-owner') result = await service.reconcileOwner(tenantId,
    option('owner-role-id'), option('source-digest'), operatorId);
  else if (command === 'legacy') result = await service.deactivateShadow(tenantId, operatorId);
  else if (command === 'restart') result = await service.restartStale(tenantId, operatorId, option('source-digest'));
  else {
    const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { authorizationVerifiedDigest: true } });
    if (tenant?.authorizationVerifiedDigest !== option('verified-digest')) {
      throw new Error('Reviewed verification digest changed.');
    }
    result = await service.activateShadow(tenantId, operatorId);
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  const safe = error?.getStatus && error.getStatus() < 500 ? error.message : 'A2 command failed; inspect sanitized audit/checkpoint state.';
  process.stderr.write(`${safe}\n`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
