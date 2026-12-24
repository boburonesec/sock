import {
  PAYMENT_METHODS,
  isPositiveDecimalString,
  labelStatus,
  normalizeDecimalInput,
  paymentMethodLabel,
  paymentStatusLabel,
  type PaymentMethod,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";

import { AllocationEditor, newAllocation, validateAllocations, type AllocationDraft } from "@/features/finance/allocation-editor";
import { optionalText, parseIsoDateInput } from "@/features/sales/format";
import { useCreateSupplierPayment, useSupplierDebtsQuery, useSupplierPurchasesQuery, useSuppliersQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, Segmented, SelectField, TextField } from "@/shared/ui/controls";
import { Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { formatAmount } from "@/shared/utils/format";
import { createUuidV4Key, resolveAttemptKey, type AttemptKey } from "@/shared/utils/idempotency";
import { useUiStore } from "@/stores/ui-store";

export default function NewSupplierPaymentRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeSuppliers} endpoint="supplierCreatePayment" title="To'lov kiritish">
      <NewSupplierPayment />
    </AreaGuard>
  );
}

function NewSupplierPayment() {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const suppliersQuery = useSuppliersQuery();
  const purchasesQuery = useSupplierPurchasesQuery();
  const debtsQuery = useSupplierDebtsQuery();
  const mutation = useCreateSupplierPayment();
  const attempt = useRef<AttemptKey | null>(null);
  const [supplierId, setSupplierId] = useState(params.supplierId ?? "");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [paymentDate, setPaymentDate] = useState("");
  const [note, setNote] = useState("");
  const [allocations, setAllocations] = useState<AllocationDraft[]>([newAllocation()]);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const supplierOptions = (suppliersQuery.data ?? [])
    .filter((supplier) => supplier.status === "ACTIVE")
    .map((supplier) => ({ value: supplier.id, label: supplier.name }));
  const purchaseOptions = (purchasesQuery.data ?? [])
    .filter((purchase) => purchase.supplier.id === supplierId && !purchase.cancelledAt && purchase.paymentStatus !== "PAID")
    .map((purchase) => ({
      value: purchase.id,
      label: `${purchase.purchaseNumber} · ${formatAmount(purchase.totalAmount)}`,
      description: labelStatus(paymentStatusLabel, purchase.paymentStatus),
    }));
  const debt = (debtsQuery.data ?? []).find((item) => item.supplier.id === supplierId);
  const normalizedAmount = normalizeDecimalInput(amount);
  const allocation = validateAllocations(amount, allocations);
  const errors = {
    supplier: !supplierId ? "Yetkazib beruvchi tanlanishi shart." : null,
    amount: !normalizedAmount || !isPositiveDecimalString(normalizedAmount) ? "Summa musbat bo'lishi kerak." : null,
    date: paymentDate.trim() && !parseIsoDateInput(paymentDate) ? "Sana YYYY-MM-DD formatida bo'lishi kerak." : null,
  };
  const payload = normalizedAmount
    ? {
        supplierId,
        amount: normalizedAmount,
        method,
        paymentDate: parseIsoDateInput(paymentDate),
        note: optionalText(note),
        allocations: allocations.map((row, index) => ({ purchaseId: row.targetId, amount: allocation.amounts[index] ?? "" })),
      }
    : null;

  async function submit() {
    if (!payload) return;
    // A retried identical submission reuses its key, so a timed-out request
    // that reached the API is not recorded twice; any edit mints a new key.
    attempt.current = resolveAttemptKey(attempt.current, JSON.stringify(payload), () => createUuidV4Key());
    try {
      const result = await mutation.submit({ payload, idempotencyKey: attempt.current.key });
      if (!result) return;
      attempt.current = null;
      setConfirming(false);
      showFlash(`${formatAmount(result.amount)} to'lov kiritildi.`);
      router.back();
    } catch {
      // Shown in the sheet; the key is kept for a retry of the same payment.
    }
  }

  return (
    <Screen
      backTo={routes.financeSuppliers}
      eyebrow="Moliya"
      footer={
        <Button
          label="Tekshirish va saqlash"
          onPress={() => {
            setShowErrors(true);
            mutation.reset();
            if (!errors.supplier && !errors.amount && !errors.date && allocation.valid) setConfirming(true);
          }}
        />
      }
      subtitle="To'lov xaridlarga taqsimlanadi va yetkazib beruvchi qarzini kamaytiradi."
      title="To'lov kiritish"
    >
      <QueryState queries={[suppliersQuery, purchasesQuery, debtsQuery]}>
        <SelectField
          emptyText="Faol yetkazib beruvchi yo'q."
          error={showErrors ? errors.supplier : null}
          label="Yetkazib beruvchi"
          onChange={(value) => {
            setSupplierId(value);
            setAllocations([newAllocation()]);
          }}
          options={supplierOptions}
          required
          value={supplierId}
        />
        {debt ? <Banner message={`Joriy qarz: ${formatAmount(debt.debt)}`} tone="info" /> : null}
        <TextField error={showErrors ? errors.amount : null} keyboardType="decimal-pad" label="Summa" onChangeText={setAmount} required value={amount} />
        <Segmented
          label="To'lov usuli"
          onChange={setMethod}
          options={PAYMENT_METHODS.map((value) => ({ value, label: paymentMethodLabel[value] }))}
          value={method}
        />
        <TextField
          error={showErrors ? errors.date : null}
          hint="Bo'sh qoldirilsa bugungi sana yoziladi."
          keyboardType="numbers-and-punctuation"
          label="To'lov sanasi"
          onChangeText={setPaymentDate}
          placeholder="YYYY-MM-DD"
          value={paymentDate}
        />
        {supplierId ? (
          <AllocationEditor
            onChange={setAllocations}
            options={purchaseOptions}
            rows={allocations}
            showErrors={showErrors}
            targetLabel="Xarid"
            title="Xaridlarga taqsimot"
            total={amount}
          />
        ) : null}
        <TextField label="Izoh" multiline onChangeText={setNote} value={note} />
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, saqlash"
        description={`${supplierOptions.find((option) => option.value === supplierId)?.label ?? ""}\n${formatAmount(normalizedAmount ?? "")} · ${paymentMethodLabel[method]} · ${parseIsoDateInput(paymentDate) ?? "bugun"}\nTo'lov o'chirilmaydi; xato bo'lsa tuzatish so'rovi yuboriladi.`}
        error={mutation.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        pending={mutation.isPending}
        title="To'lovni saqlaysizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
