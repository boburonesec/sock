import { normalizeDecimalInput } from "@paypoq/shared";

import { Button, SelectField, TextField, type SelectOption } from "@/shared/ui/controls";
import { Banner } from "@/shared/ui/feedback";
import { Card, Section } from "@/shared/ui/lists";
import { formatAmount } from "@/shared/utils/format";

import { type AllocationDraft, newAllocation, validateAllocations } from "./allocations";

export { type AllocationDraft, newAllocation, validateAllocations };

export function AllocationEditor({
  title,
  targetLabel,
  rows,
  options,
  total,
  showErrors,
  onChange,
}: {
  title: string;
  targetLabel: string;
  rows: AllocationDraft[];
  options: SelectOption[];
  total: string;
  showErrors: boolean;
  onChange: (rows: AllocationDraft[]) => void;
}) {
  const validation = validateAllocations(total, rows);
  const update = (key: number, patch: Partial<AllocationDraft>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  return (
    <Section
      description={
        rows.length === 1
          ? "To'lov to'liq tanlangan hujjatga yoziladi."
          : `Taqsimlangan: ${formatAmount(validation.sum ?? "0")} / ${formatAmount(normalizeDecimalInput(total) ?? "0")}`
      }
      title={title}
    >
      {options.length === 0 ? (
        <Banner message="Bu kontragentda to'lov qabul qiladigan hujjat yo'q." tone="warning" />
      ) : null}
      {rows.map((row, index) => (
        <Card key={row.key}>
          <SelectField
            error={showErrors ? validation.rowErrors[index]?.target : null}
            label={targetLabel}
            onChange={(targetId) => update(row.key, { targetId })}
            options={options}
            required
            value={row.targetId}
          />
          {rows.length > 1 ? (
            <TextField
              error={showErrors ? validation.rowErrors[index]?.amount : null}
              keyboardType="decimal-pad"
              label="Summa"
              onChangeText={(amount) => update(row.key, { amount })}
              required
              value={row.amount}
            />
          ) : null}
          {rows.length > 1 ? (
            <Button
              icon="trash-outline"
              label="Olib tashlash"
              onPress={() => onChange(rows.filter((entry) => entry.key !== row.key))}
              variant="danger"
            />
          ) : null}
        </Card>
      ))}
      {showErrors && validation.error ? <Banner message={validation.error} tone="error" /> : null}
      {options.length > rows.length ? (
        <Button icon="add-outline" label="Yana hujjatga bo'lish" onPress={() => onChange([...rows, newAllocation()])} variant="secondary" />
      ) : null}
    </Section>
  );
}
