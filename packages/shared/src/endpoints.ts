import type { PermissionKey } from "./permissions.ts";

/**
 * Wave 1 (Production / Warehouse / Machines / Mechanic) endpoint contract.
 *
 * `all` / `any` are the permissions a caller must hold. `enforcedBy` says
 * where the API checks them: a controller decorator ("guard") or the service
 * body ("service"). `uiDeniedRoles` mirrors a Web UI rule that hides the
 * action from a role even when the permission is present.
 *
 * scripts/contract-test.mjs compares every entry with the API controllers, so
 * a permission change on the backend fails the gate until both clients follow.
 */
export interface EndpointContract {
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  all?: readonly PermissionKey[];
  any?: readonly PermissionKey[];
  enforcedBy?: "guard" | "service";
  uiDeniedRoles?: readonly string[];
}

export const WAVE1_ENDPOINTS = {
  // Production board
  productionOperationsSummary: { method: "GET", path: "/production/operations-summary", all: ["production.view"] },
  productionStageInventory: { method: "GET", path: "/production/stage-inventory", all: ["production.view"] },
  productionRecentMovements: { method: "GET", path: "/production/recent-movements", all: ["production.view"] },
  productionWorkerActivities: { method: "GET", path: "/production/worker-activities", all: ["production.view"] },
  productionLookupEmployees: { method: "GET", path: "/production/lookups/employees", all: ["production.view"] },
  productionLookupVariants: { method: "GET", path: "/production/lookups/product-variants", all: ["production.view"] },
  productionLookupWorkShifts: { method: "GET", path: "/production/lookups/work-shifts", all: ["production.view"] },
  productionCreateStageMovement: { method: "POST", path: "/production/stage-movements", all: ["production.write"] },
  productionCreateWorkerActivity: { method: "POST", path: "/production/worker-activities", all: ["production.write"] },
  productionCreateDefect: { method: "POST", path: "/production/defects", all: ["production.write"] },

  // Production runs (machine output)
  productionRuns: { method: "GET", path: "/production/runs", all: ["production.view"] },
  productionCreateRun: { method: "POST", path: "/production/runs", all: ["production.write"] },
  productionChangeRunStatus: { method: "PATCH", path: "/production/runs/:id/status", all: ["production.write"] },
  productionCreateRunIntake: { method: "POST", path: "/production/runs/:id/intakes", all: ["production.write"] },

  // Shift reconciliation
  productionShiftReconciliations: { method: "GET", path: "/production/shift-reconciliations", all: ["production.view"] },
  productionShiftReadiness: { method: "GET", path: "/production/shift-reconciliations/readiness", all: ["production.view"] },
  productionShiftContext: { method: "GET", path: "/production/shift-context", all: ["production.view"] },
  productionSubmitShift: { method: "POST", path: "/production/shift-reconciliations/submit", all: ["production.write"] },
  productionReturnShift: { method: "POST", path: "/production/shift-reconciliations/return", all: ["production.write"] },
  productionAcceptShift: { method: "POST", path: "/production/shift-reconciliations/accept", all: ["production.approve"] },
  productionWarehouseHandoffStage: { method: "GET", path: "/production/warehouse-handoff-stage", all: ["production.view"] },
  productionConfigureWarehouseHandoffStage: { method: "PATCH", path: "/production/warehouse-handoff-stage", all: ["production.approve"] },

  // Correction requests (original records are never edited)
  recoveryCorrectionRequests: { method: "GET", path: "/recovery/correction-requests", any: ["production.view", "finance.view"], enforcedBy: "service" },
  recoveryCreateProductionCorrection: { method: "POST", path: "/recovery/correction-requests", all: ["production.write"], enforcedBy: "service" },
  recoveryResolveProductionCorrection: { method: "POST", path: "/recovery/correction-requests/:id/resolve", all: ["production.approve"], enforcedBy: "service" },

  // Warehouse
  warehouseStockSummary: { method: "GET", path: "/warehouse/stock-summary", all: ["warehouse.view"] },
  warehouseStock: { method: "GET", path: "/warehouse/stock", all: ["warehouse.view"] },
  warehouseMaterialStock: { method: "GET", path: "/warehouse/material-stock", all: ["warehouse.view"] },
  warehouseMovements: { method: "GET", path: "/warehouse/movements", all: ["warehouse.view"] },
  warehouseZones: { method: "GET", path: "/warehouse/zones", all: ["warehouse.view"] },
  warehouseCreateFinishedProductReceipt: { method: "POST", path: "/warehouse/finished-product-receipts", all: ["warehouse.write"] },
  warehouseCreateMaterialReceipt: { method: "POST", path: "/warehouse/material-receipts", all: ["warehouse.write"] },
  warehouseCreateStockCorrection: { method: "POST", path: "/warehouse/stock-corrections", all: ["warehouse.write"] },

  // Machines
  machinesLookups: { method: "GET", path: "/machines/lookups", all: ["machines.view"] },
  machinesList: { method: "GET", path: "/machines", all: ["machines.view"] },
  machinesCreate: { method: "POST", path: "/machines", all: ["machines.write"] },
  machinesAssign: { method: "POST", path: "/machines/assignments", all: ["machines.write"] },
  machinesCreatePieceRate: { method: "POST", path: "/machines/piece-rates", all: ["machines.write"] },
  machinesTasks: { method: "GET", path: "/machines/tasks", all: ["maintenance.view"] },
  machinesCreateTask: { method: "POST", path: "/machines/tasks", all: ["maintenance.write"], uiDeniedRoles: ["Mechanic"] },
  machinesUpdateTask: { method: "PATCH", path: "/machines/tasks/:id", all: ["maintenance.write"] },
  machinesCreateSpecification: { method: "POST", path: "/machines/products/:productId/specifications", all: ["quality.write"], uiDeniedRoles: ["Mechanic"] },
  machinesActivateSpecification: { method: "POST", path: "/machines/specifications/:id/activate", all: ["quality.write"], uiDeniedRoles: ["Mechanic"] },
  machinesConfigureInspectionSlots: { method: "POST", path: "/machines/inspection-slots", all: ["quality.write"], uiDeniedRoles: ["Mechanic"] },

  // Mechanic workspace
  machinesMyInspectionRounds: { method: "GET", path: "/machines/inspection-rounds/mine", all: ["quality.view"] },
  machinesSubmitMeasurements: { method: "POST", path: "/machines/inspection-rounds/:id/measurements", all: ["quality.write"] },
  machinesQualityIssues: { method: "GET", path: "/machines/quality-issues", all: ["quality.view"] },
  machinesRecheckIssue: { method: "POST", path: "/machines/quality-issues/:id/recheck", all: ["quality.write"] },
  machinesHoldIssueRun: { method: "POST", path: "/machines/quality-issues/:id/hold", all: ["production.write"] },

  // Read-only catalog lookups used by warehouse forms
  productMaterials: { method: "GET", path: "/product/materials", any: ["settings.view", "warehouse.view", "sales.view", "production.view"] },
  productProducts: { method: "GET", path: "/product/products", any: ["settings.view", "warehouse.view", "sales.view", "production.view"] },
} as const satisfies Record<string, EndpointContract>;

