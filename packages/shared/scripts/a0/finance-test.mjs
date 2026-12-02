import assert from "node:assert/strict";
import test from "node:test";
import { context, Decimal, loadService, plain, strictDb } from "./runtime.mjs";

const { FinanceService } = loadService("apps/api/src/modules/finance/finance.service.ts");
const { SalesService } = loadService("apps/api/src/modules/sales/sales.service.ts");
const { SupplierService } = loadService("apps/api/src/modules/supplier/supplier.service.ts");
const D = (value) => new Decimal(value);
const denied = (e) => e.getStatus?.() === 403;
const conflict = (e) => e.getStatus?.() === 409;

/** Strict transaction double tests actual service code, not PostgreSQL isolation. */
function transitionFixture(kind, requester = "requester", status = "REQUESTED") {
  let record = { id: "request", tenantId: "tenant-a", factoryId: "factory-a", type: "ADVANCE", status, amount: D("10.25"), requestedBy: { id: requester } };
  const audits = [], history = [], queries = [];
  const table = strictDb({
    findFirst: async ({ where }) => {
      queries.push(plain(where));
      assert.equal(where.tenantId, "tenant-a"); assert.equal(where.factoryId, "factory-a");
      return { ...record };
    },
    findFirstOrThrow: async () => ({ ...record }),
    updateMany: async ({ where, data }) => {
      assert.equal(where.tenantId, "tenant-a"); assert.equal(where.factoryId, "factory-a");
      const expected = typeof where.status === "string" ? [where.status] : where.status.in;
      if (!expected.includes(record.status)) return { count: 0 };
      record = { ...record, ...data }; return { count: 1 };
    },
  });
  const tx = strictDb({ [kind === "expense" ? "expense" : "employeeAdjustment"]: table,
    expenseApproval: strictDb({ create: async ({ data }) => { history.push(data); return data; } }) });
  const db = strictDb({ $transaction: async (callback) => {
    const before = { ...record }, auditCount = audits.length, historyCount = history.length;
    try { return await callback(tx); } catch (error) { record = before; audits.length = auditCount; history.length = historyCount; throw error; }
  } });
  const service = new FinanceService(db, { createWithTransaction: async (actualTx, event) => { assert.equal(actualTx, tx); audits.push(event); } });
  return { service, audits, history, queries, record: () => record };
}

for (const kind of ["expense", "advance"]) {
  const suffix = kind === "expense" ? "Expense" : "Advance";
  test(`FIN-01 CURRENT ${kind}: requester denied; Owner exception is audited`, async () => {
    const self = transitionFixture(kind, "actor");
    await assert.rejects(() => self.service[`approve${suffix}`](context(["Manager"]), "request"), denied);
    assert.equal(self.record().status, "REQUESTED"); assert.equal(self.audits.length, 0);
    const paidSelf = transitionFixture(kind, "actor", "APPROVED");
    await assert.rejects(() => paidSelf.service[`pay${suffix}`](context(["Accountant"]), "request"), denied);
    await self.service[`approve${suffix}`](context(["Owner"]), "request");
    await self.service[`pay${suffix}`](context(["Owner"]), "request");
    assert.equal(self.record().status, "PAID"); assert.equal(self.audits.length, 2);
    for (const event of self.audits) {
      assert.equal(event.userId, "actor"); assert.equal(event.tenantId, "tenant-a");
      assert.equal(event.metadata.isSelfActionOverride, true); assert.equal(event.metadata.actorRole, "Owner");
      assert.match(event.metadata.warning, /self-created/);
    }
    if (kind === "expense") assert.deepEqual(self.history.map((h) => h.action), ["APPROVED", "PAID"]);
  });

  test(`FIN-02 CURRENT ${kind}: different requester, same approver/payer is allowed`, async () => {
    const f = transitionFixture(kind);
    const actor = context(["Manager", "Accountant"]);
    await f.service[`approve${suffix}`](actor, "request");
    await f.service[`pay${suffix}`](actor, "request");
    assert.equal(f.record().approvedByUserId, "actor"); assert.equal(f.record().paidByUserId, "actor");
    assert.equal(f.record().status, "PAID");
    for (const event of f.audits) assert.equal(event.metadata, undefined);
    assert.equal(f.audits[0].before.status, "REQUESTED"); assert.equal(f.audits[1].before.status, "APPROVED");
  });

  test(`CURRENT ${kind}: pay-before-approval and repeated transition conflict`, async () => {
    const f = transitionFixture(kind);
    await assert.rejects(() => f.service[`pay${suffix}`](context(), "request"), conflict);
    await f.service[`approve${suffix}`](context(), "request");
    await assert.rejects(() => f.service[`approve${suffix}`](context(), "request"), conflict);
    assert.equal(f.audits.length, 1);
  });

  test(`CURRENT ${kind}: rejection is terminal for approve/pay`, async () => {
    const f = transitionFixture(kind);
    await f.service[`reject${suffix}`](context(), "request");
    assert.equal(f.record().status, "REJECTED");
    await assert.rejects(() => f.service[`approve${suffix}`](context(), "request"), conflict);
    await assert.rejects(() => f.service[`pay${suffix}`](context(), "request"), conflict);
  });
}

