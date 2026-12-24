import { compareDecimalStrings, isPositiveDecimalString, normalizeDecimalInput, sumDecimalStrings } from "@paypoq/shared";

export interface AllocationDraft {
  key: number;
  targetId: string;
  amount: string;
}

let sequence = 0;
export const newAllocation = (targetId = ""): AllocationDraft => ({ key: ++sequence, targetId, amount: "" });

/**
 * Validates a payment split exactly, without floats. With one row the row
 * always equals the payment (Web behaviour); with several rows they must add
 * up to the payment. The API re-validates the same rule.
 */
export function validateAllocations(amount: string, rows: readonly AllocationDraft[]) {
  const total = normalizeDecimalInput(amount);
  const amounts = rows.map((row) => (rows.length === 1 ? (total ?? "") : normalizeDecimalInput(row.amount) ?? ""));
  const rowErrors = rows.map((row, index) => ({
    target: !row.targetId ? "Tanlanishi shart." : null,
    amount: !isPositiveDecimalString(amounts[index] ?? "") ? "Summa musbat bo'lishi kerak." : null,
  }));
  const duplicate = new Set(rows.map((row) => row.targetId)).size !== rows.length;
  const sum = sumDecimalStrings(amounts.filter(Boolean));
  const mismatch = Boolean(total && sum !== null && compareDecimalStrings(sum, total) !== 0);
  return {
    rowErrors,
    amounts,
    sum,
    error: duplicate
      ? "Bitta hujjat ikki marta tanlangan."
      : mismatch
        ? "Taqsimot jami to'lov summasiga teng bo'lishi kerak."
        : null,
    valid:
      !duplicate &&
      !mismatch &&
      rows.length > 0 &&
      rowErrors.every((row) => !row.target && !row.amount),
  };
}
