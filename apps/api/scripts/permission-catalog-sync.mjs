// Explicit operator command. Never runs from API startup or authentication.
// Build API first; dry-run is the default. --apply requires the reviewed version.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPrismaClient } = require('../dist/src/prisma/client.js');
const { PERMISSION_DEFINITIONS, PERMISSION_CATALOG_VERSION } = require('../dist/src/common/role-permissions.js');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const version = args.find((arg) => arg.startsWith('--catalog-version='))?.split('=')[1];
if (args.some((arg) => arg !== '--apply' && !arg.startsWith('--catalog-version=')) ||
    (apply && version !== String(PERMISSION_CATALOG_VERSION))) {
  throw new Error(`Use dry-run with no arguments, or --apply --catalog-version=${PERMISSION_CATALOG_VERSION} after reviewing the diff.`);
}

const db = createPrismaClient();
try {
  const existing = new Set((await db.permission.findMany({ select: { key: true } })).map((row) => row.key));
  const missing = PERMISSION_DEFINITIONS.filter((key) => !existing.has(key));
  console.log(JSON.stringify({ catalogVersion: PERMISSION_CATALOG_VERSION, mode: apply ? 'APPLY' : 'DRY_RUN', missingKeys: missing }));
  if (apply && missing.length) {
    await db.permission.createMany({ data: missing.map((key) => ({ key, name: key })), skipDuplicates: true });
  }
  // Existing tenant roles, RolePermission and UserRole are never written here.
} finally {
  await db.$disconnect();
}