test("CURRENT expense cancellation accepts requested/approved but not paid", async () => {
  for (const status of ["REQUESTED", "APPROVED"]) {
    const f = transitionFixture("expense", "actor", status);
    await f.service.cancelExpense(context(["Accountant"]), "request");
    assert.equal(f.record().status, "CANCELLED");
  }
  await assert.rejects(() => transitionFixture("expense", "requester", "PAID").service.cancelExpense(context(), "request"), conflict);
});

function payrollFixture(status = "CALCULATED") {
  const time = new Date("2026-10-01T00:00:00.000Z");
  let period = { id: "period", tenantId: "tenant-a", factoryId: "factory-a", month: time, status,
    calculationRevision: 2, approvedRevision: 2, approvedByUserId: "previous-approver", approvedAt: time,
    totalWorkedAmount: D(0), totalBonusAmount: D(0), totalPenaltyAmount: D(0), totalAdvanceAmount: D(0),
    totalFinalAmount: D(0), totalPaidAmount: D(0), totalRemainingAmount: D(0) };
  const variant = { id: "v", product: { name: "Sock" }, color: { name: "Black" }, material: { name: "Cotton" }, season: { name: "Winter" } };
  const activities = [
    { id: "historic-night", employeeId: "piece", quantity: 10, salaryRateAmount: D("2.35"), activityDate: time, productionStage: { id: "s", name: "Sifat" }, productVariant: variant },
    { id: "historic-day", employeeId: "piece", quantity: 3, salaryRateAmount: D("0.1"), activityDate: time, productionStage: { id: "s", name: "Sifat" }, productVariant: variant },
  ];
  const adjustments = [["BONUS", "3"], ["PENALTY", "1"], ["ADVANCE", "30"]].map(([type, amount]) => ({ id: type, employeeId: "piece", type, amount: D(amount), status: "PAID", reason: "fixture", requestedAt: time }));
  const audits = [], queries = []; let items = [], adjustmentUpdate;
  const tx = strictDb({
    $queryRaw: async (query) => { queries.push(query); assert.match(query.text, /FOR UPDATE/); assert.deepEqual(query.values, ["period", "tenant-a", "factory-a"]); return [{ id: "period" }]; },
    payrollPeriod: strictDb({
      findFirst: async ({ where }) => { assert.deepEqual(plain(where), { id: "period", tenantId: "tenant-a", factoryId: "factory-a" }); return { ...period }; },
      update: async ({ data }) => { period = { ...period, ...data, calculationRevision: period.calculationRevision + (data.calculationRevision?.increment ?? 0) }; return period; },
    }),
    workerActivity: strictDb({ findMany: async ({ where }) => { assert.equal(where.factoryId, "factory-a"); return activities; } }),
    employeeAdjustment: strictDb({ findMany: async () => adjustments, updateMany: async ({ data }) => { adjustmentUpdate = data; return { count: adjustments.length }; } }),
    employeeSalaryAgreement: strictDb({ findMany: async () => [{ id: "agreement", employeeId: "salary", monthlyAmount: D("100.50"), effectiveFrom: time, effectiveTo: null }] }),
    employee: strictDb({ findMany: async () => [{ id: "piece", name: "Piece", status: "ACTIVE" }, { id: "salary", name: "Salary", status: "ACTIVE" }] }),
    payrollItem: strictDb({ deleteMany: async () => { items = []; return { count: 0 }; }, createMany: async ({ data }) => { items = data; return { count: data.length }; } }),
  });
  const db = strictDb({ $transaction: async (callback) => callback(tx), correctionRequest: strictDb({ count: async () => 0 }) });
  const service = new FinanceService(db, { createWithTransaction: async (actual, event) => { assert.equal(actual, tx); audits.push(event); } });
  return { service, audits, queries, items: () => items, period: () => period, adjustmentUpdate: () => adjustmentUpdate };
}

