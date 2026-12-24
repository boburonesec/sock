type Tone = "success" | "error" | "warning" | "info";

export const orderStatusTone: Record<string, Tone> = {
  DRAFT: "info",
  CONFIRMED: "info",
  WAITING_PRODUCTION: "warning",
  READY: "success",
  DELIVERED: "success",
  CLOSED: "success",
  CANCELLED: "error",
};

export const paymentStatusTone: Record<string, Tone> = {
  UNPAID: "error",
  PARTIALLY_PAID: "warning",
  PAID: "success",
};

export const requestStatusTone: Record<string, Tone> = {
  REQUESTED: "warning",
  APPROVED: "info",
  REJECTED: "error",
  PAID: "success",
  APPLIED: "success",
  CANCELLED: "error",
};

export const payrollStatusTone: Record<string, Tone> = {
  DRAFT: "info",
  CALCULATED: "info",
  PARTIALLY_PAID: "warning",
  PAID: "success",
  CLOSED: "success",
};

/** Calendar date the user typed as YYYY-MM-DD, or null. */
export function parseIsoDateInput(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const date = new Date(`${trimmed}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed ? null : trimmed;
}

/** Trimmed optional text: empty input becomes null (the API's "not provided"). */
export function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}
