/** A0 source inspection only. Never imports the API or opens a database. */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const read = (path) => readFileSync(join(repo, path), "utf8");
export const fixture = (name) => JSON.parse(read(`packages/shared/scripts/a0/fixtures/${name}.json`));
export const parse = (text, name = "source.ts") => {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (source.parseDiagnostics.length) throw new Error(`Cannot inspect invalid TypeScript: ${name}`);
  return source;
};
export function walk(path) {
  return readdirSync(join(repo, path), { withFileTypes: true }).flatMap((entry) => {
    const next = `${path}/${entry.name}`;
    if (["generated", "node_modules", "dist", ".next"].includes(entry.name)) return [];
    return entry.isDirectory() ? walk(next) : [next];
  }).sort();
}
export function canonicalHash(text, name = "source.ts") {
  const canonical = name.endsWith(".ts") || name.endsWith(".tsx")
    ? ts.createPrinter({ removeComments: true }).printFile(parse(text, name))
    : text.replace(/\/\/[^\n]*/g, "").replace(/\s+/g, " ").trim();
  return createHash("sha256").update(canonical).digest("hex");
}

/** Reject unresolvable metadata instead of quietly losing an endpoint. */
export function inventorySource(text, file = "fixture.controller.ts") {
  const source = parse(text, file);
  const aliases = new Map();
  const namespaces = new Set();
  const constants = new Map();
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const entry of bindings.elements) aliases.set(entry.name.text, entry.propertyName?.text ?? entry.name.text);
      }
      if (bindings && ts.isNamespaceImport(bindings) && node.moduleSpecifier.text === "@nestjs/common") namespaces.add(bindings.name.text);
    }
    if (ts.isVariableStatement(node)) {
      for (const item of node.declarationList.declarations) {
        if (ts.isIdentifier(item.name) && item.initializer) constants.set(item.name.text, item.initializer);
      }
    }
  }
  const nameOf = (expression) => {
    if (ts.isIdentifier(expression)) return aliases.get(expression.text) ?? expression.text;
    if (ts.isPropertyAccessExpression(expression) && namespaces.has(expression.expression.getText(source))) return expression.name.text;
    throw new Error(`${file}: unsupported decorator expression ${expression.getText(source)}`);
  };
  const literal = (node, seen = new Set()) => {
    if (!node) return "";
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((item) => literal(item, seen));
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return literal(node.expression, seen);
    if (ts.isIdentifier(node) && constants.has(node.text) && !seen.has(node.text)) return literal(constants.get(node.text), new Set([...seen, node.text]));
    throw new Error(`${file}: unresolved route/permission literal ${node.getText(source)}`);
  };
  const decorators = (node) => {
    const result = {};
    for (const decorator of ts.getDecorators(node) ?? []) {
      if (!ts.isCallExpression(decorator.expression)) throw new Error(`${file}: unsupported bare decorator`);
      const call = decorator.expression;
      const name = nameOf(call.expression);
      if (result[name]) throw new Error(`${file}: repeated @${name}; review decorator order explicitly`);
      result[name] = [...call.arguments];
    }
    return result;
  };
  const permissions = (decs, name) => decs[name] === undefined ? null : decs[name].flatMap((arg) => literal(arg));
  const metadata = (decs) => ({
    all: permissions(decs, "RequirePermissions"),
    any: permissions(decs, "RequireAnyPermissions"),
    guards: (decs.UseGuards ?? []).map((arg) => ts.isIdentifier(arg) ? aliases.get(arg.text) ?? arg.text : arg.getText(source)),
    decorators: Object.fromEntries(Object.entries(decs).map(([name, args]) => [name, args.map((arg) => arg.getText(source))])),
  });
  const paths = (args) => {
    if (!args?.length) return [""];
    if (args.length !== 1) throw new Error(`${file}: unsupported route argument count`);
    const arg = args[0];
    if (ts.isObjectLiteralExpression(arg)) {
      const path = arg.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText(source) === "path");
      if (arg.properties.some((item) => item.name?.getText(source) !== "path")) throw new Error(`${file}: version/host controller routing requires explicit scanner support`);
      return [literal(path?.initializer)].flat();
    }
    return [literal(arg)].flat();
  };
  const normalize = (...parts) => `/${parts.join("/").split("/").filter(Boolean).join("/")}`;
  const rows = [];
  const verbs = { Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE", Head: "HEAD", Options: "OPTIONS", All: "ALL" };
  for (const controller of source.statements.filter(ts.isClassDeclaration)) {
    const cd = decorators(controller);
    if (!cd.Controller) continue;
    if (!controller.name || controller.heritageClauses?.length) throw new Error(`${file}: inherited/anonymous controller requires explicit inspection support`);
    const classMetadata = metadata(cd);
    for (const method of controller.members.filter(ts.isMethodDeclaration)) {
      const md = decorators(method);
      if (md.RequestMapping || md.Version) throw new Error(`${file}: unsupported RequestMapping/version metadata requires explicit scanner support`);
      for (const [decorator, verb] of Object.entries(verbs)) {
        if (!md[decorator]) continue;
        if (!ts.isIdentifier(method.name) && !ts.isStringLiteral(method.name)) throw new Error(`${file}: computed route handler`);
        if (!method.body) throw new Error(`${file}: route without handler implementation`);
        const methodMetadata = metadata(md);
        const serviceCalls = [];
        const visit = (node) => {
          if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
            const receiver = node.expression.expression;
            if (ts.isPropertyAccessExpression(receiver) && receiver.expression.kind === ts.SyntaxKind.ThisKeyword) {
              serviceCalls.push(`${receiver.name.text}.${node.expression.name.text}`);
            }
          }
          ts.forEachChild(node, visit);
        };
        visit(method.body);
        for (const base of paths(cd.Controller)) for (const path of paths(md[decorator])) rows.push({
          method: verb, path: normalize(base, path), controller: controller.name.text,
          handler: method.name.text, source: file,
          classMetadata, methodMetadata,
          effectiveAll: methodMetadata.all ?? classMetadata.all ?? [],
          effectiveAny: methodMetadata.any ?? classMetadata.any ?? [],
          guards: [...classMetadata.guards, ...methodMetadata.guards],
          serviceCalls: [...new Set(serviceCalls)].sort(),
          handlerHash: canonicalHash(`class HandlerSnapshot { ${method.getText(source)} }`),
        });
      }
    }
  }
  const visitNested = (node) => {
    if (ts.isClassDeclaration(node) && node.parent !== source && decorators(node).Controller) {
      throw new Error(`${file}: nested controller requires explicit scanner support`);
    }
    ts.forEachChild(node, visitNested);
  };
  visitNested(source);
  return rows;
}

