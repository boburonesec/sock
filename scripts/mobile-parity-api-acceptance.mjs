/**
 * Native Mobile — Wave 2–4 runtime acceptance against a real API.
 *
 * Exercises every endpoint the Mobile Sales, Finance, Suppliers, Employees,
 * Attendance, Reports, Audit, Notifications and Profile screens call, with the
 * same payloads and headers, as each tenant role:
 *
 *   - permission matrix: every role × every parity read is 2xx or 403 exactly
 *     as `@paypoq/shared` (and therefore the Mobile UI) predicts, and every
 *     guard-enforced write is 403 for roles without the permission;
 *   - write workflows end to end: client → order (API-applied active price) →
 *     payment with allocations → reversal → delivery → return; expense and
 *     advance approval/payment with separation of duties; bonus/penalty;
 *     payroll create → calculate → approve → pay → close; supplier → purchase
 *     → idempotent payment → correction request; employee create/edit/inactivate;
 *   - the shared UI rules (`getVisibleExpenseActions`, `getPayrollPeriodActions`,
 *     `isOrder*`) agree with what the API accepts;
 *   - error bodies carry an operator message Mobile can show.
 *
 * This is an API-level check. It does not prove rendering on a simulator,
 * emulator or physical device.
 *
 * Fixtures: one disposable tenant created through the Platform Admin API and
 * suspended at the end. The shared demo tenant is never touched; the
 * maintenance task created for the notification check is completed.
 *
 * Usage (API running, development platform admin seed present):
 *   API_BASE_URL=http://localhost:3001 node --no-warnings --experimental-strip-types scripts/mobile-parity-api-acceptance.mjs
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  PARITY_ENDPOINTS,
  TENANT_ENDPOINTS,
  canUseEndpoint,
  compareDecimalStrings,
  getPayrollPeriodActions,
  getVisibleAdvanceActions,
  getVisibleExpenseActions,
  isOrderDeliverable,
  isOrderEditable,
  isOrderPayable,
  isOrderReturnable,
  readApiErrorMessage,
  resolveAreaAccess,
  toMonthKey,
} from "../packages/shared/src/index.ts";

const API = process.env.API_BASE_URL || "http://localhost:3001";
const PASSWORD = "ChangeMe123!";
const TAG = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const results = [];
const exercised = new Set();

function record(name, passed, detail = "") {
  results.push({ name, passed, detail });
  console.log(`[${passed ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
}

async function step(name, fn) {
  try {
    const detail = await fn();
    record(name, true, typeof detail === "string" ? detail : "");
  } catch (error) {
    record(name, false, error instanceof Error ? error.message.split("\n").filter(Boolean).slice(0, 3).join(" | ") : String(error));
  }
}

async function raw(path, { method = "GET", session, body, headers: extra = {} } = {}) {
  const headers = { Accept: "application/json", ...extra };
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  if (session?.factoryId) headers["X-Factory-Id"] = session.factoryId;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, ok: response.ok, data };
}

/** Calls an endpoint by its shared-contract key (the same map Mobile uses). */
async function call(key, session, { params = {}, query = "", body, headers } = {}) {
  const contract = TENANT_ENDPOINTS[key];
  assert.ok(contract, `unknown endpoint key ${key}`);
  const path = contract.path.replace(/:(\w+)/g, (_, name) => {
    assert.ok(params[name], `${key}: missing path param ${name}`);
    return encodeURIComponent(params[name]);
  });
  const response = await raw(`${path}${query}`, { method: contract.method, session, body, headers });
  if (response.ok && key in PARITY_ENDPOINTS) exercised.add(key);
  return response;
}

async function ok(key, session, options) {
  const response = await call(key, session, options);
  assert.ok(response.ok, `${key} as ${session.role} → ${response.status} ${JSON.stringify(response.data).slice(0, 220)}`);
  return response.data.data;
}

/** A refused request must carry the operator message Mobile shows. */
async function refused(key, session, expected, options) {
  const statuses = Array.isArray(expected) ? expected : [expected];
  const response = await call(key, session, options);
  assert.ok(
    statuses.includes(response.status),
    `${key} as ${session.role}: expected ${statuses.join("/")}, got ${response.status} ${JSON.stringify(response.data).slice(0, 180)}`,
  );
  const message = readApiErrorMessage(response.data);
  assert.ok(message, `${key}: ${response.status} body has no operator message`);
  return message;
}

async function login(email, role) {
  const response = await raw("/auth/login", { method: "POST", body: { email, password: PASSWORD } });
  assert.ok(response.ok, `login ${email}: ${JSON.stringify(response.data)}`);
  const data = response.data.data;
  return { role, email, token: data.accessToken, factoryId: data.activeFactoryId, permissions: data.permissions, roles: data.roles, userId: data.user?.id };
}

