import { labelStatus, paymentMethodLabel, type PaymentMethod } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

import { useAccess } from "@/lib/access/use-access";
import { useSalesPaymentsQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";

export default function PaymentsRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.sales} title="To'lovlar">
      <Payments />
    </AreaGuard>
  );
}

function Payments() {
  const router = useRouter();
  const access = useAccess();
  const paymentsQuery = useSalesPaymentsQuery();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const payments = (paymentsQuery.data ?? []).filter(
    (payment) =>
      !term ||
      `${payment.client.name} ${payment.allocations.map((a) => a.order.orderNumber).join(" ")}`
        .toLowerCase()
        .includes(term),
  );

  return (
    <Screen
      backTo={routes.sales}
      eyebrow="Savdo"
      footer={
        access.can("salesCreatePayment") ? (
          <Button icon="cash-outline" label="To'lov qabul qilish" onPress={() => router.push(routes.salesPaymentNew)} />
        ) : undefined
      }
      onRefresh={() => void paymentsQuery.refetch()}
      refreshing={paymentsQuery.isRefetching}
      subtitle="Mijoz to'lovlari va ularning buyurtmalarga taqsimoti."
      title="To'lovlar"
    >
      <QueryState queries={[paymentsQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Mijoz yoki buyurtma raqami" value={search} />
        {payments.length === 0 ? (
          <EmptyState
            description={term ? "Qidiruvga mos to'lov topilmadi." : "Qabul qilingan to'lovlar shu yerda ko'rinadi."}
            title="To'lov yo'q"
          />
        ) : null}
        {payments.map((payment) => (
          <ListRow
            badge={payment.reversedAt ? <Badge label="Bekor qilingan" tone="error" /> : undefined}
            key={payment.id}
            meta={payment.allocations.map((allocation) => allocation.order.orderNumber).join(", ")}
            onPress={() => router.push({ pathname: "/(app)/sales/payments/[id]", params: { id: payment.id } })}
            subtitle={`${formatDate(payment.paymentDate)} · ${labelStatus(paymentMethodLabel, payment.method as PaymentMethod)}`}
            title={payment.client.name}
            value={formatAmount(payment.amount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
