import { isOrderDeliverable, isPositiveDecimalString, normalizeDecimalInput } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { optionalText } from "@/features/sales/format";
import { useDeliverOrder, useOrdersQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, TextField } from "@/shared/ui/controls";
import { Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function DeliverOrderRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesOrders} endpoint="salesDeliverOrder" title="Yetkazildi qilish">
      <DeliverOrder />
    </AreaGuard>
  );
}

function DeliverOrder() {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const ordersQuery = useOrdersQuery();
  const mutation = useDeliverOrder();
  const [cost, setCost] = useState("");
  const [costNote, setCostNote] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const order = (ordersQuery.data ?? []).find((item) => item.id === id);
  const normalizedCost = cost.trim() ? normalizeDecimalInput(cost) : null;
  const costError =
    cost.trim() && (normalizedCost === null || !isPositiveDecimalString(normalizedCost))
      ? "Logistika summasi musbat bo'lishi kerak."
      : null;

  async function submit() {
    if (!order) return;
    try {
      const result = await mutation.submit({
        orderId: order.id,
        payload: { deliveryCost: normalizedCost, deliveryCostNote: optionalText(costNote) },
      });
      if (!result) return;
      setConfirming(false);
      showFlash(`${order.orderNumber} yetkazildi.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.salesOrders}
      eyebrow="Savdo"
      footer={
        order && isOrderDeliverable(order.status) ? (
          <Button
            label="Tekshirish va yetkazish"
            onPress={() => {
              setShowErrors(true);
              mutation.reset();
              if (!costError) setConfirming(true);
            }}
          />
        ) : undefined
      }
      title="Yetkazildi qilish"
    >
      <QueryState queries={[ordersQuery]}>
        {!order ? (
          <EmptyState description="Buyurtma topilmadi." title="Topilmadi" />
        ) : !isOrderDeliverable(order.status) ? (
          <Banner message="Bu buyurtmani hozirgi holatida yetkazib bo'lmaydi." tone="warning" />
        ) : (
          <>
            <Card tone="accent">
              <KeyValueList
                items={[
                  { label: "Buyurtma", value: order.orderNumber },
                  { label: "Mijoz", value: order.client.name },
                  { label: "Summa", value: formatAmount(order.totalAmount) },
                ]}
              />
            </Card>
            <Banner
              message="Mahsulot «Tayyor mahsulot» zonasidan chiqadi. Mijoz to'lovi shart emas — qarz alohida yuritiladi."
              tone="warning"
            />
            <TextField
              error={showErrors ? costError : null}
              hint="Fabrika xarajati (Transport) sifatida yoziladi, mijoz qarziga qo'shilmaydi."
              keyboardType="decimal-pad"
              label="Logistika / kuryer chiqimi (ixtiyoriy)"
              onChangeText={setCost}
              placeholder="Masalan: 50000"
              value={cost}
            />
            <TextField label="Chiqim izohi" multiline onChangeText={setCostNote} value={costNote} />
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, yetkazildi"
        description={`${order?.orderNumber ?? ""} «yetkazilgan» holatiga o'tadi va tayyor mahsulot ombordan chiqariladi.${normalizedCost ? `\nLogistika chiqimi: ${formatAmount(normalizedCost)}` : ""}`}
        error={mutation.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        pending={mutation.isPending}
        title="Yetkazishni tasdiqlaysizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
