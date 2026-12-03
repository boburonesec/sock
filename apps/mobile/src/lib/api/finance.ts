import type {
  ApiCollection,
  ApiItem,
  CreateEmployeeAdjustmentPayload,
  CreateExpensePayload,
  CreatePayrollPeriodPayload,
  CreateSupplierPaymentPayload,
  CreateSupplierPurchasePayload,
  EmployeeAdjustment,
  Expense,
  ExpenseCategory,
  PayPayrollPeriodPayload,
  PayrollEmployee,
  PayrollItem,
  PayrollPayment,
  PayrollPeriod,
  PayrollReadiness,
  Supplier,
  SupplierDebt,
  SupplierPayload,
  SupplierPayment,
  SupplierPurchase,
} from "@paypoq/shared";

import { apiClient, emptyPost, jsonBody, type ApiClientOptions } from "@/lib/api/client";
import { invalidationGroups, queryKeys } from "@/lib/api/query-keys";
import { useContextQuery } from "@/shared/hooks/use-context-query";
import { useGuardedMutation } from "@/shared/hooks/use-guarded-mutation";

const id = (value: string) => encodeURIComponent(value);

export type AdjustmentKind = "advances" | "bonuses" | "penalties";
export type ExpenseAction = "approve" | "reject" | "pay" | "cancel";
export type AdvanceAction = "approve" | "reject" | "pay";

export const financeApi = {
  getExpenses: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<Expense> & { totalPaidAmount: string }>("/finance/expenses", options),
  getExpenseCategories: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<ExpenseCategory>>("/settings/expense-categories", options),
  createExpense: (payload: CreateExpensePayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Expense>>("/finance/expenses", jsonBody("POST", payload, options)),
  expenseAction: (expenseId: string, action: ExpenseAction, options?: ApiClientOptions) =>
    apiClient<ApiItem<Expense>>(`/finance/expenses/${id(expenseId)}/${action}`, emptyPost(options)),
  getAdjustments: (kind: AdjustmentKind, options?: ApiClientOptions) =>
    apiClient<ApiCollection<EmployeeAdjustment>>(`/finance/${kind}`, options),
  createAdjustment: (kind: AdjustmentKind, payload: CreateEmployeeAdjustmentPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<EmployeeAdjustment>>(`/finance/${kind}`, jsonBody("POST", payload, options)),
  advanceAction: (advanceId: string, action: AdvanceAction, options?: ApiClientOptions) =>
    apiClient<ApiItem<EmployeeAdjustment>>(`/finance/advances/${id(advanceId)}/${action}`, emptyPost(options)),
  getPayrollPeriods: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<PayrollPeriod>>("/finance/payroll-periods", options),
  getPayrollEmployees: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<PayrollEmployee>>("/finance/payroll-employees", options),
  createPayrollPeriod: (payload: CreatePayrollPeriodPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollPeriod>>("/finance/payroll-periods", jsonBody("POST", payload, options)),
  calculatePayroll: (periodId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollPeriod>>(`/finance/payroll-periods/${id(periodId)}/calculate`, emptyPost(options)),
  approvePayroll: (periodId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollPeriod>>(`/finance/payroll-periods/${id(periodId)}/approve`, emptyPost(options)),
  closePayroll: (periodId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollPeriod>>(
      `/finance/payroll-periods/${id(periodId)}/close`,
      jsonBody("POST", { confirm: true }, options),
    ),
  payPayroll: (periodId: string, payload: PayPayrollPeriodPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollPayment>>(`/finance/payroll-periods/${id(periodId)}/pay`, jsonBody("POST", payload, options)),
  getPayrollItems: (periodId: string, options?: ApiClientOptions) =>
    apiClient<ApiCollection<PayrollItem>>(`/finance/payroll-periods/${id(periodId)}/items`, options),
  getPayrollReadiness: (periodId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<PayrollReadiness>>(`/finance/payroll-periods/${id(periodId)}/readiness`, options),
};

export const supplierApi = {
  getSuppliers: (options?: ApiClientOptions) => apiClient<ApiCollection<Supplier>>("/supplier/suppliers", options),
  createSupplier: (payload: SupplierPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Supplier>>("/supplier/suppliers", jsonBody("POST", payload, options)),
  updateSupplier: (supplierId: string, payload: SupplierPayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<Supplier>>(`/supplier/suppliers/${id(supplierId)}`, jsonBody("PATCH", payload, options)),
  archiveSupplier: (supplierId: string, options?: ApiClientOptions) =>
    apiClient<ApiItem<Supplier>>(`/supplier/suppliers/${id(supplierId)}/archive`, emptyPost(options)),
  getPurchases: (options?: ApiClientOptions) =>
    apiClient<ApiCollection<SupplierPurchase>>("/supplier/purchases", options),
  createPurchase: (payload: CreateSupplierPurchasePayload, options?: ApiClientOptions) =>
    apiClient<ApiItem<SupplierPurchase>>("/supplier/purchases", jsonBody("POST", payload, options)),
  getPayments: (options?: ApiClientOptions) => apiClient<ApiCollection<SupplierPayment>>("/supplier/payments", options),
  createPayment: (payload: CreateSupplierPaymentPayload, idempotencyKey: string, options: ApiClientOptions = {}) => {
    const request = jsonBody("POST", payload, options);
    const headers = new Headers(request.headers);
    headers.set("Idempotency-Key", idempotencyKey);
    return apiClient<ApiItem<SupplierPayment>>("/supplier/payments", { ...request, headers });
  },
  getDebts: (options?: ApiClientOptions) => apiClient<ApiCollection<SupplierDebt>>("/supplier/debts", options),
};

// --- Queries -------------------------------------------------------------------

export function useExpensesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.finance.expenses(),
    queryFn: async (options) => {
      const response = await financeApi.getExpenses(options);
      return { items: response.data, totalPaidAmount: response.totalPaidAmount };
    },
  });
}

export function useExpenseCategoriesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.finance.expenseCategories(),
    contextScope: "tenant",
    queryFn: async (options) => (await financeApi.getExpenseCategories(options)).data,
  });
}

const adjustmentKeys = {
  advances: queryKeys.finance.advances,
  bonuses: queryKeys.finance.bonuses,
  penalties: queryKeys.finance.penalties,
} as const;

export function useAdjustmentsQuery(kind: AdjustmentKind, enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: adjustmentKeys[kind](),
    queryFn: async (options) => (await financeApi.getAdjustments(kind, options)).data,
  });
}

export function usePayrollPeriodsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.finance.payrollPeriods(),
    queryFn: async (options) => (await financeApi.getPayrollPeriods(options)).data,
  });
}

