/**
 * Pure input helpers shared by Web and Mobile forms. They shape what the user
 * types; every business rule (available stock, rates, totals) stays in the API.
 */

export const DEFAULT_STAGE_MOVEMENT_BATCH_SIZE = 500;

export function getInitialStageMovementQuantity(
  configuredBatchSize: number,
  availableQuantity: number,
): number {
  const safeAvailable = Math.max(0, Math.floor(availableQuantity));
  if (safeAvailable === 0) return 0;

  const safeBatchSize = Math.max(1, Math.floor(configuredBatchSize));
  return Math.min(safeBatchSize, safeAvailable);
}

/** Splits `total` pieces across workers as evenly as whole pieces allow. */
export function equalSplitQuantities(
  total: number,
  employeeIds: readonly string[],
): Record<string, number> {
  if (employeeIds.length === 0 || total < 1) return {};
  const base = Math.floor(total / employeeIds.length);
  let remainder = total - base * employeeIds.length;
  const next: Record<string, number> = {};
  for (const id of employeeIds) {
    const qty = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    next[id] = Math.max(1, qty);
  }
  return next;
}

/** Parses a whole positive piece count; returns null for anything else. */
export function parsePositiveInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Normalizes a decimal the user typed ("25,5" → "25.5") into the decimal
 * string the API expects, without converting it to a float.
 */
export function normalizeDecimalInput(value: string): string | null {
  const normalized = value.trim().replace(",", ".");
  return /^\d+(\.\d+)?$/.test(normalized) ? normalized : null;
}

export function isPositiveDecimalString(value: string): boolean {
  return /^\d+(\.\d+)?$/.test(value) && /[1-9]/.test(value);
}

const DECIMAL_SCALE = 6;

function toScaled(value: string): bigint | null {
  const normalized = normalizeDecimalInput(value);
  if (normalized === null) return null;
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > DECIMAL_SCALE) return null;
  return BigInt(whole + fraction.padEnd(DECIMAL_SCALE, "0"));
}

/**
 * Compares two non-negative decimal strings exactly (no float parsing).
 * Returns -1 / 0 / 1, or null if either value is not a decimal. Used only to
 * pre-explain input errors (e.g. payment allocations must add up to the
 * payment); the API re-validates every amount.
 */
export function compareDecimalStrings(a: string, b: string): -1 | 0 | 1 | null {
  const left = toScaled(a);
  const right = toScaled(b);
  if (left === null || right === null) return null;
  return left === right ? 0 : left < right ? -1 : 1;
}

/** Exact sum of non-negative decimal strings, or null if any is invalid. */
export function sumDecimalStrings(values: readonly string[]): string | null {
  let total = BigInt(0);
  for (const value of values) {
    const scaled = toScaled(value);
    if (scaled === null) return null;
    total += scaled;
  }
  const digits = total.toString().padStart(DECIMAL_SCALE + 1, "0");
  const whole = digits.slice(0, -DECIMAL_SCALE);
  const fraction = digits.slice(-DECIMAL_SCALE).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
