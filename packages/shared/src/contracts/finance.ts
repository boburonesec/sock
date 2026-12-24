import type { ApiDateTime, NamedReference, UserReference } from "./common.ts";
import type { PaymentMethod } from "./sales.ts";

/** Wave 3 — Finance and supplier contracts. Mirrors the API finance/supplier types. */

export interface Expense {
  id: string;
  amount: string;
  reason: string;
  status: string;
  requestedAt: ApiDateTime;
  approvedAt: ApiDateTime | null;
  paidAt: ApiDateTime | null;
  cancelledAt: ApiDateTime | null;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
  category: NamedReference;
  requestedBy: UserReference | null;
  approvedBy: UserReference | null;
  paidBy: UserReference | null;
}

export interface ExpenseCategory {
  id: string;
  name: string;
}

export interface CreateExpensePayload {
  categoryId: string;
  amount: string;
  reason: string;
}

/** Advance, bonus and penalty share one API shape. */
export interface EmployeeAdjustment {
  id: string;
  amount: string;
  reason: string;
  status: string;
  requestedAt: ApiDateTime;
  approvedAt: ApiDateTime | null;
  paidAt: ApiDateTime | null;
  cancelledAt: ApiDateTime | null;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
  employee: { id: string; name: string; status: string };
  payrollPeriod: { id: string; month: ApiDateTime; status: string } | null;
  requestedBy: UserReference | null;
  approvedBy: UserReference | null;
  paidBy: UserReference | null;
}

export interface CreateEmployeeAdjustmentPayload {
  employeeId: string;
  amount: string;
  reason: string;
}

export interface PayrollPeriod {
  id: string;
  month: ApiDateTime;
  status: string;
  totalWorkedAmount: string;
  totalBonusAmount: string;
  totalPenaltyAmount: string;
  totalAdvanceAmount: string;
  totalFinalAmount: string;
  totalPaidAmount: string;
  totalRemainingAmount: string;
  calculatedAt: ApiDateTime | null;
  closedAt: ApiDateTime | null;
  calculationRevision: number;
  approvedRevision: number | null;
  approvedByUserId: string | null;
  approvedAt: ApiDateTime | null;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
}

export interface PayrollReadiness {
  checks: Array<{ code: string; label: string; status: "READY" | "BLOCKER"; detail: string; action: string }>;
  blockers: Array<{ code: string }>;
  approver: UserReference | null;
  calculationRevision: number;
  approvedRevision: number | null;
}

export interface PayrollItem {
  id: string;
  workedAmount: string;
  bonusAmount: string;
  penaltyAmount: string;
  advanceAmount: string;
  finalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: string;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
  employee: { id: string; name: string; status: string };
}

export interface PayrollPayment {
  id: string;
  amount: string;
  method: string;
  paidAt: ApiDateTime;
  note: string | null;
  createdAt: ApiDateTime;
  payrollItem: { id: string; employee: { id: string; name: string; status: string } };
  paidBy: UserReference | null;
}

export interface PayrollEmployee {
  id: string;
  name: string;
  status: string;
}

export interface CreatePayrollPeriodPayload {
  /** YYYY-MM. */
  month: string;
}

export interface PayPayrollPeriodPayload {
  payrollItemId: string;
  amount: string;
  method: PaymentMethod;
  paidAt?: string;
  note?: string;
}

export interface FinanceSummary {
  kpis: {
    monthlyExpenses: string;
    pendingExpenses: string;
    pendingAdvances: string;
    payrollRemaining: string;
  };
  recentExpenses: Expense[];
  recentAdvances: EmployeeAdjustment[];
  payrollPeriods: PayrollPeriod[];
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  notes: string | null;
  status: string;
}

export interface SupplierPayload {
  name: string;
  phone?: string | null;
  notes?: string | null;
}