/** Employees a finance role may pick (Accountant lacks employees.view). */
export function usePayrollEmployeesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.finance.payrollEmployees(),
    queryFn: async (options) => (await financeApi.getPayrollEmployees(options)).data,
  });
}

export function usePayrollItemsQuery(periodId: string) {
  return useContextQuery({
    enabled: Boolean(periodId),
    queryKey: queryKeys.finance.payrollItems(periodId),
    queryFn: async (options) => (await financeApi.getPayrollItems(periodId, options)).data,
  });
}

export function usePayrollReadinessQuery(periodId: string) {
  return useContextQuery({
    enabled: Boolean(periodId),
    queryKey: queryKeys.finance.payrollReadiness(periodId),
    queryFn: async (options) => (await financeApi.getPayrollReadiness(periodId, options)).data,
  });
}

export function useSuppliersQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.supplier.suppliers(),
    queryFn: async (options) => (await supplierApi.getSuppliers(options)).data,
  });
}

export function useSupplierPurchasesQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.supplier.purchases(),
    queryFn: async (options) => (await supplierApi.getPurchases(options)).data,
  });
}

export function useSupplierPaymentsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.supplier.payments(),
    queryFn: async (options) => (await supplierApi.getPayments(options)).data,
  });
}

export function useSupplierDebtsQuery(enabled = true) {
  return useContextQuery({
    enabled,
    queryKey: queryKeys.supplier.debts(),
    queryFn: async (options) => (await supplierApi.getDebts(options)).data,
  });
}

