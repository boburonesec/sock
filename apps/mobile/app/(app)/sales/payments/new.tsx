import {
  PAYMENT_METHODS,
  isOrderPayable,
  isPositiveDecimalString,
  labelStatus,
  normalizeDecimalInput,
  paymentMethodLabel,
  paymentStatusLabel,
  type PaymentMethod,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { AllocationEditor, newAllocation, validateAllocations, type AllocationDraft } from "@/features/finance/allocation-editor";
import { optionalText, parseIsoDateInput } from "@/features/sales/format";
import { useClientDebtsQuery, useClientsQuery, useCreateClientPayment, useOrdersQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, Segmented, SelectField, TextField } from "@/shared/ui/controls";
import { Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { formatAmount } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function NewPaymentRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesPayments} endpoint="salesCreatePayment" title="To'lov qabul qilish">
      <NewPayment />
    </AreaGuard>
  );
}

function NewPayment() {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const params = useLocalSearchParams<{ clientId?: string }>();
  const clientsQuery = useClientsQuery();
  const ordersQuery = useOrdersQuery();
  const debtsQuery = useClientDebtsQuery();
  const mutation = useCreateClientPayment();
  const [clientId, setClientId] = useState(params.clientId ?? "");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [paymentDate, setPaymentDate] = useState("");
  const [note, setNote] = useState("");
  const [allocations, setAllocations] = useState<AllocationDraft[]>([newAllocation()]);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const clientOptions = (clientsQuery.data ?? [])
    .filter((client) => client.status === "ACTIVE")
    .map((client) => ({ value: client.id, label: client.name }));
  const orderOptions = (ordersQuery.data ?? [])
    .filter((order) => order.client.id === clientId && isOrderPayable(order.status))
    .map((order) => ({
      value: order.id,
      label: `${order.orderNumber} · ${formatAmount(order.totalAmount)}`,
      description: labelStatus(paymentStatusLabel, order.paymentStatus),
    }));
  const debt = (debtsQuery.data ?? []).find((item) => item.client.id === clientId);
  const normalizedAmount = normalizeDecimalInput(amount);
  const allocation = validateAllocations(amount, allocations);
  const errors = {
    client: !clientId ? "Mijoz tanlanishi shart." : null,
    amount: !normalizedAmount || !isPositiveDecimalString(normalizedAmount) ? "To'lov summasi musbat bo'lishi kerak." : null,
    date: paymentDate.trim() && !parseIsoDateInput(paymentDate) ? "Sana YYYY-MM-DD formatida bo'lishi kerak." : null,
  };

  function review() {
    setShowErrors(true);
    mutation.reset();
    if (!errors.client && !errors.amount && !errors.date && allocation.valid) setConfirming(true);
  }

  async function submit() {
    if (!normalizedAmount) return;
    try {
      const result = await mutation.submit({
        clientId,
        amount: normalizedAmount,
        method,
        paymentDate: parseIsoDateInput(paymentDate),
        note: optionalText(note),
        allocations: allocations.map((row, index) => ({ orderId: row.targetId, amount: allocation.amounts[index] ?? "" })),
      });
      if (!result) return;
      setConfirming(false);
      showFlash(`${formatAmount(result.amount)} to'lov qabul qilindi.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.salesPayments}
      eyebrow="Savdo"
      footer={<Button label="Tekshirish va saqlash" onPress={review} />}
      subtitle="To'lov tanlangan buyurtmalarga taqsimlanadi; qarz tizimda qayta hisoblanadi."
      title="To'lov qabul qilish"
    >
      <QueryState queries={[clientsQuery, ordersQuery, debtsQuery]}>
        <SelectField
          emptyText="Faol mijoz yo'q."
          error={showErrors ? errors.client : null}
          label="Mijoz"
          onChange={(value) => {
            setClientId(value);
            setAllocations([newAllocation()]);
          }}
          options={clientOptions}
          required
          value={clientId}
        />
        {debt ? <Banner message={`Joriy qarz: ${formatAmount(debt.debt)}`} tone="info" /> : null}
        <TextField
          error={showErrors ? errors.amount : null}
          keyboardType="decimal-pad"
          label="To'lov summasi"
          onChangeText={setAmount}
          required
          value={amount}
        />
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
        {clientId ? (
          <AllocationEditor
            onChange={setAllocations}
            options={orderOptions}
            rows={allocations}
            showErrors={showErrors}
            targetLabel="Buyurtma"
            title="Buyurtmalarga taqsimot"
            total={amount}
          />
        ) : null}
        <TextField label="Izoh" multiline onChangeText={setNote} value={note} />
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, saqlash"
        description={`${clientOptions.find((option) => option.value === clientId)?.label ?? ""}\n${formatAmount(normalizedAmount ?? "")} · ${paymentMethodLabel[method]}\n${allocations
          .map((row, index) => `${orderOptions.find((option) => option.value === row.targetId)?.label.split(" · ")[0] ?? ""}: ${formatAmount(allocation.amounts[index] ?? "")}`)
          .join("\n")}`}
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
