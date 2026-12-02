import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { fixture, parse, read } from "./source.mjs";
import { context, Decimal, loadService, plain, strictDb } from "./runtime.mjs";

test("CURRENT disclosure inventory covers explicit DTO fields, inline projections and opaque channels", () => {
  const inventory = fixture("disclosure");
  assert.equal(inventory.currentStatus, "CURRENT"); assert.equal(inventory.targetStatus, "TARGET");
  for (const surface of inventory.surfaces) {
    const source = parse(read(surface.source), surface.source);
    assert.ok(surface.currentAccess && surface.targetAccess && surface.risk);
    if (surface.type) {
      const declaration = source.statements.find((n) => ts.isInterfaceDeclaration(n) && n.name.text === surface.type);
      assert.ok(declaration, surface.type);
      const names = declaration.members.map((m) => m.name?.getText(source));
      for (const field of [...surface.publicFields, ...surface.sensitiveFields]) assert.ok(names.includes(field), `${surface.id}: ${field}`);
      // These bounded DTOs are exhaustive allowlists, not a sensitive-name regex.
      if (["production-quantity", "worker-compensation", "employee-agreement"].includes(surface.id)) {
        assert.deepEqual([...names].sort(), [...surface.publicFields, ...surface.sensitiveFields].sort());
      }
    } else {
      const methods = source.statements.filter(ts.isClassDeclaration).flatMap((c) => c.members.filter(ts.isMethodDeclaration).map((m) => m.name.getText(source)));
      for (const name of surface.methods) assert.ok(methods.includes(name), `${surface.source}#${name}`);
    }
  }
  const schema = read("apps/api/prisma/schema.prisma");
  const scalarTypes = new Set(["String", "Int", "BigInt", "Decimal", "Float", "Boolean", "DateTime", "Json", "Bytes",
    ...[...schema.matchAll(/^enum (\w+)/gm)].map((match) => match[1])]);
  for (const [model, allowed] of Object.entries(inventory.inlineScalarAllowlists)) {
    const body = schema.match(new RegExp(`^model ${model}\\s*\\{([\\s\\S]*?)^\\}`, "m"))?.[1];
    assert.ok(body, model);
    const fields = body.split("\n").flatMap((line) => {
      const [field, type] = line.trim().split(/\s+/);
      return type && scalarTypes.has(type.replace(/[?\[\]]/g, "")) ? [field] : [];
    });
    assert.deepEqual(fields, allowed, `${model}: broad inline ORM response needs disclosure review`);
  }
});

test("CURRENT run and machine includes expose shift premium; employee lookup uses a bounded projection", async () => {
  const { ProductionService } = loadService("apps/api/src/modules/production/production.service.ts");
  const { MachineService } = loadService("apps/api/src/modules/machine/machine.service.ts");
  const shift = { id: "shift", premiumPerPiece: new Decimal("0.15") };
  const db = strictDb({
    productionRun: strictDb({ findMany: async ({ where, include }) => {
      assert.equal(where.factoryId, "factory-a"); assert.equal(include.workShift, true); return [{ id: "run", workShift: shift }];
    } }),
    machine: strictDb({ findMany: async ({ include }) => {
      assert.equal(include.assignments.include.workShift, true); return [{ id: "machine", assignments: [{ workShift: shift }] }];
    } }),
    employee: strictDb({ findMany: async ({ select }) => {
      assert.deepEqual(Object.keys(select.workShift.select).sort(), ["code", "id", "name"]);
      assert.equal(select.salaryAgreement, undefined); return [];
    } }),
  });
  const production = new ProductionService(db, {});
  assert.equal((await production.getRuns(context())).data[0].workShift.premiumPerPiece.toString(), "0.15");
  assert.equal((await new MachineService(db, {}, {}).list(context())).data[0].assignments[0].workShift.premiumPerPiece.toString(), "0.15");
  assert.deepEqual(plain(await production.getLookupEmployees(context())), { data: [] });
});