test("FIN-03 CURRENT real payroll calculation uses activity rate snapshots, salaried agreement and zero floor", async () => {
  const f = payrollFixture();
  const result = await f.service.calculatePayrollPeriod(context(), "period");
  const piece = f.items().find((i) => i.employeeId === "piece");
  const salary = f.items().find((i) => i.employeeId === "salary");
  assert.equal(piece.workedAmount.toString(), "23.8");
  assert.equal(piece.calculationSnapshot.rawFinalAmount, "-4.2");
  assert.equal(piece.finalAmount.toString(), "0"); assert.equal(piece.status, "PAID");
  assert.deepEqual(piece.calculationSnapshot.activities.map((a) => a.salaryRateAmount), ["2.35", "0.1"]);
  assert.equal(salary.workedAmount.toString(), "100.5");
  assert.equal(salary.calculationSnapshot.compensation.salaryAgreementId, "agreement");
  assert.equal(result.data.totalWorkedAmount, "124.3"); assert.equal(result.data.totalFinalAmount, "100.5");
  assert.equal(typeof result.data.totalFinalAmount, "string");
  assert.equal(f.adjustmentUpdate().status, "APPLIED");
});

test("CURRENT recalculation increments revision, invalidates approval and audits the old approval", async () => {
  const f = payrollFixture();
  await f.service.calculatePayrollPeriod(context(), "period");
  assert.equal(f.period().calculationRevision, 3);
  assert.equal(f.period().approvedRevision, null); assert.equal(f.period().approvedByUserId, null);
  const invalidation = f.audits.find((a) => a.action === "PAYROLL_APPROVAL_INVALIDATED");
  assert.ok(invalidation); assert.equal(invalidation.before.approvedRevision, 2);
  assert.equal(invalidation.after.approvedRevision, null);
  assert.equal(invalidation.metadata.newCalculationRevision, 3);
});

test("CURRENT paid/closed payroll cannot be recalculated; stale approval cannot support payment", async () => {
  for (const status of ["PAID", "PARTIALLY_PAID", "CLOSED"]) {
    const f = payrollFixture(status);
    await assert.rejects(() => f.service.calculatePayrollPeriod(context(), "period"), conflict);
    assert.equal(f.items().length, 0); assert.equal(f.audits.length, 0);
  }
  const service = payrollFixture().service;
  assert.throws(() => service.assertCurrentPayrollApproval({ calculationRevision: 3, approvedRevision: 2, approvedByUserId: "u", approvedAt: new Date() }), conflict);
  assert.doesNotThrow(() => service.assertCurrentPayrollApproval({ calculationRevision: 3, approvedRevision: 3, approvedByUserId: "u", approvedAt: new Date() }));
});

