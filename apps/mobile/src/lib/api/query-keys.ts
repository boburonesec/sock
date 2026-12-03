import type { ContextScope, RequestContextSnapshot } from "@/lib/auth/request-context";

/**
 * Central query keys. Every key starts with its domain so a mutation can
 * invalidate the whole domain (`queryKeys.production.all`) and every dependent
 * screen refetches, instead of each screen tracking its own keys.
 */
export const queryKeys = {
  employee: {
    all: ["mobile-employee"] as const,
    me: () => ["mobile-employee", "me"] as const,
    activities: () => ["mobile-employee", "activities"] as const,
    payroll: () => ["mobile-employee", "payroll"] as const,
    advances: () => ["mobile-employee", "advances"] as const,
  },
  dashboard: {
    all: ["dashboard"] as const,
    executiveSummary: () => ["dashboard", "executive-summary"] as const,
  },
  production: {
    all: ["production"] as const,
    operationsSummary: () => ["production", "operations-summary"] as const,
    stageInventory: () => ["production", "stage-inventory"] as const,
    recentMovements: () => ["production", "recent-movements"] as const,
    workerActivities: () => ["production", "worker-activities"] as const,
    runs: () => ["production", "runs"] as const,
    lookupEmployees: () => ["production", "lookups", "employees"] as const,
    lookupVariants: () => ["production", "lookups", "product-variants"] as const,
    lookupWorkShifts: () => ["production", "lookups", "work-shifts"] as const,
    shiftReconciliations: () => ["production", "shift-reconciliations"] as const,
    shiftReadiness: (workShiftId: string, workDate: string) =>
      ["production", "shift-readiness", workShiftId, workDate] as const,
    shiftContext: () => ["production", "shift-context"] as const,
    warehouseHandoffStage: () => ["production", "warehouse-handoff-stage"] as const,
  },
  recovery: {
    all: ["recovery"] as const,
    correctionRequests: () => ["recovery", "correction-requests"] as const,
  },
  warehouse: {
    all: ["warehouse"] as const,
    stockSummary: () => ["warehouse", "stock-summary"] as const,
    stock: () => ["warehouse", "stock"] as const,
    materialStock: () => ["warehouse", "material-stock"] as const,
    movements: () => ["warehouse", "movements"] as const,
    zones: () => ["warehouse", "zones"] as const,
  },
  machines: {
    all: ["machines"] as const,
    list: () => ["machines", "list"] as const,
    lookups: () => ["machines", "lookups"] as const,
    tasks: () => ["machines", "tasks"] as const,
    inspectionRounds: () => ["machines", "inspection-rounds"] as const,
    qualityIssues: () => ["machines", "quality-issues"] as const,
  },
  catalog: {
    all: ["catalog"] as const,
    materials: () => ["catalog", "materials"] as const,
    products: () => ["catalog", "products"] as const,
  },
  sales: {
    all: ["sales"] as const,
    summary: () => ["sales", "summary"] as const,
    clients: () => ["sales", "clients"] as const,
    orders: () => ["sales", "orders"] as const,
    payments: () => ["sales", "payments"] as const,
    debts: () => ["sales", "debts"] as const,
    activePrice: (variantId: string) => ["sales", "active-price", variantId] as const,
  },
  finance: {
    all: ["finance"] as const,
    summary: () => ["finance", "summary"] as const,
    expenses: () => ["finance", "expenses"] as const,
    expenseCategories: () => ["finance", "expense-categories"] as const,
    advances: () => ["finance", "advances"] as const,
    bonuses: () => ["finance", "bonuses"] as const,
    penalties: () => ["finance", "penalties"] as const,
    payrollPeriods: () => ["finance", "payroll-periods"] as const,
    payrollEmployees: () => ["finance", "payroll-employees"] as const,
    payrollItems: (periodId: string) => ["finance", "payroll-items", periodId] as const,
    payrollReadiness: (periodId: string) => ["finance", "payroll-readiness", periodId] as const,
  },
  supplier: {
    all: ["supplier"] as const,
    suppliers: () => ["supplier", "suppliers"] as const,
    purchases: () => ["supplier", "purchases"] as const,
    payments: () => ["supplier", "payments"] as const,
    debts: () => ["supplier", "debts"] as const,
  },
  employees: {
    all: ["employees"] as const,
    list: () => ["employees", "list"] as const,
    stages: () => ["employees", "stages"] as const,
    workShifts: () => ["employees", "work-shifts"] as const,
  },
  attendance: {
    all: ["attendance"] as const,
    overview: (month: string) => ["attendance", "overview", month] as const,
  },
  reports: {
    all: ["reports"] as const,
    overview: () => ["reports", "overview"] as const,
  },
  audit: {
    all: ["audit"] as const,
    logs: () => ["audit", "logs"] as const,
  },
  notifications: {
    all: ["notifications"] as const,
    list: () => ["notifications", "list"] as const,
  },
} as const;

type DomainKey = readonly [string, ...unknown[]];

/**
 * Which domains a write touches. A finished-product receipt, for example,
 * empties a production stage and fills warehouse stock, so both refetch.
 */
export const invalidationGroups = {
  production: [queryKeys.production.all, queryKeys.dashboard.all],
  productionAndMachines: [queryKeys.production.all, queryKeys.machines.all, queryKeys.dashboard.all],
  productionAndWarehouse: [queryKeys.production.all, queryKeys.warehouse.all, queryKeys.dashboard.all],
  productionAndRecovery: [queryKeys.production.all, queryKeys.recovery.all],
  warehouse: [queryKeys.warehouse.all, queryKeys.dashboard.all],
  machines: [queryKeys.machines.all],
  sales: [queryKeys.sales.all, queryKeys.dashboard.all],
  /** Delivery moves finished stock out and may record a logistics expense. */
  salesDelivery: [queryKeys.sales.all, queryKeys.warehouse.all, queryKeys.finance.all, queryKeys.dashboard.all],
  finance: [queryKeys.finance.all, queryKeys.dashboard.all],
  /** Payroll and adjustments also change an employee's own payroll view. */
  payroll: [queryKeys.finance.all, queryKeys.employee.all, queryKeys.dashboard.all],
  supplier: [queryKeys.supplier.all, queryKeys.finance.all, queryKeys.warehouse.all, queryKeys.dashboard.all],
  employees: [queryKeys.employees.all, queryKeys.production.all, queryKeys.finance.all, queryKeys.dashboard.all],
  notifications: [queryKeys.notifications.all],
} as const satisfies Record<string, readonly DomainKey[]>;

/** No credentials in query identity; keep the domain prefix for invalidation. */
export function scopedQueryKey(
  base: readonly unknown[],
  origin: RequestContextSnapshot,
  scope: ContextScope,
) {
  return [...base, {
    scope, tenantId: origin.tenantId, userId: origin.userId,
    sessionGeneration: origin.sessionGeneration, authorizationVersion: origin.authorizationVersion,
    ...(scope === "factory" ? { factoryId: origin.factoryId } : {}),
  }] as const;
}

export interface ScopedQueryIdentity {
  scope: ContextScope;
  tenantId: string | null;
  userId: string | null;
  sessionGeneration: number;
  authorizationVersion: number;
  factoryId?: string | null;
}

export function queryIdentity(key: readonly unknown[]): ScopedQueryIdentity | null {
  const value = key[key.length - 1];
  if (typeof value !== "object" || value === null || !("scope" in value)) return null;
  return value as ScopedQueryIdentity;
}
