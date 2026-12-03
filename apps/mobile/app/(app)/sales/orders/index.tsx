import { labelStatus, orderStatusLabel, paymentStatusLabel } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";

import { orderStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useOrdersQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, SelectField } from "@/shared/ui/controls";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";

export default function OrdersRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.sales} title="Buyurtmalar">
      <Orders />
    </AreaGuard>
  );
}

function Orders() {
  const router = useRouter();
  const access = useAccess();
  const ordersQuery = useOrdersQuery();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const all = useMemo(() => ordersQuery.data ?? [], [ordersQuery.data]);
  const statusOptions = Array.from(new Set(all.map((order) => order.status))).map((value) => ({
    value,
    label: labelStatus(orderStatusLabel, value),
  }));
  const term = search.trim().toLowerCase();
  const orders = all.filter(
    (order) =>
      (!status || order.status === status) &&
      (!term || `${order.orderNumber} ${order.client.name}`.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.sales}
      eyebrow="Savdo"
      footer={
        access.can("salesCreateOrder") ? (
          <Button icon="add-circle-outline" label="Yangi buyurtma" onPress={() => router.push(routes.salesOrderForm)} />
        ) : undefined
      }
      onRefresh={() => void ordersQuery.refetch()}
      refreshing={ordersQuery.isRefetching}
      subtitle="Buyurtmalar holati, to'lov holati va yetkazish."
      title="Buyurtmalar"
    >
      <QueryState queries={[ordersQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Buyurtma raqami yoki mijoz" value={search} />
        <SelectField
          clearLabel="Barcha holatlar"
          label="Holat"
          onChange={setStatus}
          options={statusOptions}
          placeholder="Barcha holatlar"
          value={status}
        />
        {orders.length === 0 ? (
          <EmptyState
            description={term || status ? "Filtrga mos buyurtma topilmadi." : "Yangi buyurtma yaratilgach shu yerda ko'rinadi."}
            title="Buyurtma yo'q"
          />
        ) : null}
        {orders.map((order) => (
          <ListRow
            badge={<Badge label={labelStatus(orderStatusLabel, order.status)} tone={orderStatusTone[order.status] ?? "info"} />}
            key={order.id}
            meta={`${labelStatus(paymentStatusLabel, order.paymentStatus)} · ${formatDate(order.createdAt)}`}
            onPress={() => router.push({ pathname: "/(app)/sales/orders/[id]", params: { id: order.id } })}
            subtitle={order.client.name}
            title={order.orderNumber}
            value={formatAmount(order.totalAmount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