export function inventory(overrides = new Map()) {
  // Inspect all source files, not just a fixed controller filename list.
  const files = new Set(walk("apps/api/src").filter((path) => path.endsWith(".ts")));
  for (const path of overrides.keys()) files.add(path);
  const rows = [...files].sort().flatMap((path) => inventorySource(overrides.get(path) ?? read(path), path));
  const keys = new Set();
  for (const row of rows) {
    const key = `${row.method} ${row.path}`;
    if (keys.has(key)) throw new Error(`Duplicate/ambiguous route ${key}; version/host routing needs explicit review`);
    keys.add(key);
  }
  return rows.sort((a, b) => `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`));
}

export function sourceSurfaces() {
  const api = walk("apps/api/src").filter((path) => path.endsWith(".ts"));
  const clients = [
    "packages/shared/src/access.ts", "packages/shared/src/endpoints.ts", "packages/shared/src/permissions.ts",
    "apps/web/src/lib/access-control.ts", "apps/web/src/lib/pilot-scope.ts", "apps/web/src/stores/auth-store.ts",
    "apps/mobile/src/lib/auth/request-context.ts", "apps/mobile/src/lib/api/query-keys.ts", "apps/mobile/src/providers/query-cache.ts",
  ];
  return Object.fromEntries([...api, ...clients, "apps/api/prisma/schema.prisma"].sort().map((path) => [path, canonicalHash(read(path), path)]));
}

export function responseTypes(text, file) {
  const source = parse(text, file);
  return source.statements.filter((node) => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)).map((node) => ({
    source: file, name: node.name.text,
    declaration: ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, node, source),
  }));
}

export function assertReviewedInventory(assert, actual, reviewed) {
  assert.deepEqual(actual, reviewed.map(({ current, target, evidenceStatus, predicates, reviewNotes, ...route }) => route),
    "Endpoint inventory drift: new/removed route, handler, metadata or implementation needs explicit A0 review; never auto-refresh this fixture in CI");
}

export function assertBoundaryReview(assert, reviewed) {
  const boundaries = new Set(["TENANT_PERMISSION", "TENANT_SERVICE", "SESSION_SELF", "OWNER", "PRIVILEGED_TENANT", "PLATFORM", "BOT", "TV", "AUTHENTICATION", "PUBLIC_HEALTH"]);
  for (const row of reviewed) {
    assert.equal(row.current.status, "CURRENT");
    assert.ok(boundaries.has(row.current.boundary), `Unclassified boundary: ${row.path}`);
    assert.ok(row.predicates.length > 40, `Missing service/object review: ${row.path}`);
    assert.equal(row.target.status, "TARGET");
    assert.ok(Object.hasOwn(row.target, "operation") && Object.hasOwn(row.target, "grant"));
    assert.equal(row.evidenceStatus, "SOURCE_AND_OFFLINE_FIXTURES_NOT_LIVE_DB");
  }
}

export function relativeFile(path) { return relative(repo, path).split("\\").join("/"); }
