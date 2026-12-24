import {
  readMachineRate, readTargetEarnings, readWorkerCompensation,
  type TargetMachinePieceRateV2, type TargetOperationsSummaryV2,
  type TargetPageV2, type TargetWorkerActivityV2,
} from "@paypoq/shared";

// Internal v2 consumer for cutover tests. Existing Native queries stay v1.
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function nativeTargetWorkerRows(response: TargetPageV2<TargetWorkerActivityV2> | unknown) {
  if (!record(response) || response.contractVersion !== 2 || !Array.isArray(response.data)) return null;
  return response.data.map((input: unknown) => {
    if (!record(input) || typeof input.id !== "string" ||
        typeof input.quantity !== "number" || !Number.isSafeInteger(input.quantity)) return null;
    return { id: input.id, quantity: input.quantity,
      compensation: readWorkerCompensation(input.compensation) };
  }).filter((row): row is NonNullable<typeof row> => row !== null);
}

export function nativeTargetMachineRates(response: TargetPageV2<TargetMachinePieceRateV2> | unknown) {
  if (!record(response) || response.contractVersion !== 2 || !Array.isArray(response.data)) return null;
  return response.data.map((input: unknown) => {
    if (!record(input) || typeof input.id !== "string") return null;
    return { id: input.id, compensation: readMachineRate(input.compensation) };
  }).filter((row): row is NonNullable<typeof row> => row !== null);
}

export function nativeTargetEarnings(response: TargetOperationsSummaryV2 | unknown) {
  if (!record(response) || response.contractVersion !== 2 || !record(response.data) ||
      typeof response.data.activityQuantity !== "number") return null;
  return { activityQuantity: response.data.activityQuantity,
    compensation: readTargetEarnings(response.data.compensation) };
}