test("CURRENT payroll approval captures revision; close requires explicit confirmation and full paid state", async () => {
  const f = payrollFixture();
  f.period().approvedRevision = null;
  await f.service.approvePayrollPeriod(context(), "period");
  assert.equal(f.period().approvedRevision, 2); assert.equal(f.period().approvedByUserId, "actor");
  await assert.rejects(() => f.service.closePayrollPeriod(context(), "period", { confirm: true }), conflict);
  const paid = payrollFixture("PAID");
  await assert.rejects(() => paid.service.closePayrollPeriod(context(), "period", { confirm: false }), (e) => e.getStatus?.() === 400);
  await paid.service.closePayrollPeriod(context(), "period", { confirm: true });
  assert.equal(paid.period().status, "CLOSED");
  assert.ok(paid.audits.some((a) => a.action === "PAYROLL_PERIOD_CLOSED"));
});

test("FIN-03 CURRENT payroll payment preserves approval, aggregates totals and rejects overpay/stale/closed/readiness blockers", async () => {
  const period = { id: "period", status: "CALCULATED", calculationRevision: 3, approvedRevision: 3,
    approvedByUserId: "approver", approvedAt: new Date("2026-10-01Z"), totalWorkedAmount: D("10.1"),
    totalBonusAmount: D(0), totalPenaltyAmount: D(0), totalAdvanceAmount: D(0), totalFinalAmount: D("10.1"), totalPaidAmount: D(0), totalRemainingAmount: D("10.1") };
  const item = { id: "item", finalAmount: D("10.1"), paidAmount: D(0), remainingAmount: D("10.1") };
  const payments = [], audits = []; let blockers = 0;
  const tx = strictDb({
    $queryRaw: async (sql) => { assert.match(sql.text, /FOR UPDATE/); assert.deepEqual(sql.values, ["period", "tenant-a", "factory-a"]); return [{ id: "period" }]; },
    payrollPeriod: strictDb({ findFirst: async () => ({ ...period }), update: async ({ data }) => Object.assign(period, data) }),
    payrollItem: strictDb({
      findFirst: async ({ where }) => { assert.deepEqual(plain(where), { id: "item", tenantId: "tenant-a", factoryId: "factory-a", payrollPeriodId: "period" }); return { ...item }; },
      update: async ({ data }) => Object.assign(item, data),
      aggregate: async ({ where }) => { assert.deepEqual(plain(where), { tenantId: "tenant-a", factoryId: "factory-a", payrollPeriodId: "period" }); return { _sum: { finalAmount: item.finalAmount, paidAmount: item.paidAmount, remainingAmount: item.remainingAmount } }; },
    }),
    payrollPayment: strictDb({ create: async ({ data }) => { const saved = { ...data, id: `payment-${payments.length}` }; payments.push(saved); return saved; } }),
  });
  const db = strictDb({ $transaction: async (fn) => fn(tx), correctionRequest: strictDb({ count: async () => blockers }) });
  const service = new FinanceService(db, { createWithTransaction: async (actual, event) => { assert.equal(actual, tx); audits.push(event); } });
  const pay = (amount) => service.payPayrollPeriod(context(["Accountant"]), "period", { payrollItemId: "item", amount, method: "CASH" });
  assert.equal((await pay("0.1")).data.amount, "0.1");
  assert.equal(period.status, "PARTIALLY_PAID"); assert.equal(period.totalRemainingAmount.toString(), "10");
  assert.equal(period.approvedRevision, 3); assert.equal(item.status, "PARTIALLY_PAID");
  await assert.rejects(() => pay("10.01"), conflict);
  period.approvedRevision = 2; await assert.rejects(() => pay("1"), conflict); period.approvedRevision = 3;
  period.status = "CLOSED"; await assert.rejects(() => pay("1"), conflict); period.status = "PARTIALLY_PAID";
  blockers = 1; await assert.rejects(() => pay("1"), conflict); blockers = 0;
  assert.equal(payments.length, 1, "denied payments create no payment row");
  await pay("10");
  assert.equal(item.status, "PAID"); assert.equal(period.status, "PAID");
  assert.equal(period.totalPaidAmount.toString(), "10.1"); assert.equal(period.totalRemainingAmount.toString(), "0");
  assert.equal(period.totalFinalAmount.toString(), "10.1"); assert.equal(period.approvedRevision, 3);
  assert.deepEqual(audits.map((event) => event.action), ["PAYROLL_PAYMENT_CREATED", "PAYROLL_PERIOD_PAYMENT_STATUS_UPDATED", "PAYROLL_PAYMENT_CREATED", "PAYROLL_PERIOD_PAYMENT_STATUS_UPDATED"]);
});

