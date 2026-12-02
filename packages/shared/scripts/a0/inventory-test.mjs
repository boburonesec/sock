import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { fixture, inventory, inventorySource, assertReviewedInventory, assertBoundaryReview, sourceSurfaces, walk, read, responseTypes, parse } from "./source.mjs";
import { loadService } from "./runtime.mjs";

test("CURRENT every discovered route matches exactly one reviewed boundary, metadata and handler", () => {
  const reviewed = fixture("endpoints");
  assertReviewedInventory(assert, inventory(), reviewed);
  assertBoundaryReview(assert, reviewed);
  console.log(`A0 inventory: ${reviewed.length} routes; ${new Set(reviewed.map((r) => r.controller)).size} controllers; ${reviewed.filter((r) => r.current.permissionMetadataAbsent).length} without permission metadata (not a public-route count).`);
});

const sample = `import { Controller as C, Get as G, Post, UseGuards } from '@nestjs/common';
import {RequirePermissions as All, RequireAnyPermissions as Any} from './decorators';
const ROOT = ['a', '/b/'] as const;
@C(ROOT) @All('class.all') @Any('class.any') @UseGuards(JwtAuthGuard, PermissionGuard)
export class One {
 @G(['/', '/items/']) @All('method.all') list() { return this.service.list(); }
 @Post('items') @Any('method.any') create() { return this.service.create(); }
}
@C('second') export class Two { @G() list() { return 1; } }`;

test("scanner resolves aliases, arrays/constants and multiple classes; all/any override independently", () => {
  const rows = inventorySource(sample);
  assert.equal(rows.length, 7);
  const get = rows.find((r) => r.path === "/b/items" && r.method === "GET");
  assert.deepEqual(get.effectiveAll, ["method.all"]);
  assert.deepEqual(get.effectiveAny, ["class.any"]);
  assert.deepEqual(get.guards, ["JwtAuthGuard", "PermissionGuard"]);
  const post = rows.find((r) => r.method === "POST");
  assert.deepEqual(post.effectiveAll, ["class.all"]);
  assert.deepEqual(post.effectiveAny, ["method.any"]);
  assert.deepEqual(get.serviceCalls, ["service.list"]);
});

test("negative control: a new route/controller file fails the reviewed inventory", () => {
  const path = "apps/api/src/new-area/new.controller.ts";
  const actual = inventory(new Map([[path, "@Controller('new') class Extra { @Get() index(){ return 1; } }"]]));
  assert.throws(() => assertReviewedInventory(assert, actual, fixture("endpoints")), /inventory drift/);
});

test("negative control: metadata or handler changes cannot pass with an unchanged classification", () => {
  const reviewed = fixture("endpoints");
  for (const key of ["effectiveAll", "handlerHash", "serviceCalls", "current"]) {
    const changed = structuredClone(reviewed);
    if (key === "current") {
      changed[0].current.boundary = "ACCIDENTALLY_PUBLIC";
      assert.throws(() => assertBoundaryReview(assert, changed), /Unclassified boundary/);
    } else {
      changed[0][key] = key === "handlerHash" ? "modified" : ["changed"];
      assert.throws(() => assertReviewedInventory(assert, inventory(), changed), /inventory drift/);
    }
  }
});

test("unsupported dynamic, inherited, versioned and duplicate routes fail closed in the scanner", () => {
  for (const code of [
    "@Controller(prefix()) class X { @Get() a(){} }",
    "@Controller('x') class X extends Base { @Get() a(){} }",
    "@Controller({path:'x',version:'2'}) class X { @Get() a(){} }",
    "@Controller('x') class X { @RequestMapping({method:0}) a(){} }",
    "@Controller('x') class X { @Get() @Version('2') a(){} }",
    "namespace Nested { @Controller('x') class X { @Get() a(){} } }",
  ]) assert.throws(() => inventorySource(code), /unsupported|unresolved|explicit/);
  const code = "@Controller('health') class X { @Get() a(){} }";
  assert.throws(() => inventory(new Map([["apps/api/src/extra.ts", code]])), /Duplicate/);
});