export type Wave1EndpointKey = keyof typeof WAVE1_ENDPOINTS;

/**
 * Waves 2–4 (Sales, Finance & People, Reports/Audit/Notifications) endpoint
 * contract. Same semantics as WAVE1_ENDPOINTS and checked by the same gate.
 * An entry with neither `all` nor `any` only requires an authenticated session.
 */
export const PARITY_ENDPOINTS = {
  // Sales
  salesSummary: { method: "GET", path: "/sales/summary", all: ["sales.view"] },
  salesClients: { method: "GET", path: "/sales/clients", all: ["sales.view"] },
  salesCreateClient: { method: "POST", path: "/sales/clients", all: ["sales.write"] },
  salesUpdateClient: { method: "PATCH", path: "/sales/clients/:id", all: ["sales.write"] },
  salesArchiveClient: { method: "POST", path: "/sales/clients/:id/archive", all: ["sales.write"] },
  salesOrders: { method: "GET", path: "/sales/orders", all: ["sales.view"] },
  salesCreateOrder: { method: "POST", path: "/sales/orders", all: ["sales.write"] },
  salesUpdateOrder: { method: "PATCH", path: "/sales/orders/:id", all: ["sales.write"] },
  salesCancelOrder: { method: "POST", path: "/sales/orders/:id/cancel", all: ["sales.write"] },
  salesDeliverOrder: { method: "POST", path: "/sales/orders/:id/deliver", all: ["sales.write"] },
  salesReturnDelivery: { method: "POST", path: "/sales/orders/:id/return-delivery", all: ["sales.write"] },
  salesPayments: { method: "GET", path: "/sales/payments", all: ["sales.view"] },
  salesCreatePayment: { method: "POST", path: "/sales/payments", all: ["sales.write"] },
  salesReversePayment: { method: "POST", path: "/sales/payments/:id/reverse", all: ["sales.write"] },
  salesDebts: { method: "GET", path: "/sales/debts", all: ["sales.view"] },
  productVariantActivePrice: { method: "GET", path: "/product/variants/:variantId/active-price", any: ["sales.view", "sales.write"] },
  telegramClientLinkToken: { method: "POST", path: "/telegram/link-tokens/clients/:clientId", all: ["sales.write"] },

  // Finance
  financeSummary: { method: "GET", path: "/finance/summary", all: ["finance.view"] },
  financeExpenses: { method: "GET", path: "/finance/expenses", all: ["finance.view"] },
  financeCreateExpense: { method: "POST", path: "/finance/expenses", all: ["finance.write"] },
  financeApproveExpense: { method: "POST", path: "/finance/expenses/:id/approve", all: ["expense.approve"] },
  financeRejectExpense: { method: "POST", path: "/finance/expenses/:id/reject", all: ["expense.approve"] },
  financePayExpense: { method: "POST", path: "/finance/expenses/:id/pay", all: ["expense.pay"] },
  financeCancelExpense: { method: "POST", path: "/finance/expenses/:id/cancel", all: ["finance.write"] },
  financeExpenseCategories: { method: "GET", path: "/settings/expense-categories", any: ["settings.view", "finance.view", "finance.write"] },
  financeAdvances: { method: "GET", path: "/finance/advances", all: ["finance.view"] },
  financeCreateAdvance: { method: "POST", path: "/finance/advances", all: ["finance.write"] },
  financeApproveAdvance: { method: "POST", path: "/finance/advances/:id/approve", all: ["expense.approve"] },
  financeRejectAdvance: { method: "POST", path: "/finance/advances/:id/reject", all: ["expense.approve"] },
  financePayAdvance: { method: "POST", path: "/finance/advances/:id/pay", all: ["expense.pay"] },
  financeBonuses: { method: "GET", path: "/finance/bonuses", all: ["finance.view"] },
  financeCreateBonus: { method: "POST", path: "/finance/bonuses", all: ["finance.write"] },
  financePenalties: { method: "GET", path: "/finance/penalties", all: ["finance.view"] },
  financeCreatePenalty: { method: "POST", path: "/finance/penalties", all: ["finance.write"] },
  financePayrollPeriods: { method: "GET", path: "/finance/payroll-periods", all: ["finance.view"] },
  financePayrollEmployees: { method: "GET", path: "/finance/payroll-employees", all: ["finance.view"] },
  financeCreatePayrollPeriod: { method: "POST", path: "/finance/payroll-periods", all: ["finance.write"] },
  financeCalculatePayroll: { method: "POST", path: "/finance/payroll-periods/:id/calculate", all: ["finance.write"] },
  financeClosePayroll: { method: "POST", path: "/finance/payroll-periods/:id/close", all: ["finance.write"] },
  financeApprovePayroll: { method: "POST", path: "/finance/payroll-periods/:id/approve", all: ["payroll.approve"] },
  financePayPayroll: { method: "POST", path: "/finance/payroll-periods/:id/pay", all: ["expense.pay"] },
  financePayrollItems: { method: "GET", path: "/finance/payroll-periods/:id/items", all: ["finance.view"] },
  financePayrollReadiness: { method: "GET", path: "/finance/payroll-periods/:id/readiness", all: ["finance.view"] },

  // Suppliers
  supplierSuppliers: { method: "GET", path: "/supplier/suppliers", all: ["finance.view"] },
  supplierCreate: { method: "POST", path: "/supplier/suppliers", all: ["finance.write"] },
  supplierUpdate: { method: "PATCH", path: "/supplier/suppliers/:id", all: ["finance.write"] },
  supplierArchive: { method: "POST", path: "/supplier/suppliers/:id/archive", all: ["finance.write"] },
  supplierPurchases: { method: "GET", path: "/supplier/purchases", all: ["finance.view"] },
  supplierCreatePurchase: { method: "POST", path: "/supplier/purchases", all: ["finance.write"] },
  supplierPayments: { method: "GET", path: "/supplier/payments", all: ["finance.view"] },
  supplierCreatePayment: { method: "POST", path: "/supplier/payments", all: ["finance.write"] },
  supplierDebts: { method: "GET", path: "/supplier/debts", all: ["finance.view"] },
  recoveryCreateSupplierCorrection: { method: "POST", path: "/recovery/correction-requests", all: ["finance.write"], enforcedBy: "service" },
  recoveryResolveSupplierCorrection: { method: "POST", path: "/recovery/correction-requests/:id/resolve", all: ["expense.approve"], enforcedBy: "service" },

  // Employees & attendance
  employeesList: { method: "GET", path: "/employees", all: ["employees.view"] },
  employeesCreate: { method: "POST", path: "/employees", all: ["employees.write"] },
  employeesUpdate: { method: "PATCH", path: "/employees/:id", all: ["employees.write"] },
  employeesInactivate: { method: "POST", path: "/employees/:id/inactivate", all: ["employees.write"] },
  telegramEmployeeLinkToken: { method: "POST", path: "/telegram/link-tokens/employees/:employeeId", all: ["employees.write"] },
  productStages: { method: "GET", path: "/product/stages", any: ["settings.view", "warehouse.view", "sales.view", "production.view"] },
  settingsWorkShifts: { method: "GET", path: "/settings/work-shifts", any: ["settings.view", "employees.view", "production.view"] },
  attendanceOverview: { method: "GET", path: "/attendance/overview", all: ["attendance.view"] },

  // Reports, audit, notifications, profile
  reportsOverview: { method: "GET", path: "/reports/overview", all: ["reports.view"] },
  auditLogs: { method: "GET", path: "/audit/logs", all: ["audit.view"] },
  notificationsList: { method: "GET", path: "/notifications" },
  notificationsMarkRead: { method: "PATCH", path: "/notifications/:id/read" },
  telegramMyLinkToken: { method: "POST", path: "/telegram/link-tokens/me" },
} as const satisfies Record<string, EndpointContract>;