test("FIN-03 CURRENT supplier payment rejects mismatched/duplicate allocations before any DB access", async () => {
  const service = new SupplierService(strictDb({}), {});
  const pay = (allocations) => service.createPayment(context(), { supplierId: "supplier", amount: "10.1", method: "CASH", allocations }, "a0-key");
  await assert.rejects(() => pay([{ purchaseId: "p", amount: "10" }]), (error) => error.getStatus?.() === 400 && /exactly equal/.test(error.message));
  await assert.rejects(() => pay([{ purchaseId: "p", amount: "5" }, { purchaseId: "p", amount: "5.1" }]), (error) => error.getStatus?.() === 400 && /Duplicate/.test(error.message));
});

test("FIN-03 CURRENT supplier debt subtracts allocations, not unallocated payment totals", async () => {
  let args;
  const supplier = { id: "supplier", name: "Supplier", status: "ACTIVE", purchases: [
    { totalAmount: D("100.03"), allocations: [{ amount: D("20.01") }, { amount: D("10.02") }] },
    { totalAmount: D("50"), allocations: [] },
  ], unallocatedPayments: [{ amount: D("999") }] };
  const service = new SupplierService(strictDb({ supplier: strictDb({ findMany: async (query) => { args = query; return [supplier]; } }) }), {});
  const result = await service.getDebts(context());
  assert.equal(result.data[0].totalPurchases, "150.03"); assert.equal(result.data[0].totalPaid, "30.03"); assert.equal(result.data[0].debt, "120");
  assert.deepEqual(plain(args.select.purchases.where), { tenantId: "tenant-a", factoryId: "factory-a", cancelledAt: null });
});

test("FIN-03 CURRENT client debt excludes reversed allocations and draft/cancelled order query", async () => {
  let query;
  const client = { id: "client", name: "Client", orders: [{ totalAmount: D("50.1"), allocations: [{ amount: D("20.1") }] }] };
  const service = new SalesService(strictDb({ client: strictDb({ findMany: async (args) => { query = args; return [client]; } }) }), {});
  const result = await service.getDebts(context());
  assert.equal(result.data[0].debt, "30");
  assert.deepEqual(plain(query.select.orders.select.allocations.where), { payment: { reversedAt: null } });
  assert.ok(!query.select.orders.where.status.in.includes("DRAFT"));
  assert.ok(!query.select.orders.where.status.in.includes("CANCELLED"));
  assert.equal(query.select.orders.where.factoryId, "factory-a");
});

test("FIN-03 CURRENT order items snapshot active/explicit Decimal price; later catalogue changes do not rewrite it", async () => {
  const service = new SalesService({}, {}); let catalogue = D("12.35");
  const tx = strictDb({
    productVariant: strictDb({ findMany: async ({ where }) => { assert.equal(where.tenantId, "tenant-a"); return [{ id: "v", productId: "p" }]; } }),
    productPrice: strictDb({ findFirst: async ({ where }) => { assert.equal(where.tenantId, "tenant-a"); assert.equal(where.productVariantId, "v"); return { amount: catalogue }; } }),
  });
  const first = await service.buildOrderItems(tx, "tenant-a", [{ productVariantId: "v", quantity: 3 }], new Date("2026-10-01T00:00:00Z"));
  assert.equal(first.totalAmount.toString(), "37.05");
  catalogue = D("99");
  const historical = service.mapSalesOrder({ id: "order", totalAmount: first.totalAmount, items: first.orderItems });
  assert.equal(historical.items[0].unitPrice, "12.35"); assert.equal(historical.items[0].totalPrice, "37.05");
  const explicit = await service.buildOrderItems(tx, "tenant-a", [{ productVariantId: "v", quantity: 2, unitPrice: "0.03" }], new Date("2026-10-01T00:00:00Z"));
  assert.equal(explicit.totalAmount.toString(), "0.06");
});

