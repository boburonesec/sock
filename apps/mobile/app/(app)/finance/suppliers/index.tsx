import { entityStatusLabel, labelStatus, paymentMethodLabel, paymentStatusLabel } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";

import { paymentStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import {
  useSupplierDebtsQuery,
  useSupplierPaymentsQuery,
  useSupplierPurchasesQuery,
  useSuppliersQuery,
} from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, Segmented } from "@/shared/ui/controls";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";

type Tab = "suppliers" | "purchases" | "payments";

export default function SuppliersRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} title="Yetkazib beruvchilar">
      <Suppliers />
    </AreaGuard>
  );
}

function Suppliers() {
  const router = useRouter();
  const access = useAccess();
  const suppliersQuery = useSuppliersQuery();
  const debtsQuery = useSupplierDebtsQuery();
  const purchasesQuery = useSupplierPurchasesQuery();
  const paymentsQuery = useSupplierPaymentsQuery();
  const [tab, setTab] = useState<Tab>("suppliers");
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const debtBySupplier = useMemo(
    () => new Map((debtsQuery.data ?? []).map((debt) => [debt.supplier.id, debt.debt])),
    [debtsQuery.data],
  );
  const open = (id: string) => router.push({ pathname: "/(app)/finance/suppliers/[id]", params: { id } });

  const footer =
    tab === "suppliers" && access.can("supplierCreate") ? (
      <Button icon="add-circle-outline" label="Yangi yetkazib beruvchi" onPress={() => router.push(routes.financeSupplierForm)} />
    ) : tab === "purchases" && access.can("supplierCreatePurchase") ? (
      <Button icon="cart-outline" label="Xarid kiritish" onPress={() => router.push(routes.financePurchaseNew)} />
    ) : tab === "payments" && access.can("supplierCreatePayment") ? (
      <Button icon="cash-outline" label="To'lov kiritish" onPress={() => router.push(routes.financeSupplierPaymentNew)} />
    ) : undefined;

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      footer={footer}
      onRefresh={() => {
        void suppliersQuery.refetch();
        void debtsQuery.refetch();
        void purchasesQuery.refetch();
        void paymentsQuery.refetch();
      }}
      refreshing={suppliersQuery.isRefetching}
      subtitle="Qarz = xaridlar − taqsimlangan to'lovlar. Qiymatlar tizimda hisoblanadi."
      title="Yetkazib beruvchilar"
    >
      <Segmented
        onChange={setTab}
        options={[
          { value: "suppliers", label: "Ro'yxat" },
          { value: "purchases", label: "Xaridlar" },
          { value: "payments", label: "To'lovlar" },
        ]}
        value={tab}
      />
      <SearchInput onChangeText={setSearch} placeholder="Qidirish" value={search} />
      <QueryState queries={[suppliersQuery, debtsQuery, purchasesQuery, paymentsQuery]}>
        {tab === "suppliers" ? (
          <SupplierRows
            debtBySupplier={debtBySupplier}
            onOpen={open}
            suppliers={(suppliersQuery.data ?? []).filter(
              (supplier) => !term || `${supplier.name} ${supplier.phone ?? ""}`.toLowerCase().includes(term),
            )}
          />
        ) : null}
        {tab === "purchases" ? (
          <>
            {(purchasesQuery.data ?? []).length === 0 ? <EmptyState description="Xarid kiritilmagan." title="Xarid yo'q" /> : null}
            {(purchasesQuery.data ?? [])
              .filter((purchase) => !term || `${purchase.purchaseNumber} ${purchase.supplier.name}`.toLowerCase().includes(term))
              .map((purchase) => (
                <ListRow
                  badge={<Badge label={labelStatus(paymentStatusLabel, purchase.paymentStatus)} tone={paymentStatusTone[purchase.paymentStatus] ?? "info"} />}
                  key={purchase.id}
                  meta={purchase.items.map((item) => `${item.material.name} ${item.quantity} ${item.unit}`).join(", ")}
                  onPress={() => open(purchase.supplier.id)}
                  subtitle={`${purchase.supplier.name} · ${formatDate(purchase.purchasedAt)}`}
                  title={purchase.purchaseNumber}
                  value={formatAmount(purchase.totalAmount)}
                />
              ))}
          </>
        ) : null}
        {tab === "payments" ? (
          <>
            {(paymentsQuery.data ?? []).length === 0 ? <EmptyState description="To'lov kiritilmagan." title="To'lov yo'q" /> : null}
            {(paymentsQuery.data ?? [])
              .filter((payment) => !term || payment.supplier.name.toLowerCase().includes(term))
              .map((payment) => (
                <ListRow
                  key={payment.id}
                  meta={payment.allocations.map((allocation) => allocation.purchase.purchaseNumber).join(", ")}
                  onPress={() => open(payment.supplier.id)}
                  subtitle={`${formatDate(payment.paymentDate)} · ${labelStatus(paymentMethodLabel, payment.method)}`}
                  title={payment.supplier.name}
                  value={formatAmount(payment.amount)}
                />
              ))}
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}

function SupplierRows({
  suppliers,
  debtBySupplier,
  onOpen,
}: {
  suppliers: { id: string; name: string; phone: string | null; status: string }[];
  debtBySupplier: Map<string, string>;
  onOpen: (id: string) => void;
}) {
  if (suppliers.length === 0) {
    return <EmptyState description="Yetkazib beruvchi qo'shilmagan." title="Yetkazib beruvchi yo'q" />;
  }
  return (
    <>
      {suppliers.map((supplier) => (
        <ListRow
          badge={
            supplier.status === "ACTIVE" ? undefined : (
              <Badge label={labelStatus(entityStatusLabel, supplier.status)} tone="warning" />
            )
          }
          key={supplier.id}
          onPress={() => onOpen(supplier.id)}
          subtitle={supplier.phone ?? "Telefon kiritilmagan"}
          title={supplier.name}
          value={`Qarz: ${formatAmount(debtBySupplier.get(supplier.id) ?? "0")}`}
        />
      ))}
    </>
  );
}