export type ParityEndpointKey = keyof typeof PARITY_ENDPOINTS;

/** Every tenant endpoint both clients use, keyed for capability checks. */
export const TENANT_ENDPOINTS = { ...WAVE1_ENDPOINTS, ...PARITY_ENDPOINTS } as const;
export type TenantEndpointKey = Wave1EndpointKey | ParityEndpointKey;

/** True when the caller may use the endpoint (permission + Web UI role rule). */
export function canUseEndpoint(
  key: TenantEndpointKey,
  permissions: readonly string[],
  roles: readonly string[] = [],
): boolean {
  const contract: EndpointContract = TENANT_ENDPOINTS[key];

  if (contract.uiDeniedRoles?.some((role) => roles.includes(role))) {
    return false;
  }

  if (contract.all && !contract.all.every((permission) => permissions.includes(permission))) {
    return false;
  }

  if (contract.any && !contract.any.some((permission) => permissions.includes(permission))) {
    return false;
  }

  return true;
}

/** Possession-based session transport; no operational permission grants. */
export const NATIVE_SESSION_ENDPOINTS = {
  login: { method: "POST", path: "/auth/native/login" },
  refresh: { method: "POST", path: "/auth/native/refresh" },
  logout: { method: "POST", path: "/auth/native/logout" },
} as const;
