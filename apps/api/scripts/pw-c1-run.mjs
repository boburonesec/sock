// Repeatable PW-C1 local integration runner. Creates and drops only its own DB.
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { Client } = require('pg');
const base = process.env.PW_C1_PG_BASE_URL;
if (!base) throw new Error('PW_C1_PG_BASE_URL (local PostgreSQL admin URI) is required.');
const admin = new URL(base);
if (!['127.0.0.1', 'localhost'].includes(admin.hostname) || admin.pathname !== '/postgres')
  throw new Error('PW-C1 runner only accepts a local postgres admin database.');
const name = `paypoq_a3_pwc1_${randomBytes(5).toString('hex')}`;
const database = new URL(base);
database.pathname = `/${name}`;
const client = new Client({ connectionString: base });
const env = { ...process.env, DATABASE_URL: database.toString(),
  A3_TEST_DATABASE_URL: database.toString(), PW_C1_TEST_DATABASE_URL: database.toString() };
function run(label, command, args) {
  console.log(`PW-C1 ${label}`);
  const result = spawnSync(command, args, { cwd: fileURLToPath(new URL('../../..', import.meta.url)),
    env, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${label} exited ${result.status}`);
}
await client.connect();
try {
  await client.query(`CREATE DATABASE "${name}"`);
  run('migrate', 'pnpm', ['--filter', '@paypoq/api', 'prisma:migrate:deploy']);
  run('API build', 'pnpm', ['--filter', '@paypoq/api', 'build']);
  run('A3 foundation', 'node', ['apps/api/scripts/a3-pw-postgres-test.mjs']);
  if (process.env.PW_C4_G0_TEST === '1')
    run('PW-C4-G0 revision integrity Nest/PostgreSQL integration', 'node',
      ['apps/api/scripts/pw-c4-g0-postgres-test.mjs']);
  else if (process.env.PW_C3C_SPEC_TEST === '1')
    run('PW-C3c quality specification Nest/PostgreSQL integration', 'node',
      ['apps/api/scripts/pw-c3c-quality-spec-postgres-test.mjs']);
  else
  if (process.env.PW_C3C_MACHINE_TEST === '1')
    run('PW-C3c machine real Nest/PostgreSQL integration', 'node', ['apps/api/scripts/pw-c3c-machine-postgres-api-test.mjs']);
  else if (process.env.PW_C3B_TEST === '1')
    run('PW-C3b real production mutation HTTP integration', 'node', ['apps/api/scripts/pw-c3b-postgres-api-test.mjs']);
  else if (process.env.PW_C3A_TEST === '1')
    run('PW-C3a real mutation HTTP integration', 'node', ['apps/api/scripts/pw-c3a-postgres-api-test.mjs']);
  else if (process.env.PW_C2_TEST === '1')
    run('PW-C2 disclosure HTTP integration', 'node', ['apps/api/scripts/pw-c2-postgres-api-test.mjs']);
  else run('Nest HTTP integration', 'node', ['apps/api/scripts/pw-c1-postgres-api-test.mjs']);
  if (process.env.PW_C1_BENCHMARK === '1')
    run('40k synthetic benchmark', 'node', ['apps/api/scripts/pw-c1-benchmark.mjs']);
  if (process.env.PW_C2_TEST === '1' && process.env.PW_C1_BENCHMARK === '1')
    run('PW-C2 40k disclosure benchmark', 'node', ['apps/api/scripts/pw-c2-benchmark.mjs']);
} finally {
  await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await client.end();
  console.log('PW-C1 disposable database dropped');
}
