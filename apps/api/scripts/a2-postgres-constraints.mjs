import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const raw = process.env.A2_TEST_DATABASE_URL;
if (!raw) throw new Error('A2_TEST_DATABASE_URL is required.');
const url = new URL(raw);
if (!['127.0.0.1', 'localhost'].includes(url.hostname) ||
    !/^paypoq_a2(?:_[a-z0-9_]+)?$/.test(url.pathname.slice(1))) {
  throw new Error('A2 PostgreSQL checks require an explicitly named local disposable database.');
}
const sql = fileURLToPath(new URL('./a2-postgres-constraints.sql', import.meta.url));
url.searchParams.delete('schema'); // Prisma-only URI option; libpq rejects it.
const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-q', url.toString(), '-f', sql], {
  env: { ...process.env, PGCONNECT_TIMEOUT: '5' }, encoding: 'utf8', timeout: 30_000,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error || result.status !== 0) process.exitCode = 1;
