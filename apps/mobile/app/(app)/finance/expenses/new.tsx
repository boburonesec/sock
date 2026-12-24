import { isPositiveDecimalString, normalizeDecimalInput } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

import { useCreateExpense, useExpenseCategoriesQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, SelectField, TextField } from "@/shared/ui/controls";
import { MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { useUiStore } from "@/stores/ui-store";

export default function NewExpenseRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeExpenses} endpoint="financeCreateExpense" title="Xarajat so'rovi">
      <NewExpense />
    </AreaGuard>
  );
}

function NewExpense() {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const categoriesQuery = useExpenseCategoriesQuery();
  const mutation = useCreateExpense();
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const normalized = normalizeDecimalInput(amount);
  const errors = {
    category: !categoryId ? "Kategoriya tanlanishi shart." : null,
    amount: !normalized || !isPositiveDecimalString(normalized) ? "Summa musbat bo'lishi kerak." : null,
    reason: !reason.trim() ? "Sabab kiritilishi shart." : null,
  };

  async function submit() {
    setShowErrors(true);
    mutation.reset();
    if (errors.category || errors.amount || errors.reason || !normalized) return;
    try {
      const result = await mutation.submit({ categoryId, amount: normalized, reason: reason.trim() });
      if (!result) return;
      showFlash("Xarajat so'rovi yuborildi. Tasdiqlashni boshqa mas'ul bajaradi.");
      router.back();
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.financeExpenses}
      eyebrow="Moliya"
      footer={<Button label="So'rov yuborish" loading={mutation.isPending} onPress={() => void submit()} />}
      title="Xarajat so'rovi"
    >
      <QueryState queries={[categoriesQuery]}>
        <SelectField
          emptyText="Xarajat kategoriyasi yo'q. Web Sozlamalarda qo'shing."
          error={showErrors ? errors.category : null}
          label="Kategoriya"
          onChange={setCategoryId}
          options={(categoriesQuery.data ?? []).map((category) => ({ value: category.id, label: category.name }))}
          required
          value={categoryId}
        />
        <TextField error={showErrors ? errors.amount : null} keyboardType="decimal-pad" label="Summa" onChangeText={setAmount} required value={amount} />
        <TextField error={showErrors ? errors.reason : null} label="Sabab" multiline onChangeText={setReason} required value={reason} />
        {mutation.error ? <MutationError error={mutation.error} /> : null}
      </QueryState>
    </Screen>
  );
}
