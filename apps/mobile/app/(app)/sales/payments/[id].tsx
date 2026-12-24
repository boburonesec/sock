import { labelStatus, paymentMethodLabel } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { useAccess } from "@/lib/access/use-access";
import { useReverseClientPayment, useSalesPaymentsQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, TextField } from "@/shared/ui/controls";
import { Badge, Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate, formatDateTime } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function PaymentDetailRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesPayments} title="To'lov">
      <PaymentDetail />
    </AreaGuard>
  );
}

function PaymentDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const paymentsQuery = useSalesPaymentsQuery();
  const reverse = useReverseClientPayment();
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const payment = (paymentsQuery.data ?? []).find((item) => item.id === id);
  const canReverse = Boolean(payment && !payment.reversedAt && access.can("salesReversePayment"));
  const reasonError = !reason.trim() ? "Bekor qilish sababi kiritilishi shart." : null;

  async function submit() {
    if (!payment) return;
    try {
      const result = await reverse.submit({ paymentId: payment.id, reason: reason.trim() });
      if (!result) return;
      setConfirming(false);
      showFlash("To'lov bekor qilindi, mijoz qarzi qayta hisoblandi.");
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.salesPayments}
      eyebrow="Mijoz to'lovi"
      footer={
        canReverse ? (
          <Button
            icon="arrow-undo-outline"
            label="To'lovni bekor qilish"
            onPress={() => {
              setShowErrors(true);
              reverse.reset();
              if (!reasonError) setConfirming(true);
            }}
            variant="danger"
          />
        ) : undefined
      }
      onRefresh={() => void paymentsQuery.refetch()}
      refreshing={paymentsQuery.isRefetching}
      title={payment ? formatAmount(payment.amount) : "To'lov"}
    >
      <QueryState queries={[paymentsQuery]}>
        {!payment ? (
          <EmptyState description="To'lov topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              {payment.reversedAt ? <Badge label="Bekor qilingan" tone="error" /> : <Badge label="Faol" tone="success" />}
              <KeyValueList
                items={[
                  { label: "Mijoz", value: payment.client.name },
                  { label: "Summa", value: formatAmount(payment.amount) },
                  { label: "Usul", value: labelStatus(paymentMethodLabel, payment.method) },
                  { label: "Sana", value: formatDate(payment.paymentDate) },
                  { label: "Qabul qilgan", value: payment.recordedBy?.name ?? "—" },
                  { label: "Izoh", value: payment.note ?? "—" },
                ]}
              />
            </Card>

            {payment.reversedAt ? (
              <Banner
                message={`${formatDateTime(payment.reversedAt)} · ${payment.reversedBy?.name ?? "—"}\nSabab: ${payment.reversalReason ?? "—"}`}
                title="Bekor qilingan"
                tone="warning"
              />
            ) : null}

            <Section title="Buyurtmalarga taqsimot">
              {payment.allocations.map((allocation) => (
                <ListRow
                  key={allocation.id}
                  onPress={() =>
                    router.push({ pathname: "/(app)/sales/orders/[id]", params: { id: allocation.order.id } })
                  }
                  title={allocation.order.orderNumber}
                  value={formatAmount(allocation.amount)}
                />
              ))}
            </Section>

            {canReverse ? (
              <Section
                description="Bekor qilingan to'lov o'chirilmaydi: tarixda qoladi va qarz qayta hisoblanadi."
                title="Bekor qilish"
              >
                <TextField
                  error={showErrors ? reasonError : null}
                  label="Sabab"
                  multiline
                  onChangeText={setReason}
                  placeholder="Masalan: summa noto'g'ri kiritilgan"
                  required
                  value={reason}
                />
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, bekor qilish"
        description={`${payment ? formatAmount(payment.amount) : ""} to'lov bekor qilinadi. Bu amalni ortga qaytarib bo'lmaydi.\nSabab: ${reason.trim()}`}
        destructive
        error={reverse.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        pending={reverse.isPending}
        title="To'lovni bekor qilasizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
