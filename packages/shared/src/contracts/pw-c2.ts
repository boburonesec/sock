import type { SensitiveFieldGroup, TargetWorkerCompensation } from "./access-v2.ts";

/** Internal PW-C2 response version. Current public LEGACY/SHADOW JSON is v1. */
export const PW_C2_TARGET_CONTRACT_VERSION = 2 as const;
export type TargetWorkerCompensationV2 = TargetWorkerCompensation & { earnedAmount: string };
export type TargetMachineRateV2 = { amount: string };
export type TargetEarningsV2 = {
  earnedAmount: string;
  coverage: "FACTORY" | "AUTHORIZED_BASE_SCOPE";
};
export interface TargetPageV2<T> {
  contractVersion: 2;
  data: T[];
  total: number;
  nextOffset: number | null;
}
export interface TargetWorkerActivityV2 {
  id: string;
  productionStageId: string;
  employeeId: string;
  quantity: number;
  activityDate: string;
  workShiftCode: "DAY" | "NIGHT" | null;
  productionStage: { id: string; name: string; sortOrder: number };
  productVariant: { id: string };
  compensation: SensitiveFieldGroup<TargetWorkerCompensationV2>;
}
export interface TargetMachinePieceRateV2 {
  id: string;
  product: { id: string; name: string };
  workRole: "MECHANIC" | "MACHINE_OPERATOR";
  effectiveFrom: string;
  effectiveTo: string | null;
  compensation: SensitiveFieldGroup<TargetMachineRateV2>;
}
export interface TargetOperationsSummaryV2 {
  contractVersion: 2;
  data: {
    stages: Array<{ stageId: string; quantity: number }>;
    stageQuantity: number;
    activityQuantity: number;
    activityCount: number;
    compensation: SensitiveFieldGroup<TargetEarningsV2>;
  };
}

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const decimal = (value: unknown): value is string =>
  typeof value === "string" && /^(0|[1-9]\d*)(\.\d+)?$/.test(value);

/** Treat malformed and future tags as hidden; never coerce 0, null or Number. */
export function readWorkerCompensation(group: unknown): SensitiveFieldGroup<TargetWorkerCompensationV2> {
  if (!object(group) || group.visibility !== "visible" || !object(group.value))
    return { visibility: "hidden" };
  const value = group.value;
  if (!decimal(value.baseSalaryRateAmount) || !decimal(value.shiftPremiumAmount) ||
      !decimal(value.salaryRateAmount) || !decimal(value.earnedAmount)) return { visibility: "hidden" };
  return { visibility: "visible", value: {
    baseSalaryRateAmount: value.baseSalaryRateAmount,
    shiftPremiumAmount: value.shiftPremiumAmount,
    salaryRateAmount: value.salaryRateAmount,
    earnedAmount: value.earnedAmount,
  } };
}

export function readMachineRate(group: unknown): SensitiveFieldGroup<TargetMachineRateV2> {
  if (!object(group) || group.visibility !== "visible" || !object(group.value) ||
      !decimal(group.value.amount)) return { visibility: "hidden" };
  return { visibility: "visible", value: { amount: group.value.amount } };
}

export function readTargetEarnings(group: unknown): SensitiveFieldGroup<TargetEarningsV2> {
  if (!object(group) || group.visibility !== "visible" || !object(group.value) ||
      !decimal(group.value.earnedAmount) ||
      (group.value.coverage !== "FACTORY" && group.value.coverage !== "AUTHORIZED_BASE_SCOPE"))
    return { visibility: "hidden" };
  return { visibility: "visible", value: {
    earnedAmount: group.value.earnedAmount,
    coverage: group.value.coverage,
  } };
}
