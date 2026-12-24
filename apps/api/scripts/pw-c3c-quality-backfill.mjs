// Default: read-only inventory. --apply requires a reviewed mapping file and
// a local disposable database; no production/shared-demo mutation path.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inventory, applyMapping } from './pw-c3c-quality-backfill-core.mjs';
const require = createRequire(import.meta.url);
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const apply = process.argv.includes('--apply');
const raw = process.env.DATABASE_URL;
if (!raw) throw new Error('DATABASE_URL is required.');
const url = new URL(raw);
if (apply && (raw !== process.env.SPEC_BACKFILL_TEST_DATABASE_URL ||
  !['localhost', '127.0.0.1'].includes(url.hostname) ||
  !/^paypoq_a3_[a-z0-9_]+$/.test(url.pathname.slice(1))))
  throw new Error('Apply requires an explicitly named local disposable database.');
const db = createPrismaClient();
try {
  if (apply) {
    const at = process.argv.indexOf('--mapping');
    if (at < 0 || !process.argv[at + 1]) throw new Error('--mapping file is required.');
    const rows = JSON.parse(readFileSync(process.argv[at + 1], 'utf8'));
    const result = await applyMapping(db, rows, process.env.SPEC_BACKFILL_OPERATOR_ID);
    console.log(JSON.stringify({ mode: 'APPLY', result }));
  } else {
    const tenant = process.argv.indexOf('--tenant');
    if (tenant < 0 || !process.argv[tenant + 1]) throw new Error('--tenant ID is required.');
    console.log(JSON.stringify({ mode: 'DRY_RUN', rows: await inventory(db, process.argv[tenant + 1]) }));
  }
} finally { await db.$disconnect(); }
