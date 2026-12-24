import {
  formatVariantLabel,
  isOrderDeliverable,
  isOrderEditable,
  isOrderReturnable,
  labelStatus,
  orderStatusLabel,
  paymentStatusLabel,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { orderStatusTone, paymentStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useCancelOrder, useOrdersQuery, useReturnDelivery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function OrderDetailRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesOrders} title="Buyurtma">
      <OrderDetail />
    </AreaGuard>
  );
}

type PendingAction = "cancel" | "return" | null;

function OrderDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const ordersQuery = useOrdersQuery();
  const cancel = useCancelOrder();
  const returnDelivery = useReturnDelivery();
  const [pending, setPending] = useState<PendingAction>(null);
  // The API has no single-order endpoint; Web reads from the same list.
  const order = (ordersQuery.data ?? []).find((item) => item.id === id);
  const canWrite = access.can("salesUpdateOrder");
  const active = pending === "cancel" ? cancel : returnDelivery;

  async function confirm() {
    if (!order || !pending) return;
    try {
      const result = pending === "cancel" ? await cancel.submit(order.id) : await returnDelivery.submit(order.id);
      if (!result) return;
      showFlash(pending === "cancel" ? "Buyurtma bekor qilindi." : "Yetkazuv qaytarildi, mahsulot omborga qaytdi.");
      setPending(null);
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.salesOrders}
      eyebrow="Buyurtma"
      footer={
        order && canWrite && isOrderDeliverable(order.status) ? (
          <Button
            icon="car-outline"
            label="Yetkazildi qilish"
            onPress={() => router.push({ pathname: "/(app)/sales/orders/deliver", params: { id: order.id } })}
          />
        ) : undefined
      }
      onRefresh={() => void ordersQuery.refetch()}
      refreshing={ordersQuery.isRefetching}
      subtitle={order ? `${order.client.name} · ${formatDate(order.createdAt)}` : undefined}
      title={order?.orderNumber ?? "Buyurtma"}
    >
      <QueryState queries={[ordersQuery]}>
        {!order ? (
          <EmptyState description="Buyurtma ro'yxatda topilmadi. Yangilab ko'ring." title="Buyurtma topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(orderStatusLabel, order.status)} tone={orderStatusTone[order.status] ?? "info"} />
              <Badge
                label={labelStatus(paymentStatusLabel, order.paymentStatus)}
                tone={paymentStatusTone[order.paymentStatus] ?? "info"}
              />
              <KeyValueList
                items={[
                  { label: "Mijoz", value: order.client.name },
                  { label: "Jami summa", value: formatAmount(order.totalAmount) },
                  { label: "Muddat", value: order.deadline ? formatDate(order.deadline) : "—" },
                  { label: "Yaratgan", value: order.createdBy?.name ?? "—" },
                ]}
              />
            </Card>

            {isOrderDeliverable(order.status) ? (
              <Banner
                message="Yetkazish mijoz to'loviga bog'liq emas. Tayyor mahsulot ombori yetarli bo'lsa yetkazish mumkin."
                tone="success"
              />
            ) : null}
            {!isOrderDeliverable(order.status) && !["DELIVERED", "CANCELLED"].includes(order.status) ? (
              <Banner
                message={`Bu holatda yetkazish mumkin emas (${labelStatus(orderStatusLabel, order.status)}).`}
                tone="warning"
              />
            ) : null}

            <Section title={`Mahsulotlar (${order.items.length})`}>
              {order.items.map((item) => (
                <ListRow
                  key={item.id}
                  meta={`${item.quantity} dona × ${formatAmount(item.unitPrice)}`}
                  title={formatVariantLabel(item.productVariant)}
                  value={formatAmount(item.totalPrice)}
                />
              ))}
            </Section>

            {canWrite && (isOrderEditable(order.status) || isOrderReturnable(order.status)) ? (
              <Section title="Amallar">
                {isOrderEditable(order.status) ? (
                  <>
                    <Button
                      icon="create-outline"
                      label="Tahrirlash"
                      onPress={() => router.push({ pathname: "/(app)/sales/orders/form", params: { id: order.id } })}
                      variant="secondary"
                    />
                    <Button
                      icon="close-circle-outline"
                      label="Bekor qilish"
                      onPress={() => {
                        cancel.reset();
                        setPending("cancel");
                      }}
                      variant="danger"
                    />
                  </>
                ) : null}
                {isOrderReturnable(order.status) ? (
                  <Button
                    icon="return-down-back-outline"
                    label="Yetkazuvni qaytarish"
                    onPress={() => {
                      returnDelivery.reset();
                      setPending("return");
                    }}
                    variant="danger"
                  />
                ) : null}
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel={pending === "cancel" ? "Ha, bekor qilish" : "Ha, qaytarish"}
        description={
          pending === "cancel"
            ? `${order?.orderNumber ?? ""} bekor qilinadi. Bekor qilingan buyurtmani qayta tiklab bo'lmaydi.`
            : `${order?.orderNumber ?? ""} yetkazuvi qaytariladi: mahsulot tayyor mahsulot omboriga qaytadi va buyurtma yana yetkazilishi mumkin bo'ladi.`
        }
        destructive
        error={active.error}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
        pending={active.isPending}
        title={pending === "cancel" ? "Buyurtmani bekor qilasizmi?" : "Yetkazuvni qaytarasizmi?"}
        visible={pending !== null}
      />
    </Screen>
  );
}
