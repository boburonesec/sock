import { isPositiveDecimalString, normalizeDecimalInput } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { adjustmentCopy, parseAdjustmentKind } from "@/features/finance/adjustments";
import { useAccess } from "@/lib/access/use-access";
import { useCreateAdjustment, usePayrollEmployeesQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, SelectField, TextField } from "@/shared/ui/controls";
import { AccessDenied, MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { useUiStore } from "@/stores/ui-store";

/** Creates an advance request, a bonus or a penalty (`?kind=`), as Web's adjustment drawers do. */
export default function NewAdjustmentRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} endpoint="financeCreateAdvance" title="Yangi yozuv">
      <NewAdjustment />
    </AreaGuard>
  );
}

function NewAdjustment() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const kind = parseAdjustmentKind(useLocalSearchParams<{ kind?: string }>().kind);
  const copy = adjustmentCopy[kind];
  const employeesQuery = usePayrollEmployeesQuery();
  const mutation = useCreateAdjustment();
  const [employeeId, setEmployeeId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const normalized = normalizeDecimalInput(amount);
  const errors = {
    employee: !employeeId ? "Xodim tanlanishi shart." : null,
    amount: !normalized || !isPositiveDecimalString(normalized) ? "Summa musbat bo'lishi kerak." : null,
    reason: !reason.trim() ? "Sabab kiritilishi shart." : null,
  };

  if (!access.can(copy.endpoint)) {
    return (
      <Screen backTo={routes.finance} title={copy.createLabel}>
        <AccessDenied reason="Bu amalni bajarish uchun ruxsatingiz yo'q." />
      </Screen>
    );
  }

  async function submit() {
    setShowErrors(true);
    mutation.reset();
    if (errors.employee || errors.amount || errors.reason || !normalized) return;
    try {
      const result = await mutation.submit({ kind, payload: { employeeId, amount: normalized, reason: reason.trim() } });
      if (!result) return;
      showFlash(copy.created);
      router.back();
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      footer={<Button label="Saqlash" loading={mutation.isPending} onPress={() => void submit()} />}
      title={copy.createLabel}
    >
      <QueryState queries={[employeesQuery]}>
        <SelectField
          emptyText="Faol xodim yo'q."
          error={showErrors ? errors.employee : null}
          label="Xodim"
          onChange={setEmployeeId}
          options={(employeesQuery.data ?? [])
            .filter((employee) => employee.status === "ACTIVE")
            .map((employee) => ({ value: employee.id, label: employee.name }))}
          required
          value={employeeId}
        />
        <TextField error={showErrors ? errors.amount : null} keyboardType="decimal-pad" label="Summa" onChangeText={setAmount} required value={amount} />
        <TextField error={showErrors ? errors.reason : null} label="Sabab" multiline onChangeText={setReason} required value={reason} />
        {mutation.error ? <MutationError error={mutation.error} /> : null}
      </QueryState>
    </Screen>
  );
}