test("CURRENT production activity discloses rate snapshots under quantity permission", async () => {
  const { ProductionService } = loadService("apps/api/src/modules/production/production.service.ts");
  const row = { id: "a", quantity: 10, baseSalaryRateAmount: new Decimal("2.25"), shiftPremiumAmount: new Decimal("0.1"), salaryRateAmount: new Decimal("2.35"),
    workShiftCode: "NIGHT", activityDate: new Date("2026-10-01Z"), employee: { id: "e", name: "Worker", status: "ACTIVE" }, productionStage: { id: "s", name: "Sifat", sortOrder: 1 }, productVariant: { id: "v" }, enteredBy: { id: "actor" } };
  const db = strictDb({ workerActivity: strictDb({ findMany: async ({ where, select }) => {
    assert.deepEqual(plain(where), { tenantId: "tenant-a", factoryId: "factory-a" });
    assert.equal(select.salaryRateAmount, true); return [row];
  } }) });
  const result = await new ProductionService(db, {}).getWorkerActivities(context(["Shift Receiver"], { permissions: ["production.view"] }));
  assert.equal(result.data[0].quantity, 10);
  assert.equal(result.data[0].salaryRateAmount, "2.35");
  assert.equal(typeof result.data[0].salaryRateAmount, "string");
});

test("CURRENT audit keeps opaque monetary before/after payloads; target requires explicit redaction", async () => {
  const { AuditService } = loadService("apps/api/src/modules/audit/audit.service.ts");
  const row = { id: "audit", createdAt: new Date("2026-10-01Z"), before: { salary: "100" }, after: { salary: "200" }, metadata: { price: "9.9" } };
  const result = await new AuditService(strictDb({ auditLog: strictDb({ findMany: async ({ select, where }) => {
    assert.equal(select.before, true); assert.equal(select.after, true);
    assert.equal(where.tenantId, "tenant-a"); return [row];
  } }) })).listLogs(context(["Owner"]));
  assert.deepEqual(result.data[0].after, row.after);
});

test("CURRENT recovery production reader can receive supplier amount through text enrichment", async () => {
  const { ProductionService } = loadService("apps/api/src/modules/production/production.service.ts");
  const record = { id: "c", tenantId: "tenant-a", factoryId: "factory-a", domain: "SUPPLIER_PAYMENT", sourceRecordId: "payment", requestedByUserId: "actor", resolvedByUserId: null };
  const db = strictDb({
    correctionRequest: strictDb({ findMany: async ({ where }) => { assert.equal(where.factoryId, "factory-a"); assert.equal(where.domain, undefined); return [record]; } }),
    user: strictDb({ findFirst: async () => ({ id: "actor", name: "Actor" }) }),
    supplierPayment: strictDb({ findFirst: async () => ({ supplier: { name: "Supplier" }, amount: new Decimal("69.25"), method: "CASH", paymentDate: new Date("2026-10-01Z") }) }),
  });
  const result = await new ProductionService(db, {}).getCorrectionRequests(context(["Shift Receiver"], { permissions: ["production.view"] }));
  assert.ok(result.data[0].source.details.some((d) => d.value === "69.25 so‘m"));
});

// TARGET representation assertion only, deliberately not a production projector/enforcement engine.
function assertSensitiveGroup(group) {
  assert.ok(group && typeof group === "object" && !Array.isArray(group));
  if (group.visibility === "hidden") assert.deepEqual(Object.keys(group).sort(), ["visibility"]);
  else { assert.equal(group.visibility, "visible"); assert.ok(Object.hasOwn(group, "value")); }
}
test("TARGET hidden tag forbids 0/null/extra payload; visible monetary zero is a decimal string", () => {
  assertSensitiveGroup({ visibility: "hidden" });
  assertSensitiveGroup({ visibility: "visible", value: "0" });
  for (const invalid of [0, null, { visibility: "hidden", value: 0 }, { visibility: "hidden", value: null }, { visibility: "hidden", salary: "1" }]) {
    assert.throws(() => assertSensitiveGroup(invalid));
  }
});
