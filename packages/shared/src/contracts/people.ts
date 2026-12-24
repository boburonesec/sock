import type { ApiDateTime } from "./common.ts";

/** Wave 3 — Employees and attendance. Wave 4 — reports, audit, notifications. */

export type EmployeeCompensationType = "PIECE_RATE" | "SALARIED";

export const employeeWorkProfileLabel: Record<string, string> = {
  STAGE_WORKER: "Bosqich ishchisi",
  MACHINE_OPERATOR: "Stanok operatori",
  MECHANIC: "Mexanik",
  MECHANIC_MASTER: "Mexanik-master",
  STAFF: "Boshqaruv / ofis xodimi",
};

export const compensationTypeLabel: Record<EmployeeCompensationType, string> = {
  PIECE_RATE: "Ishbay",
  SALARIED: "Oylik",
};

/** STAFF accounts may hold one of these roles (Web employee form). */
export const STAFF_ACCOUNT_ROLES = ["Manager", "Accountant", "Seller", "Warehouse Operator", "Shift Receiver"] as const;

export interface Employee {
  id: string;
  name: string;
  status: string;
  jobRole: string;
  workProfile: string;
  compensationType: EmployeeCompensationType;
  account: { id: string; email: string; roleNames: string[] } | null;
  salaryAgreement: {
    id: string;
    monthlyAmount: string;
    effectiveFrom: ApiDateTime;
    effectiveTo: ApiDateTime | null;
  } | null;
  stages: Array<{ id: string; name: string; sortOrder: number }>;
  workShift: {
    id: string;
    code: "DAY" | "NIGHT";
    name: string;
    startMinute: number;
    endMinute: number;
    premiumPerPiece: string;
  } | null;
  createdAt: ApiDateTime;
  updatedAt: ApiDateTime;
}

export interface EmployeePayload {
  name: string;
  workProfile: string;
  compensationType: EmployeeCompensationType;
  workShiftId?: string;
  stageIds?: string[];
  account?: { email: string; password: string; roleName: string };
  monthlySalaryAmount?: number;
  salaryEffectiveFrom?: string;
}

export interface ProductionStage {
  id: string;
  name: string;
  sortOrder: number;
  status?: string;
}

export interface WorkShiftSetting {
  id: string;
  code: "DAY" | "NIGHT";
  name: string;
  startMinute: number;
  endMinute: number;
  premiumPerPiece: string;
}

export interface AttendanceOverview {
  month: string;
  integration: { status: string; message: string };
  totals: {
    activeEmployees: string;
    attendedDays: string;
    completedDays: string;
    missingCheckoutDays: string;
    openDays: string;
  };
  employees: Array<{
    employeeId: string;
    employeeName: string;
    shiftCode: "DAY" | "NIGHT" | null;
    shiftName: string | null;
    attendedDays: string;
    completedDays: string;
    missingCheckoutDays: string;
    openDays: string;
  }>;
  records: Array<{
    id: string;
    workDate: string;
    checkInAt: ApiDateTime;
    checkOutAt: ApiDateTime | null;
    durationMinutes: number | null;
    status: "COMPLETE" | "OPEN" | "MISSING_CHECK_OUT";
    employee: { id: string; name: string };
    shift: { id: string; code: "DAY" | "NIGHT"; name: string; startTime: string; endTime: string };
  }>;
}

export const attendanceStatusLabel: Record<string, string> = {
  COMPLETE: "To‘liq",
  OPEN: "Ochiq",
  MISSING_CHECK_OUT: "Chiqish yo‘q",
};

export interface ReportsOverview {
  categoryCards: Array<{
    id: string;
    name: string;
    description: string;
    reportCount: string;
    lastUpdatedAt: ApiDateTime | null;
    status: "AVAILABLE" | "COMING_SOON";
    href: string;
  }>;
  quickReports: Array<{ id: string; label: string; description: string; href: string }>;
  recentReports: Array<{
    id: string;
    name: string;
    category: string;
    updatedAt: ApiDateTime;
    owner: string | null;
    status: string;
  }>;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  factoryId: string | null;
  createdAt: ApiDateTime;
  before: unknown;
  after: unknown;
  metadata: unknown;
  user: { id: string; name: string; email: string } | null;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: ApiDateTime | null;
  createdAt: ApiDateTime;
}

/** YYYY-MM for a local Date (attendance + payroll month inputs). */
export function toMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonthKey(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const index = Number(match[1]) * 12 + (Number(match[2]) - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function isMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value.trim());
}
