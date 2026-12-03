import {
  PAYMENT_METHODS,
  compareDecimalStrings,
  getPayrollPeriodActions,
  isPositiveDecimalString,
  normalizeDecimalInput,
  paymentMethodLabel,
  type PaymentMethod,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { optionalText, parseIsoDateInput } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { usePayPayroll, usePayrollItemsQuery, usePayrollPeriodsQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, Segmented, SelectField, TextField } from "@/shared/ui/controls";
import { Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatMonth } from "@/shared/utils/format";
import { useAuthStore } from "@/stores/auth-store";
import { useUiStore } from "@/stores/ui-store";

export default function PayrollPaymentRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financePayroll} endpoint="financePayPayroll" title="Ish haqi to'lovi">
      <PayrollPayment />
    </AreaGuard>
  );
}

function PayrollPayment() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const factoryName = useAuthStore(
    (state) => state.accessibleFactories.find((factory) => factory.id === state.activeFactoryId)?.name ?? "",
  );
  const { periodId } = useLocalSearchParams<{ periodId: string }>();
  const periodsQuery = usePayrollPeriodsQuery();
  const itemsQuery = usePayrollItemsQuery(periodId ?? "");
  const mutation = usePayPayroll();
  const [itemId, setItemId] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [paidAt, setPaidAt] = useState("");
  const [note, setNote] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const period = (periodsQuery.data ?? []).find((item) => item.id === periodId);
  const items = itemsQuery.data ?? [];
  const payable = items.filter((item) => compareDecimalStrings(item.remainingAmount, "0") === 1);
  const selected = payable.find((item) => item.id === itemId);
  const canPay = period
    ? getPayrollPeriodActions(period, items, { canApprovePayroll: false, canRecordPayment: access.can("financePayPayroll") }).pay
    : false;
  const normalized = normalizeDecimalInput(amount);
  const errors = {
    item: !selected ? "Xodim tanlanishi shart." : null,
    amount:
      !normalized || !isPositiveDecimalString(normalized)
        ? "Summa musbat bo'lishi kerak."
        : selected && compareDecimalStrings(normalized, selected.remainingAmount) === 1
          ? `To'lov ${formatAmount(selected.remainingAmount)} qoldiqdan oshmasligi kerak.`
          : null,
    date: paidAt.trim() && !parseIsoDateInput(paidAt) ? "Sana YYYY-MM-DD formatida bo'lishi kerak." : null,
  };

  async function submit() {
    if (!period || !selected || !normalized) return;
    try {
      const result = await mutation.submit({
        periodId: period.id,
        payload: {
          payrollItemId: selected.id,
          amount: normalized,
          method,
          ...(parseIsoDateInput(paidAt) ? { paidAt: parseIsoDateInput(paidAt) ?? undefined } : {}),
          ...(optionalText(note) ? { note: optionalText(note) ?? undefined } : {}),
        },
      });
      if (!result) return;
      setConfirming(false);
      showFlash(`${selected.employee.name}: ${formatAmount(result.amount)} to'landi.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.financePayroll}
      eyebrow="Ish haqi"
      footer={
        canPay ? (
          <Button
            label="Tekshirish va to'lash"
            onPress={() => {
              setShowErrors(true);
              mutation.reset();
              if (!errors.item && !errors.amount && !errors.date) setConfirming(true);
            }}
          />
        ) : undefined
      }
      title="To'lov kiritish"
    >
      <QueryState queries={[periodsQuery, itemsQuery]}>
        {!period ? (
          <EmptyState description="Davr topilmadi." title="Topilmadi" />
        ) : !canPay ? (
          <Banner message="Bu davrga hozir to'lov kiritib bo'lmaydi: joriy hisob tasdiqlanmagan yoki qoldiq yo'q." tone="warning" />
        ) : (
          <>
            <SelectField
              error={showErrors ? errors.item : null}
              label="Xodim"
              onChange={(value) => {
                setItemId(value);
                setAmount(payable.find((item) => item.id === value)?.remainingAmount ?? "");
              }}
              options={payable.map((item) => ({
                value: item.id,
                label: item.employee.name,
                description: `Qoldiq ${formatAmount(item.remainingAmount)}`,
              }))}
              required
              value={itemId}
            />
            {selected ? (
              <Card>
                <KeyValueList
                  items={[
                    { label: "Hisoblangan", value: formatAmount(selected.finalAmount) },
                    { label: "Oldin to'langan", value: formatAmount(selected.paidAmount) },
                    { label: "Qoldiq", value: formatAmount(selected.remainingAmount) },
                  ]}
                />
              </Card>
            ) : null}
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
              onChangeText={setPaidAt}
              placeholder="YYYY-MM-DD"
              value={paidAt}
            />
            <TextField label="Izoh" multiline onChangeText={setNote} value={note} />
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, to'lash"
        description={
          selected && period
            ? `${factoryName} · ${formatMonth(period.month)} · ${selected.employee.name}\nHisoblangan: ${formatAmount(selected.finalAmount)} · oldin to'langan: ${formatAmount(selected.paidAmount)} · qoldiq: ${formatAmount(selected.remainingAmount)}\nHozirgi to'lov: ${formatAmount(normalized ?? "")} · ${paymentMethodLabel[method]} · ${parseIsoDateInput(paidAt) ?? "bugun"}`
            : ""
        }
        error={mutation.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        pending={mutation.isPending}
        title="Ish haqi to'lovini kiritasizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
