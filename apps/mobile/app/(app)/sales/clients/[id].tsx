import { entityStatusLabel, labelStatus, orderStatusLabel } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { orderStatusTone } from "@/features/sales/format";
import { LinkCodeCard } from "@/features/telegram/link-code-card";
import { useAccess } from "@/lib/access/use-access";
import {
  useArchiveClient,
  useClientDebtsQuery,
  useClientLinkToken,
  useClientsQuery,
  useOrdersQuery,
} from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function ClientDetailRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesClients} title="Mijoz">
      <ClientDetail />
    </AreaGuard>
  );
}

function ClientDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const clientsQuery = useClientsQuery();
  const debtsQuery = useClientDebtsQuery();
  const ordersQuery = useOrdersQuery();
  const archive = useArchiveClient();
  const linkToken = useClientLinkToken();
  const [token, setToken] = useState<Awaited<ReturnType<typeof linkToken.submit>>>(undefined);
  const [confirmArchive, setConfirmArchive] = useState(false);

  const client = (clientsQuery.data ?? []).find((item) => item.id === id);
  const debt = (debtsQuery.data ?? []).find((item) => item.client.id === id);
  const orders = (ordersQuery.data ?? []).filter((order) => order.client.id === id);
  const canWrite = access.can("salesUpdateClient");
  const isActive = client?.status === "ACTIVE";

  async function doArchive() {
    if (!client) return;
    try {
      const result = await archive.submit(client.id);
      if (!result) return;
      setConfirmArchive(false);
      showFlash(`${client.name} arxivlandi.`);
      router.back();
    } catch {
      // Error stays visible in the confirmation sheet.
    }
  }

  async function generateCode() {
    if (!client) return;
    try {
      setToken(await linkToken.submit(client.id));
    } catch {
      // Rendered by LinkCodeCard.
    }
  }

  return (
    <Screen
      backTo={routes.salesClients}
      eyebrow="Mijoz"
      footer={
        client && isActive && access.can("salesCreateOrder") ? (
          <Button
            icon="add-circle-outline"
            label="Yangi buyurtma"
            onPress={() =>
              router.push({ pathname: "/(app)/sales/orders/form", params: { clientId: client.id } })
            }
          />
        ) : undefined
      }
      onRefresh={() => {
        void clientsQuery.refetch();
        void debtsQuery.refetch();
        void ordersQuery.refetch();
      }}
      refreshing={clientsQuery.isRefetching}
      title={client?.name ?? "Mijoz"}
    >
      <QueryState queries={[clientsQuery, debtsQuery, ordersQuery]}>
        {!client ? (
          <EmptyState description="Mijoz topilmadi yoki ro'yxat yangilangan." title="Mijoz topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge
                label={labelStatus(entityStatusLabel, client.status)}
                tone={isActive ? "success" : "warning"}
              />
              <KeyValueList
                items={[
                  { label: "Telefon", value: client.phone ?? "—" },
                  { label: "Manzil", value: client.address ?? "—" },
                  { label: "Izoh", value: client.notes ?? "—" },
                ]}
              />
            </Card>

            <Section description="Qiymatlar tizim tomonidan hisoblanadi." title="Hisob-kitob">
              <Card>
                <KeyValueList
                  items={[
                    { label: "Buyurtmalar jami", value: formatAmount(debt?.totalOrders ?? "0") },
                    { label: "To'langan", value: formatAmount(debt?.totalPaid ?? "0") },
                    { label: "Qarz", value: formatAmount(debt?.debt ?? "0") },
                  ]}
                />
              </Card>
              {isActive && access.can("salesCreatePayment") ? (
                <Button
                  icon="cash-outline"
                  label="To'lov qabul qilish"
                  onPress={() =>
                    router.push({ pathname: "/(app)/sales/payments/new", params: { clientId: client.id } })
                  }
                  variant="secondary"
                />
              ) : null}
            </Section>

            <Section title={`Buyurtmalar (${orders.length})`}>
              {orders.length === 0 ? (
                <EmptyState description="Bu mijozda hali buyurtma yo'q." title="Buyurtma yo'q" />
              ) : null}
              {orders.map((order) => (
                <ListRow
                  badge={
                    <Badge
                      label={labelStatus(orderStatusLabel, order.status)}
                      tone={orderStatusTone[order.status] ?? "info"}
                    />
                  }
                  key={order.id}
                  onPress={() => router.push({ pathname: "/(app)/sales/orders/[id]", params: { id: order.id } })}
                  subtitle={formatDate(order.createdAt)}
                  title={order.orderNumber}
                  value={formatAmount(order.totalAmount)}
                />
              ))}
            </Section>

            {canWrite && isActive ? (
              <Section title="Telegram">
                <LinkCodeCard
                  description="Mijoz Telegram botga ulanib, o'z buyurtma va qarzlarini ko'rishi uchun bir martalik kod."
                  error={linkToken.error}
                  onGenerate={() => void generateCode()}
                  pending={linkToken.isPending}
                  token={token}
                />
              </Section>
            ) : null}

            {canWrite && isActive ? (
              <Section title="Boshqarish">
                <Button
                  icon="create-outline"
                  label="Tahrirlash"
                  onPress={() => router.push({ pathname: "/(app)/sales/clients/form", params: { id: client.id } })}
                  variant="secondary"
                />
                <Button
                  icon="archive-outline"
                  label="Arxivlash"
                  onPress={() => {
                    archive.reset();
                    setConfirmArchive(true);
                  }}
                  variant="danger"
                />
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, arxivlash"
        description={`${client?.name ?? ""} arxivlanadi. Arxivlangan mijozga yangi buyurtma yoki to'lov kiritilmaydi; tarix saqlanadi.`}
        destructive
        error={archive.error}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => void doArchive()}
        pending={archive.isPending}
        title="Mijozni arxivlaysizmi?"
        visible={confirmArchive}
      />
    </Screen>
  );
}