// --- Mutations -----------------------------------------------------------------

export function useCreateExpense() {
  return useGuardedMutation({
    mutationFn: async (payload: CreateExpensePayload, options: ApiClientOptions) =>
      (await financeApi.createExpense(payload, options)).data,
    invalidate: invalidationGroups.finance,
  });
}

export function useExpenseAction() {
  return useGuardedMutation({
    mutationFn: async (
      { expenseId, action }: { expenseId: string; action: ExpenseAction },
      options: ApiClientOptions,
    ) => (await financeApi.expenseAction(expenseId, action, options)).data,
    invalidate: invalidationGroups.finance,
  });
}

export function useCreateAdjustment() {
  return useGuardedMutation({
    mutationFn: async (
      { kind, payload }: { kind: AdjustmentKind; payload: CreateEmployeeAdjustmentPayload },
      options: ApiClientOptions,
    ) => (await financeApi.createAdjustment(kind, payload, options)).data,
    invalidate: invalidationGroups.payroll,
  });
}

export function useAdvanceAction() {
  return useGuardedMutation({
    mutationFn: async (
      { advanceId, action }: { advanceId: string; action: AdvanceAction },
      options: ApiClientOptions,
    ) => (await financeApi.advanceAction(advanceId, action, options)).data,
    invalidate: invalidationGroups.payroll,
  });
}

export function useCreatePayrollPeriod() {
  return useGuardedMutation({
    mutationFn: async (payload: CreatePayrollPeriodPayload, options: ApiClientOptions) =>
      (await financeApi.createPayrollPeriod(payload, options)).data,
    invalidate: invalidationGroups.payroll,
  });
}

export type PayrollTransition = "calculate" | "approve" | "close";

export function usePayrollTransition() {
  return useGuardedMutation({
    mutationFn: async (
      { periodId, transition }: { periodId: string; transition: PayrollTransition },
      options: ApiClientOptions,
    ) => {
      const call =
        transition === "calculate"
          ? financeApi.calculatePayroll
          : transition === "approve"
            ? financeApi.approvePayroll
            : financeApi.closePayroll;
      return (await call(periodId, options)).data;
    },
    invalidate: invalidationGroups.payroll,
  });
}

export function usePayPayroll() {
  return useGuardedMutation({
    mutationFn: async (
      { periodId, payload }: { periodId: string; payload: PayPayrollPeriodPayload },
      options: ApiClientOptions,
    ) => (await financeApi.payPayroll(periodId, payload, options)).data,
    invalidate: invalidationGroups.payroll,
  });
}

export function useSaveSupplier() {
  return useGuardedMutation({
    mutationFn: async (
      { supplierId, payload }: { supplierId?: string; payload: SupplierPayload },
      options: ApiClientOptions,
    ) =>
      (supplierId
        ? await supplierApi.updateSupplier(supplierId, payload, options)
        : await supplierApi.createSupplier(payload, options)
      ).data,
    invalidate: invalidationGroups.supplier,
  });
}

export function useArchiveSupplier() {
  return useGuardedMutation({
    mutationFn: async (supplierId: string, options: ApiClientOptions) =>
      (await supplierApi.archiveSupplier(supplierId, options)).data,
    invalidate: invalidationGroups.supplier,
  });
}

export function useCreateSupplierPurchase() {
  return useGuardedMutation({
    mutationFn: async (payload: CreateSupplierPurchasePayload, options: ApiClientOptions) =>
      (await supplierApi.createPurchase(payload, options)).data,
    invalidate: invalidationGroups.supplier,
  });
}

/** The key is reused for a retried identical submission (server de-duplicates). */
export function useCreateSupplierPayment() {
  return useGuardedMutation({
    mutationFn: async (
      { payload, idempotencyKey }: { payload: CreateSupplierPaymentPayload; idempotencyKey: string },
      options: ApiClientOptions,
    ) => (await supplierApi.createPayment(payload, idempotencyKey, options)).data,
    invalidate: invalidationGroups.supplier,
  });
}