test("CURRENT reviewed source/projection fence detects added, removed and changed API surfaces", () => {
  assert.deepEqual(sourceSurfaces(), fixture("source-surfaces").sources,
    "Source fence drift: review authorization, fields, schemas and business predicates; never auto-refresh in CI");
});

test("CURRENT response declarations are explicit allowlists; a new nested sensitive field fails review", () => {
  const actual = walk("apps/api/src").filter((p) => p.endsWith(".types.ts")).flatMap((p) => responseTypes(read(p), p));
  const reviewed = fixture("response-types").types;
  assert.deepEqual(actual, reviewed, "Response field inventory drift requires disclosure review");
  const path = "apps/api/src/modules/production/production.types.ts";
  const changed = read(path).replace("export interface StageInventoryResponse {", "export interface StageInventoryResponse { privatePayroll: { salary: string };");
  const replacements = new Map(responseTypes(changed, path).map((row) => [row.name, row]));
  const mutated = actual.map((row) => row.source === path ? replacements.get(row.name) : row);
  assert.notDeepEqual(mutated, reviewed, "negative mutation must be detected");
});

test("offline harness rejects importing the real database adapter/env or arbitrary dependencies", () => {
  assert.throws(() => loadService("apps/api/src/prisma/client.ts"), /denied dependency: dotenv/);
});

test("TARGET catalogue is disjoint from CURRENT enforcement and retains positive typed scope semantics", () => {
  const current = fixture("default-roles");
  const target = fixture("target-catalog");
  assert.equal(current.status, "CURRENT");
  assert.equal(target.status, "TARGET");
  const keys = target.permissions.map((p) => p.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const row of fixture("endpoints")) {
    if (row.target.grant && row.target.grant !== "BY_SOURCE_DOMAIN") assert.ok(keys.includes(row.target.grant), row.target.grant);
  }
  assert.ok(keys.includes("production.routes.publish"));
  assert.ok(!current.permissions.includes("production.routes.publish"));
  assert.ok(!current.permissions.includes("access.roles.manage"));
});

test("compatibility evidence statuses and DB preflight never pretend tenant DB evidence exists", () => {
  const contracts = fixture("compatibility").contracts;
  const statuses = new Set(["CURRENT", "TARGET", "INTENTIONAL_CHANGE", "UNKNOWN", "REQUIRES_DB_EVIDENCE"]);
  for (const contract of contracts) { assert.ok(statuses.has(contract.status)); assert.ok(contract.fact); }
  assert.deepEqual(new Set(contracts.map((c) => c.status)), statuses);
  const preflight = fixture("integration-preflight");
  assert.equal(preflight.executed, false); assert.equal(preflight.defaultConnection, null);
  assert.equal(preflight.requiresExplicitDatabaseAuthorization, true);
  for (const query of preflight.readOnlyEvidenceQueries) {
    assert.match(query, /^SELECT /); assert.ok(query.includes("$1"));
    assert.doesNotMatch(query, /\b(INSERT|UPDATE|DELETE|DROP|CREATE|ALTER)\b/i);
  }
});

test("A0 target contracts are type-only exports and API never imports shared at runtime", () => {
  const index = parse(read("packages/shared/src/index.ts"));
  const declaration = index.statements.find((n) => ts.isExportDeclaration(n) && n.moduleSpecifier?.text === "./contracts/access-v2.ts");
  assert.equal(declaration.isTypeOnly, true);
  for (const path of walk("apps/api/src").filter((p) => p.endsWith(".ts"))) {
    for (const node of parse(read(path), path).statements.filter(ts.isImportDeclaration)) {
      if (node.moduleSpecifier.text === "@paypoq/shared") assert.equal(node.importClause?.isTypeOnly, true, path);
    }
  }
});