async function platformLogin() {
  const response = await raw("/platform-auth/login", { method: "POST", body: { email: "platform@paypoq.local", password: PASSWORD } });
  assert.ok(response.ok, `platform login: ${JSON.stringify(response.data)}`);
  return { token: response.data.data.accessToken };
}

async function post(path, session, body) {
  const response = await raw(path, { method: "POST", session, body });
  assert.ok(response.ok, `POST ${path}: ${response.status} ${JSON.stringify(response.data).slice(0, 240)}`);
  return response.data.data;
}

async function get(path, session) {
  const response = await raw(path, { session });
  assert.ok(response.ok, `GET ${path}: ${response.status} ${JSON.stringify(response.data).slice(0, 240)}`);
  return response.data.data;
}

const same = (a, b) => compareDecimalStrings(String(a), String(b)) === 0;

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------
async function createFixture() {
  const platform = await platformLogin();
  const tenant = await post("/platform-admin/tenants", platform, { name: `MOBILE-PARITY-${TAG}`, contactName: "Mobile parity API acceptance" });
  const email = (name) => `mpa-${name}-${TAG}@paypoq.local`;
  await post(`/platform-admin/tenants/${tenant.id}/owner-users`, platform, { name: "MPA Owner", email: email("owner"), password: PASSWORD });
  const owner = await login(email("owner"), "Owner");

  for (const [key, roleName] of [
    ["manager", "Manager"],
    ["shift", "Shift Receiver"],
    ["warehouse", "Warehouse Operator"],
    ["seller", "Seller"],
    ["accountant", "Accountant"],
  ]) {
    await post("/organization/users", owner, { name: `MPA ${roleName}`, email: email(key), password: PASSWORD, roleName });
  }

  for (const [code, name] of [["DAY", "Kunduzgi"], ["NIGHT", "Tungi"]]) {
    const response = await raw(`/settings/work-shifts/${code}`, {
      method: "PUT",
      session: owner,
      body: { code, name, startTime: code === "DAY" ? "08:00" : "20:00", endTime: code === "DAY" ? "20:00" : "08:00", premiumPerPiece: "0" },
    });
    assert.ok(response.ok, `save ${code} shift: ${JSON.stringify(response.data)}`);
  }

  const color = await post("/product/colors", owner, { name: `Oq ${TAG}` });
  const material = await post("/product/materials", owner, { name: `Ip ${TAG}` });
  const season = await post("/product/seasons", owner, { name: `Yoz ${TAG}` });
  const product = await post("/product/products", owner, { name: `Sport ${TAG}` });
  const variant = await post(`/product/products/${product.id}/variants`, owner, { colorId: color.id, materialId: material.id, seasonId: season.id });
  const effectiveFrom = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  await post(`/product/variants/${variant.id}/prices`, owner, { amount: "12500", effectiveFrom });

  const shifts = await get("/production/lookups/work-shifts", owner);
  const dayShift = shifts.find((shift) => shift.code === "DAY");
  assert.ok(dayShift, "DAY shift must exist after saving");

  const mechanicEmployee = await post("/employees", owner, {
    name: `MPA Mexanik ${TAG}`,
    workProfile: "MECHANIC",
    compensationType: "PIECE_RATE",
    workShiftId: dayShift.id,
    account: { email: email("mechanic"), password: PASSWORD, roleName: "Mechanic" },
  });

  const sessions = {
    owner,
    manager: await login(email("manager"), "Manager"),
    shift: await login(email("shift"), "Shift Receiver"),
    warehouse: await login(email("warehouse"), "Warehouse Operator"),
    mechanic: await login(email("mechanic"), "Mechanic"),
    seller: await login(email("seller"), "Seller"),
    accountant: await login(email("accountant"), "Accountant"),
  };

  return { tenantId: tenant.id, sessions, variant, product, material, dayShift, mechanicEmployee, state: {} };
}

