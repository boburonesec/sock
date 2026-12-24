/** Load actual service code against a closed dependency allowlist: no Prisma client, env or I/O. */
import { createRequire } from "node:module";
import { resolve, dirname, join } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { read, repo } from "./source.mjs";

const apiRequire = createRequire(join(repo, "apps/api/package.json"));
export const nest = apiRequire("@nestjs/common");
export const { Decimal, sqltag: sql, PrismaClientKnownRequestError } = apiRequire("@prisma/client/runtime/client");
export const jwt = apiRequire("jsonwebtoken");
export const { Reflector } = apiRequire("@nestjs/core");
const enums = Object.fromEntries([...read("apps/api/prisma/schema.prisma").matchAll(/enum (\w+)\s*\{([^}]+)\}/g)].map(([, name, body]) => [name,
  Object.fromEntries(body.split(/\s+/).filter((word) => /^[A-Z][A-Z_]+$/.test(word)).map((word) => [word, word])),
]));
export const prisma = { ...enums, Prisma: { Decimal, sql, PrismaClientKnownRequestError, TransactionIsolationLevel: { Serializable: "Serializable" } } };

export function loadService(path, extras = {}) {
  const cache = new Map();
  const allowedSource = new Set([
    path, "apps/api/src/common/role-permissions.ts", "apps/api/src/common/factory-defaults.ts",
    "apps/api/src/common/sanitize-operator-text.ts", "apps/api/src/modules/identity/request-context/request-context.utils.ts",
    "apps/api/src/modules/identity/authorization/require-permissions.decorator.ts",
    "apps/api/src/modules/identity/authorization/require-any-permissions.decorator.ts",
    "apps/api/src/modules/identity/authorization/a2-scoped-policy.ts",
    "apps/api/src/modules/identity/authorization/a3-pw-policy.ts",
  ]);
  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    if (!allowedSource.has(file)) throw new Error(`A0 offline loader denied source import: ${file}`);
    const module = { exports: {} }; cache.set(file, module);
    const code = ts.transpileModule(read(file), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      experimentalDecorators: true, emitDecoratorMetadata: false,
    }, fileName: file }).outputText;
    const localRequire = (id) => {
      if (Object.hasOwn(extras, id)) return extras[id];
      if (id === "@nestjs/common") return { ...nest, Logger: class { warn() {} log() {} error() {} } };
      if (id === "@nestjs/core") return {};
      if (id === "jsonwebtoken") return jwt;
      if (id === "argon2") return { verify: () => { throw new Error("A0 does not authenticate real credentials"); } };
      if (id === "crypto" || id === "node:crypto") return apiRequire("node:crypto");
      if (id.endsWith("/prisma/client")) return prisma;
      if (id.startsWith(".")) {
        const absolute = resolve(repo, dirname(file), `${id}.ts`);
        const relative = absolute.slice(repo.length + 1);
        return load(relative);
      }
      throw new Error(`A0 offline loader denied dependency: ${id}`);
    };
    const context = vm.createContext({ exports: module.exports, module, require: localRequire,
      Reflect, Date, Set, Map, Buffer, URL, console,
      process: Object.freeze({ env: Object.freeze({ NEXT_PUBLIC_PILOT_SCOPE_MODE: "true" }) }),
      fetch: () => { throw new Error("A0 forbids network access"); },
    });
    new vm.Script(code, { filename: file }).runInContext(context, { timeout: 3000 });
    return module.exports;
  }
  return load(path);
}

/** All unexpected database calls throw, rather than silently resolving undefined. */
export function strictDb(methods) {
  return new Proxy(methods, { get(target, key) {
    if (key === "then") return undefined;
    if (!Object.hasOwn(target, key)) throw new Error(`Unstubbed Prisma member: ${String(key)}`);
    return target[key];
  } });
}
export function context(roles = ["Manager"], overrides = {}) {
  return { userId: "actor", tenantId: "tenant-a", activeFactoryId: "factory-a", accessibleFactoryIds: ["factory-a"],
    branchMode: "SINGLE", roles, permissions: [], ...overrides };
}
export const plain = (value) => JSON.parse(JSON.stringify(value));