export interface SupplierPurchase {
  id: string;
  purchaseNumber: string;
  totalAmount: string;
  paymentStatus: string;
  purchasedAt: ApiDateTime;
  cancelledAt: ApiDateTime | null;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
  supplier: Supplier;
  createdBy: UserReference | null;
  items: Array<{
    id: string;
    quantity: string;
    unit: string;
    unitPrice: string;
    totalPrice: string;
    material: NamedReference;
  }>;
}

export interface CreateSupplierPurchasePayload {
  supplierId: string;
  purchaseDate?: string | null;
  note?: string | null;
  items: Array<{ materialId: string; quantity: string; unit: string; unitPrice: string }>;
}

export interface SupplierPayment {
  id: string;
  amount: string;
  method: string;
  paymentDate: ApiDateTime;
  note: string | null;
  createdAt: ApiDateTime;
  supplier: Supplier;
  recordedBy: UserReference | null;
  allocations: Array<{ id: string; amount: string; purchase: { id: string; purchaseNumber: string } }>;
}

export interface CreateSupplierPaymentPayload {
  supplierId: string;
  amount: string;
  method: PaymentMethod;
  paymentDate?: string | null;
  note?: string | null;
  allocations: Array<{ purchaseId: string; amount: string }>;
}

export interface SupplierDebt {
  supplier: Supplier;
  totalPurchases: string;
  totalPaid: string;
  debt: string;
}

/**
 * Who may act on an expense / advance. Mirrors Web
 * `features/finance/expenses/lib/expense-actions.ts` and
 * `features/finance/advances/lib/advance-actions.ts`: segregation of duties
 * hides approve/pay from the requester (Owner may bypass, as on Web). The API
 * enforces the same rule; this only avoids offering a doomed action.
 */
export function getVisibleExpenseActions(
  status: string,
  options: { canApprove: boolean; canPay: boolean; isRequester: boolean },
): { approve: boolean; reject: boolean; cancel: boolean; pay: boolean } {
  const approve = status === "REQUESTED" && options.canApprove && !options.isRequester;
  return {
    approve,
    reject: approve,
    cancel: status === "REQUESTED" || status === "APPROVED",
    pay: status === "APPROVED" && options.canPay && !options.isRequester,
  };
}

export function getVisibleAdvanceActions(
  status: string,
  options: { canApprove: boolean; canPay: boolean; isRequester: boolean },
): { approve: boolean; reject: boolean; pay: boolean } {
  const approve = status === "REQUESTED" && options.canApprove && !options.isRequester;
  return { approve, reject: approve, pay: status === "APPROVED" && options.canPay && !options.isRequester };
}

/**
 * Payroll period lifecycle affordances (Web `payroll-module.tsx`). Amount
 * comparisons use the API's decimal strings without float parsing.
 */
export function getPayrollPeriodActions(
  period: Pick<PayrollPeriod, "status" | "approvedRevision" | "calculationRevision" | "approvedByUserId" | "approvedAt" | "totalRemainingAmount">,
  items: ReadonlyArray<Pick<PayrollItem, "remainingAmount">>,
  options: { canApprovePayroll: boolean; canRecordPayment: boolean },
): { hasCurrentApproval: boolean; calculate: boolean; approve: boolean; pay: boolean; close: boolean } {
  const hasCurrentApproval = Boolean(
    period.approvedRevision === period.calculationRevision && period.approvedByUserId && period.approvedAt,
  );
  return {
    hasCurrentApproval,
    calculate: ["DRAFT", "CALCULATED"].includes(period.status),
    approve: options.canApprovePayroll && period.status === "CALCULATED" && !hasCurrentApproval,
    pay:
      options.canRecordPayment &&
      hasCurrentApproval &&
      ["CALCULATED", "PARTIALLY_PAID"].includes(period.status) &&
      items.some((item) => isPositiveAmount(item.remainingAmount)),
    close: period.status === "PAID" && !isPositiveAmount(period.totalRemainingAmount) && hasCurrentApproval,
  };
}

function isPositiveAmount(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value.trim()) && /[1-9]/.test(value);
}