async function suspendTenant(tenantId) {
  const platform = await platformLogin();
  const response = await raw(`/platform-admin/tenants/${tenantId}/suspend`, { method: "POST", session: platform });
  console.log(`cleanup: tenant ${tenantId} suspend → ${response.status}`);
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------
const PARITY_AREAS = ["sales", "finance", "employees", "attendance", "reports", "audit"];

async function areaScenario(fx) {
  await step("Areas: every role sees exactly the Wave 2–4 areas the shared pilot scope grants", async () => {
    const visible = {};
    for (const session of Object.values(fx.sessions)) {
      visible[session.role] = PARITY_AREAS.filter((area) => resolveAreaAccess(area, session.permissions, session.roles).allowed);
    }
    assert.deepEqual(visible.Seller, ["sales"]);
    assert.deepEqual(visible.Accountant, ["finance"]);
    assert.deepEqual(visible["Warehouse Operator"], []);
    assert.deepEqual(visible.Mechanic, []);
    assert.ok(visible.Owner.includes("audit") && visible.Manager.includes("employees"));
    return Object.entries(visible).map(([role, areas]) => `${role}: ${areas.join("/") || "—"}`).join("; ");
  });
}

/** Path params for parity reads that need them (filled once records exist). */
function readParams(fx) {
  return {
    productVariantActivePrice: { variantId: fx.variant.id },
    financePayrollItems: { id: fx.state.payrollPeriod?.id },
    financePayrollReadiness: { id: fx.state.payrollPeriod?.id },
  };
}

async function permissionMatrixScenario(fx) {
  const readKeys = Object.entries(PARITY_ENDPOINTS)
    .filter(([, contract]) => contract.method === "GET")
    .map(([key]) => key);

  await step("Permission matrix: every parity read × every role matches the shared contract", async () => {
    let checks = 0;
    const params = readParams(fx);
    for (const session of Object.values(fx.sessions)) {
      for (const key of readKeys) {
        if (params[key] && Object.values(params[key]).some((value) => !value)) continue;
        const query = key === "attendanceOverview" ? `?month=${toMonthKey(new Date())}` : key === "auditLogs" ? "?limit=100" : "";
        const response = await call(key, session, { params: params[key], query });
        const allowed = canUseEndpoint(key, session.permissions, []);
        assert.equal(response.status, allowed ? 200 : 403, `${key} as ${session.role}: contract says ${allowed ? "allowed" : "denied"}, API answered ${response.status}`);
        if (!allowed) assert.ok(readApiErrorMessage(response.data), `${key}: 403 without message`);
        checks += 1;
      }
    }
    return `${checks} role × endpoint checks`;
  });

  const guardWrites = Object.entries(PARITY_ENDPOINTS).filter(
    ([, contract]) => contract.method !== "GET" && contract.enforcedBy !== "service",
  );

  await step("Permission matrix: parity writes are refused (403) for every role without the permission", async () => {
    let checks = 0;
    for (const session of Object.values(fx.sessions)) {
      for (const [key, contract] of guardWrites) {
        if (canUseEndpoint(key, session.permissions, [])) continue;
        const params = Object.fromEntries([...contract.path.matchAll(/:(\w+)/g)].map((match) => [match[1], "does-not-exist"]));
        const response = await call(key, session, { params, body: {} });
        assert.equal(response.status, 403, `${key} as ${session.role}: expected 403, got ${response.status}`);
        assert.ok(readApiErrorMessage(response.data), `${key}: 403 without message`);
        checks += 1;
      }
    }
    return `${checks} denied writes`;
  });
}

async function salesScenario(fx) {
  const { seller, warehouse, manager, accountant } = fx.sessions;
  const s = fx.state;

  await step("Sales: Seller creates, edits and lists a client; validation carries a message", async () => {
    await refused("salesCreateClient", seller, 400, { body: { name: "" } });
    s.client = await ok("salesCreateClient", seller, { body: { name: `Mijoz ${TAG}`, phone: "+998901234567", address: null, notes: null } });
    const updated = await ok("salesUpdateClient", seller, { params: { id: s.client.id }, body: { name: `Mijoz ${TAG}`, phone: "+998907654321", address: "Toshkent", notes: null } });
    assert.equal(updated.phone, "+998907654321");
    const clients = await ok("salesClients", seller);
    assert.ok(clients.some((client) => client.id === s.client.id));
    await refused("salesCreateClient", accountant, 403, { body: { name: "x" } });
    return `client ${s.client.id.slice(0, 8)}; Accountant → 403`;
  });

  await step("Sales: active price is read-only on Mobile and applied by the API", async () => {
    const price = await ok("productVariantActivePrice", seller, { params: { variantId: fx.variant.id } });
    assert.ok(price && same(price.amount, "12500"), `active price ${JSON.stringify(price)}`);
    s.order = await ok("salesCreateOrder", seller, {
      body: { clientId: s.client.id, deadline: null, note: null, items: [{ productVariantId: fx.variant.id, quantity: 4, unitPrice: null }] },
    });
    assert.ok(same(s.order.items[0].unitPrice, "12500"), `unit price ${s.order.items[0].unitPrice}`);
    assert.ok(same(s.order.totalAmount, "50000"), `total ${s.order.totalAmount}`);
    assert.ok(isOrderEditable(s.order.status) && isOrderPayable(s.order.status) && isOrderDeliverable(s.order.status));
    await refused("salesCreateOrder", seller, 400, { body: { clientId: s.client.id, items: [{ productVariantId: fx.variant.id, quantity: 0 }] } });
    const edited = await ok("salesUpdateOrder", seller, {
      params: { id: s.order.id },
      body: { clientId: s.client.id, deadline: null, note: `Izoh ${TAG}`, items: [{ productVariantId: fx.variant.id, quantity: 5, unitPrice: null }] },
    });
    assert.ok(same(edited.totalAmount, "62500"), `edited total ${edited.totalAmount}`);
    s.order = edited;
    return `${s.order.orderNumber}: 5 × 12 500 = 62 500 (price from API)`;
  });

  await step("Sales: payment allocations must match exactly; payment and reversal update debt", async () => {
    const mismatch = await refused("salesCreatePayment", seller, 400, {
      body: { clientId: s.client.id, amount: "30000", method: "CASH", allocations: [{ orderId: s.order.id, amount: "20000" }] },
    });
    const over = await refused("salesCreatePayment", seller, [400, 409], {
      body: { clientId: s.client.id, amount: "99999", method: "CASH", allocations: [{ orderId: s.order.id, amount: "99999" }] },
    });
    s.payment = await ok("salesCreatePayment", seller, {
      body: { clientId: s.client.id, amount: "20000.50", method: "TRANSFER", note: null, allocations: [{ orderId: s.order.id, amount: "20000.50" }] },
    });
    let debts = await ok("salesDebts", seller);
    let debt = debts.find((row) => row.client.id === s.client.id);
    assert.ok(debt && same(debt.debt, "42499.5"), `debt after payment ${debt?.debt}`);
    const payments = await ok("salesPayments", seller);
    assert.ok(payments.some((payment) => payment.id === s.payment.id && !payment.reversedAt));
    await refused("salesReversePayment", seller, 400, { params: { id: s.payment.id }, body: { reason: "" } });
    const reversed = await ok("salesReversePayment", seller, { params: { id: s.payment.id }, body: { reason: `Xato summa ${TAG}` } });
    assert.ok(reversed.reversedAt);
    await refused("salesReversePayment", seller, 409, { params: { id: s.payment.id }, body: { reason: "yana" } });
    debts = await ok("salesDebts", seller);
    debt = debts.find((row) => row.client.id === s.client.id);
    assert.ok(same(debt.debt, "62500"), `debt after reversal ${debt.debt}`);
    return `mismatch "${mismatch.slice(0, 30)}…", over-allocation "${over.slice(0, 30)}…"; 62 500 → 42 499.5 → 62 500`;
  });

  await step("Sales: delivery needs finished stock, then return-delivery restores it", async () => {
    const zones = await get("/warehouse/zones", warehouse);
    const finished = zones.find((zone) => ["Finished Products", "Tayyor mahsulot"].includes(zone.name));
    assert.ok(finished, `finished products zone in ${zones.map((zone) => zone.name).join(", ")}`);
    const short = await refused("salesDeliverOrder", seller, [400, 409], { params: { id: s.order.id }, body: {} });
    await post("/warehouse/stock-corrections", warehouse, {
      itemType: "PRODUCT",
      productVariantId: fx.variant.id,
      materialId: null,
      warehouseZoneId: finished.id,
      newQuantity: "8",
      reason: `Sales acceptance ${TAG}`,
    });
    const delivered = await ok("salesDeliverOrder", seller, { params: { id: s.order.id }, body: { deliveryCost: null, deliveryCostNote: null } });
    assert.ok(isOrderReturnable(delivered.status), `delivered status ${delivered.status}`);
    assert.equal(isOrderEditable(delivered.status), false);
    await refused("salesUpdateOrder", seller, 409, {
      params: { id: s.order.id },
      body: { clientId: s.client.id, items: [{ productVariantId: fx.variant.id, quantity: 1 }] },
    });
    await refused("salesCancelOrder", seller, 409, { params: { id: s.order.id } });
    const returned = await ok("salesReturnDelivery", seller, { params: { id: s.order.id } });
    assert.equal(isOrderReturnable(returned.status), false, `returned status ${returned.status}`);
    const orders = await ok("salesOrders", seller);
    assert.ok(orders.some((order) => order.id === s.order.id && order.status === returned.status));
    const stock = await get("/warehouse/stock", warehouse);
    const row = stock.find((item) => item.productVariant?.id === fx.variant.id && item.zone?.id === finished.id);
    assert.ok(row && same(row.quantity, "8"), `stock after return ${row?.quantity}`);
    return `no stock → "${short.slice(0, 30)}…"; 8 → 3 → 8; status ${returned.status}`;
  });

  await step("Sales: cancel and archive; Telegram client link code", async () => {
    const extra = await ok("salesCreateOrder", manager, {
      body: { clientId: s.client.id, items: [{ productVariantId: fx.variant.id, quantity: 1, unitPrice: "13000" }] },
    });
    assert.ok(same(extra.items[0].unitPrice, "13000"), "explicit unit price is kept");
    const cancelled = await ok("salesCancelOrder", seller, { params: { id: extra.id } });
    assert.equal(cancelled.status, "CANCELLED");
    assert.equal(isOrderDeliverable(cancelled.status), false);
    const token = await ok("telegramClientLinkToken", seller, { params: { clientId: s.client.id } });
    assert.ok(token.code && token.expiresAt, "link token has code + expiry");
    const archiveClient = await ok("salesCreateClient", seller, { body: { name: `Arxiv ${TAG}` } });
    const archived = await ok("salesArchiveClient", seller, { params: { id: archiveClient.id } });
    assert.equal(archived.status, "INACTIVE", "archive makes the client inactive");
    await refused("salesCreateOrder", seller, [404, 409], { body: { clientId: archiveClient.id, items: [{ productVariantId: fx.variant.id, quantity: 1 }] } });
    return "explicit price kept; cancel → CANCELLED; archived client cannot order";
  });
}

async function financeScenario(fx) {
  const { owner, manager, accountant, seller } = fx.sessions;
  const s = fx.state;

  await step("Expenses: requester cannot approve own; approver ≠ payer; UI actions match", async () => {
    const categories = await ok("financeExpenseCategories", accountant);
    assert.ok(categories.length > 0, "tenant provisioning creates expense categories");
    s.category = categories[0];
    await refused("financeCreateExpense", accountant, 400, { body: { categoryId: s.category.id, amount: "100", reason: "x" } });
    const mine = await ok("financeCreateExpense", manager, { body: { categoryId: s.category.id, amount: "150000", reason: `Manager so'rovi ${TAG}` } });
    // Shared UI rule hides approve for the requester; API refuses too.
    assert.equal(getVisibleExpenseActions(mine.status, { canApprove: true, canPay: false, isRequester: true }).approve, false);
    await refused("financeApproveExpense", manager, 403, { params: { id: mine.id } });
    const cancelled = await ok("financeCancelExpense", manager, { params: { id: mine.id } });
    assert.equal(cancelled.status, "CANCELLED");

    const expense = await ok("financeCreateExpense", accountant, { body: { categoryId: s.category.id, amount: "250000.75", reason: `Elektr ${TAG}` } });
    assert.equal(getVisibleExpenseActions(expense.status, { canApprove: true, canPay: false, isRequester: false }).approve, true);
    await refused("financePayExpense", accountant, 409, { params: { id: expense.id } });
    const approved = await ok("financeApproveExpense", manager, { params: { id: expense.id } });
    const actions = getVisibleExpenseActions(approved.status, { canApprove: false, canPay: true, isRequester: true });
    assert.equal(actions.pay, false, "requester may not pay own expense");
    await refused("financePayExpense", accountant, 403, { params: { id: expense.id } });
    const paid = await ok("financePayExpense", owner, { params: { id: expense.id } });
    assert.equal(paid.status, "PAID");
    await refused("financeCancelExpense", accountant, 409, { params: { id: expense.id } });

    const rejectable = await ok("financeCreateExpense", accountant, { body: { categoryId: s.category.id, amount: "500", reason: `Rad etiladi ${TAG}` } });
    const rejected = await ok("financeRejectExpense", manager, { params: { id: rejectable.id } });
    assert.equal(rejected.status, "REJECTED");
    const list = await ok("financeExpenses", accountant);
    assert.ok([expense.id, rejectable.id, mine.id].every((id) => list.some((item) => item.id === id)));
    return "Manager self-approve → 403; Accountant pays own → 403; Owner pays; reject; cancel";
  });

  await step("Advances, bonuses, penalties: create, approve, reject, pay with separation of duties", async () => {
    s.salaried = await ok("employeesCreate", manager, {
      // API rule: only Staff / Mechanic Master are salaried, and Staff needs an account.
      body: {
        name: `Oylikchi ${TAG}`,
        workProfile: "STAFF",
        compensationType: "SALARIED",
        workShiftId: fx.dayShift.id,
        stageIds: [],
        account: { email: `mpa-salaried-${TAG}@paypoq.local`, password: PASSWORD, roleName: "Accountant" },
        monthlySalaryAmount: 3000000,
      },
    });
    await refused("financeCreateAdvance", accountant, 400, { body: { employeeId: s.salaried.id, amount: "-5", reason: "Avans so'rovi" } });
    const advance = await ok("financeCreateAdvance", accountant, { body: { employeeId: s.salaried.id, amount: "500000", reason: `Avans ${TAG}` } });
    assert.equal(getVisibleAdvanceActions(advance.status, { canApprove: true, canPay: false, isRequester: false }).approve, true);
    const approved = await ok("financeApproveAdvance", manager, { params: { id: advance.id } });
    await refused("financePayAdvance", accountant, 403, { params: { id: approved.id } });
    const paid = await ok("financePayAdvance", owner, { params: { id: approved.id } });
    assert.equal(paid.status, "PAID");
    const second = await ok("financeCreateAdvance", accountant, { body: { employeeId: s.salaried.id, amount: "100", reason: `Rad avans ${TAG}` } });
    const rejected = await ok("financeRejectAdvance", manager, { params: { id: second.id } });
    assert.equal(rejected.status, "REJECTED");
    const bonus = await ok("financeCreateBonus", accountant, { body: { employeeId: s.salaried.id, amount: "200000", reason: `Bonus ${TAG}` } });
    const penalty = await ok("financeCreatePenalty", manager, { body: { employeeId: s.salaried.id, amount: "50000", reason: `Jarima ${TAG}` } });
    const advances = await ok("financeAdvances", accountant);
    const bonuses = await ok("financeBonuses", accountant);
    const penalties = await ok("financePenalties", accountant);
    assert.ok(advances.some((item) => item.id === advance.id));
    assert.ok(bonuses.some((item) => item.id === bonus.id));
    assert.ok(penalties.some((item) => item.id === penalty.id));
    await refused("financeCreateBonus", seller, 403, { body: { employeeId: s.salaried.id, amount: "1", reason: "ruxsatsiz" } });
    return `advance PAID (Accountant requester → 403), bonus ${bonus.status}, penalty ${penalty.status}`;
  });

  await step("Payroll: create → calculate → approve → pay → close, actions from the shared rule", async () => {
    const month = toMonthKey(new Date());
    s.payrollPeriod = await ok("financeCreatePayrollPeriod", accountant, { body: { month } });
    await refused("financeCreatePayrollPeriod", accountant, 409, { body: { month } });
    const employees = await ok("financePayrollEmployees", accountant);
    assert.ok(employees.some((employee) => employee.id === s.salaried.id), "salaried employee is a payroll employee");
    let period = await ok("financeCalculatePayroll", accountant, { params: { id: s.payrollPeriod.id } });
    let items = await ok("financePayrollItems", accountant, { params: { id: period.id } });
    const item = items.find((row) => row.employee?.id === s.salaried.id);
    assert.ok(item, "payroll item for the salaried employee");
    const readiness = await ok("financePayrollReadiness", accountant, { params: { id: period.id } });
    assert.ok(readiness && typeof readiness === "object");
    let actions = getPayrollPeriodActions(period, items, { canApprovePayroll: false, canRecordPayment: true });
    assert.equal(actions.pay, false, "pay hidden before approval");
    await refused("financePayPayroll", accountant, 409, { params: { id: period.id }, body: { payrollItemId: item.id, amount: "1", method: "CASH" } });
    await refused("financeApprovePayroll", accountant, 403, { params: { id: period.id } });
    period = await ok("financeApprovePayroll", manager, { params: { id: period.id } });
    items = await ok("financePayrollItems", accountant, { params: { id: period.id } });
    actions = getPayrollPeriodActions(period, items, { canApprovePayroll: false, canRecordPayment: true });
    assert.equal(actions.pay, true, "pay offered after approval");
    const current = items.find((row) => row.id === item.id);
    const remaining = current.remainingAmount ?? current.finalAmount;
    assert.ok(compareDecimalStrings(remaining, "0") === 1, `remaining ${remaining}`);
    await refused("financeClosePayroll", accountant, 409, { params: { id: period.id }, body: { confirm: true } });
    await refused("financePayPayroll", accountant, 409, { params: { id: period.id }, body: { payrollItemId: item.id, amount: "999999999", method: "CASH" } });
    const payment = await ok("financePayPayroll", accountant, { params: { id: period.id }, body: { payrollItemId: item.id, amount: remaining, method: "TRANSFER" } });
    assert.ok(same(payment.amount, remaining));
    await refused("financeClosePayroll", accountant, 400, { params: { id: period.id }, body: { confirm: false } });
    const closed = await ok("financeClosePayroll", accountant, { params: { id: period.id }, body: { confirm: true } });
    assert.equal(closed.status, "CLOSED");
    const periods = await ok("financePayrollPeriods", accountant);
    assert.ok(periods.some((row) => row.id === period.id && row.status === "CLOSED"));
    return `${month}: final ${current.finalAmount}, paid ${remaining}, CLOSED`;
  });

  await step("Suppliers: purchase, idempotent payment, debt and correction request", async () => {
    await refused("supplierCreate", accountant, 400, { body: { name: "" } });
    const supplier = await ok("supplierCreate", accountant, { body: { name: `Ta'minotchi ${TAG}`, phone: null, notes: null } });
    const updated = await ok("supplierUpdate", accountant, { params: { id: supplier.id }, body: { name: `Ta'minotchi ${TAG}`, phone: "+998901112233", notes: null } });
    assert.equal(updated.phone, "+998901112233");
    const purchase = await ok("supplierCreatePurchase", accountant, {
      body: { supplierId: supplier.id, purchaseDate: null, note: null, items: [{ materialId: fx.material.id, quantity: "12.5", unit: "kg", unitPrice: "8000" }] },
    });
    assert.ok(same(purchase.totalAmount, "100000"), `purchase total ${purchase.totalAmount}`);
    const body = { supplierId: supplier.id, amount: "40000", method: "CASH", paymentDate: null, note: null, allocations: [{ purchaseId: purchase.id, amount: "40000" }] };
    await refused("supplierCreatePayment", accountant, 400, { body, headers: { "Idempotency-Key": "not-a-uuid" } });
    const key = randomUUID();
    const payment = await ok("supplierCreatePayment", accountant, { body, headers: { "Idempotency-Key": key } });
    const replay = await ok("supplierCreatePayment", accountant, { body, headers: { "Idempotency-Key": key } });
    assert.equal(replay.id, payment.id, "replay with the same key returns the same payment");
    await refused("supplierCreatePayment", accountant, 409, { body: { ...body, amount: "1", allocations: [{ purchaseId: purchase.id, amount: "1" }] }, headers: { "Idempotency-Key": key } });
    const payments = await ok("supplierPayments", accountant);
    assert.equal(payments.filter((row) => row.id === payment.id).length, 1);
    const debts = await ok("supplierDebts", accountant);
    const debt = debts.find((row) => row.supplier.id === supplier.id);
    assert.ok(debt && same(debt.debt, "60000"), `supplier debt ${debt?.debt}`);
    const purchases = await ok("supplierPurchases", accountant);
    assert.ok(purchases.some((row) => row.id === purchase.id));
    const correction = await ok("recoveryCreateSupplierCorrection", accountant, {
      body: { domain: "SUPPLIER_PAYMENT", sourceRecordId: payment.id, reason: `Summa noto'g'ri ${TAG}` },
    });
    assert.ok(correction.id);
    await refused("recoveryCreateSupplierCorrection", seller, 403, { body: { domain: "SUPPLIER_PAYMENT", sourceRecordId: payment.id, reason: "ruxsatsiz" } });
    const resolved = await ok("recoveryResolveSupplierCorrection", manager, { params: { id: correction.id }, body: { resolutionNote: `Tekshirildi ${TAG}` } });
    assert.ok(resolved.status && resolved.status !== "OPEN", `resolved ${resolved.status}`);
    const spare = await ok("supplierCreate", accountant, { body: { name: `Arxiv ta'minotchi ${TAG}` } });
    await ok("supplierArchive", accountant, { params: { id: spare.id } });
    return "100 000 purchase; 40 000 paid once (replay same id, different body → 409); debt 60 000; correction resolved";
  });
}

async function firstStageIds(session) {
  const stages = await ok("productStages", session);
  const stage = stages.find((item) => item.name !== "Ombor") ?? stages[0];
  assert.ok(stage, "tenant has production stages");
  return [stage.id];
}

async function peopleScenario(fx) {
  const { owner, manager, mechanic, seller } = fx.sessions;
  const s = fx.state;

  await step("Employees: create with account, edit, inactivate, Telegram code; Mechanic Master not needed", async () => {
    const shifts = await ok("settingsWorkShifts", manager);
    assert.ok(shifts.some((shift) => shift.code === "DAY"));
    await refused("employeesCreate", manager, 400, { body: { name: "", workProfile: "STAGE_WORKER", compensationType: "PIECE_RATE" } });
    // Compensation is fixed by the profile; Mobile derives it (no free choice).
    await refused("employeesCreate", manager, 400, {
      body: { name: `Noto'g'ri ${TAG}`, workProfile: "STAGE_WORKER", compensationType: "SALARIED", stageIds: await firstStageIds(manager), monthlySalaryAmount: 1 },
    });
    const staff = await ok("employeesCreate", manager, {
      body: {
        name: `Ofis ${TAG}`,
        workProfile: "STAFF",
        compensationType: "SALARIED",
        workShiftId: fx.dayShift.id,
        stageIds: [],
        account: { email: `mpa-staff-${TAG}@paypoq.local`, password: PASSWORD, roleName: "Seller" },
        monthlySalaryAmount: 0,
      },
    });
    assert.ok(staff.account, `STAFF employee gets an app account: ${JSON.stringify(staff).slice(0, 200)}`);
    const staffSession = await login(`mpa-staff-${TAG}@paypoq.local`, "Seller");
    assert.deepEqual(staffSession.roles, ["Seller"]);
    const edited = await ok("employeesUpdate", manager, {
      params: { id: staff.id },
      body: { name: `Ofis tahrir ${TAG}`, workProfile: "STAFF", compensationType: "SALARIED", workShiftId: fx.dayShift.id, stageIds: [] },
    });
    assert.equal(edited.name, `Ofis tahrir ${TAG}`);
    const token = await ok("telegramEmployeeLinkToken", manager, { params: { employeeId: staff.id } });
    assert.ok(token.code);
    const inactive = await ok("employeesInactivate", manager, { params: { id: staff.id } });
    assert.equal(inactive.status, "INACTIVE");
    const list = await ok("employeesList", owner);
    // The list is active-only (Web and Mobile show no inactive filter).
    assert.ok(list.every((employee) => employee.status === "ACTIVE"), "employee list is active-only");
    assert.ok(!list.some((employee) => employee.id === staff.id), "inactivated employee leaves the list");
    await refused("employeesCreate", seller, 403, { body: { name: "x", workProfile: "STAGE_WORKER", compensationType: "PIECE_RATE" } });
    return "STAFF + Seller account → login works; edit; Telegram code; INACTIVE";
  });

  await step("Attendance, reports and audit read models", async () => {
    const month = toMonthKey(new Date());
    const attendance = await ok("attendanceOverview", manager, { query: `?month=${month}` });
    assert.ok(attendance.totals && Array.isArray(attendance.employees) && Array.isArray(attendance.records) && attendance.integration);
    const reports = await ok("reportsOverview", owner);
    assert.ok(Array.isArray(reports.categoryCards) && Array.isArray(reports.recentReports));
    const audit = await ok("auditLogs", owner, { query: "?limit=100" });
    assert.ok(audit.length > 0 && audit.length <= 100);
    assert.ok(audit.some((log) => log.entityId === s.salaried?.id || log.entityType), "audit trail records the workflows");
    assert.ok(audit.every((log) => log.action && log.entityType && log.createdAt));
    return `attendance ${attendance.employees.length} employees; ${reports.categoryCards.length} report categories; ${audit.length} audit rows`;
  });

  await step("Notifications are personal: mechanic reads own; others cannot mark it", async () => {
    const machine = await post("/machines", owner, { code: `MP-${TAG}`, name: `Stanok ${TAG}` });
    const task = await post("/machines/tasks", owner, {
      machineId: machine.id,
      assigneeMechanicId: fx.mechanicEmployee.id,
      type: "REPAIR",
      priority: "LOW",
      description: `Bildirishnoma tekshiruvi ${TAG}`,
    });
    s.task = task;
    const list = await ok("notificationsList", mechanic);
    const notification = list.find((item) => item.sourceId === task.id || item.body?.includes(TAG));
    assert.ok(notification && !notification.readAt, "assigned mechanic gets an unread notification");
    const ownerList = await ok("notificationsList", owner);
    assert.ok(!ownerList.some((item) => item.id === notification.id), "owner does not see the mechanic's notification");
    await refused("notificationsMarkRead", owner, 404, { params: { id: notification.id } });
    const read = await ok("notificationsMarkRead", mechanic, { params: { id: notification.id } });
    assert.ok(read.readAt);
    const after = await ok("notificationsList", mechanic);
    assert.ok(after.find((item) => item.id === notification.id).readAt);
    const myToken = await ok("telegramMyLinkToken", mechanic);
    assert.ok(myToken.code && myToken.expiresAt);
    return "unread → read by recipient; owner → 404; personal Telegram code";
  });
}

async function completeTask(fx) {
  if (!fx.state.task) return;
  const mechanic = fx.sessions.mechanic;
  await raw(`/machines/tasks/${fx.state.task.id}`, { method: "PATCH", session: mechanic, body: { status: "IN_PROGRESS" } });
  const done = await raw(`/machines/tasks/${fx.state.task.id}`, { method: "PATCH", session: mechanic, body: { status: "COMPLETED", resolution: `Acceptance cleanup ${TAG}` } });
  console.log(`cleanup: maintenance task → ${done.status}`);
}

// ---------------------------------------------------------------------------
let fixture;
try {
  fixture = await createFixture();
  console.log(`fixture: tenant ${fixture.tenantId} (MOBILE-PARITY-${TAG})\n`);

  await areaScenario(fixture);
  await salesScenario(fixture);
  await financeScenario(fixture);
  await peopleScenario(fixture);
  // After the workflows so parametrised reads (payroll items/readiness) are included.
  await permissionMatrixScenario(fixture);

  await step("Coverage: every Wave 2–4 endpoint was exercised successfully at least once", async () => {
    const missing = Object.keys(PARITY_ENDPOINTS).filter((key) => !exercised.has(key));
    assert.deepEqual(missing, [], `not exercised: ${missing.join(", ")}`);
    return `${exercised.size} endpoints`;
  });
} catch (error) {
  record("Fixture / fatal", false, error instanceof Error ? error.message : String(error));
} finally {
  if (fixture) {
    await completeTask(fixture).catch((error) => console.error("task cleanup failed", error));
    await suspendTenant(fixture.tenantId).catch((error) => console.error("cleanup failed", error));
  }
}

const failed = results.filter((result) => !result.passed);
console.log(`\nMOBILE PARITY (WAVE 2–4) API ACCEPTANCE: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