test("CURRENT public order creation persists the calculated price and returns it after catalogue changes", async () => {
  let price = D("5.05"), saved; const audits = [];
  const tx = strictDb({
    client: strictDb({ findFirst: async () => ({ id: "client" }) }),
    productVariant: strictDb({ findMany: async () => [{ id: "v", productId: "p" }] }),
    productPrice: strictDb({ findFirst: async () => ({ amount: price }) }),
    salesOrder: strictDb({ create: async ({ data }) => { saved = { ...data, id: "order", items: data.items.create }; return saved; } }),
  });
  const service = new SalesService(strictDb({ $transaction: async (fn) => fn(tx), salesOrder: strictDb({ findMany: async () => [saved] }) }), {
    createWithTransaction: async (actual, event) => { assert.equal(actual, tx); audits.push(event); },
  });
  const created = await service.createOrder(context(["Seller"]), { clientId: "client", items: [{ productVariantId: "v", quantity: 2 }] });
  assert.equal(created.data.items[0].unitPrice, "5.05"); assert.equal(saved.totalAmount.toString(), "10.1");
  price = D("50");
  const listed = await service.getOrders(context(["Seller"]));
  assert.equal(listed.data[0].items[0].unitPrice, "5.05"); assert.equal(listed.data[0].totalAmount, "10.1");
  assert.equal(audits[0].action, "SALES_ORDER_CREATED");
});

test("CURRENT manual worker activity snapshots stage base + NIGHT premium without changing inventory", async () => {
  const { ProductionService } = loadService("apps/api/src/modules/production/production.service.ts");
  let saved, rate = D("2.25"); const audits = [];
  const variant = { id: "v", product: { id: "p", name: "Sock", code: null }, color: { id: "c", name: "Black", code: null }, material: { id: "m", name: "Cotton", code: null }, season: { id: "winter", name: "Winter", code: null } };
  const stage = { id: "s", name: "Sifat", sortOrder: 1 };
  const employee = { id: "e", name: "Worker", status: "ACTIVE", workShift: { id: "night", code: "NIGHT", name: "Night", premiumPerPiece: D("0.1") } };
  const tx = strictDb({
    employee: strictDb({ findFirst: async () => employee }), productionStage: strictDb({ findFirst: async () => stage }), productVariant: strictDb({ findFirst: async () => variant }),
    employeeStageAssignment: strictDb({ findMany: async ({ where }) => { assert.equal(where.productionStageId, "s"); return [{ employeeId: "e" }]; } }),
    salaryRate: strictDb({ findFirst: async () => ({ id: "rate", amount: rate }) }),
    workerActivity: strictDb({ create: async ({ data }) => { saved = data; return { ...data, id: "activity", employee, productionStage: stage, productVariant: variant, enteredBy: { id: "actor", name: "Actor" } }; } }),
  });
  const service = new ProductionService(strictDb({ $transaction: async (fn) => fn(tx) }), { createWithTransaction: async (_tx, event) => audits.push(event) });
  const result = await service.createWorkerActivity(context(["Shift Receiver"]), { employeeId: "e", stageId: "s", productVariantId: "v", quantity: 10 });
  assert.equal(saved.baseSalaryRateAmount.toString(), "2.25"); assert.equal(saved.shiftPremiumAmount.toString(), "0.1");
  assert.equal(result.data.salaryRateAmount, "2.35"); assert.equal(saved.productionStageId, "s");
  rate = D("99"); assert.equal(saved.salaryRateAmount.toString(), "2.35");
  assert.equal(audits[0].metadata.salaryRateId, "rate");
  // A new StageInventory access would fail strictDb: manual activity is not a stock movement.
});
