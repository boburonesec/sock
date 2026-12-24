import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const tests = ["inventory-test.mjs", "authorization-test.mjs", "disclosure-test.mjs", "finance-test.mjs"];
console.log(`A0 runtime: ${process.version}; executable: ${process.execPath}`);
// No API bootstrap, generated Prisma import, migration, seed, socket or external fixture.
const result = spawnSync(process.execPath, ["--no-warnings", "--experimental-strip-types", "--test", ...tests.map((name) => fileURLToPath(new URL(name, import.meta.url)))], {
  stdio: "inherit", env: { ...process.env, DATABASE_URL: "A0_OFFLINE_NO_DATABASE" },
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
