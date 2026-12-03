import { entityStatusLabel, labelStatus, paymentMethodLabel, paymentStatusLabel } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { CorrectionRequestSheet, type CorrectionTarget } from "@/features/production/correction-request-sheet";
import { paymentStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import {
  useArchiveSupplier,
  useSupplierDebtsQuery,
  useSupplierPaymentsQuery,
  useSupplierPurchasesQuery,
  useSuppliersQuery,
} from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function SupplierDetailRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeSuppliers} title="Yetkazib beruvchi">
      <SupplierDetail />
    </AreaGuard>
  );
}

function SupplierDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const suppliersQuery = useSuppliersQuery();
  const debtsQuery = useSupplierDebtsQuery();
  const purchasesQuery = useSupplierPurchasesQuery();
  const paymentsQuery = useSupplierPaymentsQuery();
  const archive = useArchiveSupplier();
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [correction, setCorrection] = useState<CorrectionTarget | null>(null);

  const supplier = (suppliersQuery.data ?? []).find((item) => item.id === id);
  const debt = (debtsQuery.data ?? []).find((item) => item.supplier.id === id);
  const purchases = (purchasesQuery.data ?? []).filter((item) => item.supplier.id === id);
  const payments = (paymentsQuery.data ?? []).filter((item) => item.supplier.id === id);
  const isActive = supplier?.status === "ACTIVE";
  const canWrite = access.can("supplierUpdate");
  const canRequestCorrection = access.can("recoveryCreateSupplierCorrection");

  async function doArchive() {
    if (!supplier) return;
    try {
      const result = await archive.submit(supplier.id);
      if (!result) return;
      setConfirmArchive(false);
      showFlash(`${supplier.name} arxivlandi.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.financeSuppliers}
      eyebrow="Yetkazib beruvchi"
      onRefresh={() => {
        void suppliersQuery.refetch();
        void debtsQuery.refetch();
        void purchasesQuery.refetch();
        void paymentsQuery.refetch();
      }}
      refreshing={suppliersQuery.isRefetching}
      title={supplier?.name ?? "Yetkazib beruvchi"}
    >
      <QueryState queries={[suppliersQuery, debtsQuery, purchasesQuery, paymentsQuery]}>
        {!supplier ? (
          <EmptyState description="Yetkazib beruvchi topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(entityStatusLabel, supplier.status)} tone={isActive ? "success" : "warning"} />
              <KeyValueList
                items={[
                  { label: "Telefon", value: supplier.phone ?? "—" },
                  { label: "Izoh", value: supplier.notes ?? "—" },
                  { label: "Xaridlar jami", value: formatAmount(debt?.totalPurchases ?? "0") },
                  { label: "To'langan", value: formatAmount(debt?.totalPaid ?? "0") },
                  { label: "Qarz", value: formatAmount(debt?.debt ?? "0") },
                ]}
              />
            </Card>

            {isActive && (access.can("supplierCreatePurchase") || access.can("supplierCreatePayment")) ? (
              <Section title="Yangi yozuv">
                {access.can("supplierCreatePurchase") ? (
                  <Button
                    icon="cart-outline"
                    label="Xarid kiritish"
                    onPress={() => router.push({ pathname: "/(app)/finance/suppliers/purchase-new", params: { supplierId: supplier.id } })}
                    variant="secondary"
                  />
                ) : null}
                {access.can("supplierCreatePayment") ? (
                  <Button
                    icon="cash-outline"
                    label="To'lov kiritish"
                    onPress={() => router.push({ pathname: "/(app)/finance/suppliers/payment-new", params: { supplierId: supplier.id } })}
                    variant="secondary"
                  />
                ) : null}
              </Section>
            ) : null}

            <Section title={`Xaridlar (${purchases.length})`}>
              {purchases.length === 0 ? <EmptyState description="Bu yetkazib beruvchidan xarid yo'q." title="Xarid yo'q" /> : null}
              {purchases.map((purchase) => (
                <ListRow
                  badge={<Badge label={labelStatus(paymentStatusLabel, purchase.paymentStatus)} tone={paymentStatusTone[purchase.paymentStatus] ?? "info"} />}
                  key={purchase.id}
                  meta={purchase.items.map((item) => `${item.material.name} ${item.quantity} ${item.unit} × ${formatAmount(item.unitPrice)}`).join("\n")}
                  subtitle={formatDate(purchase.purchasedAt)}
                  title={purchase.purchaseNumber}
                  value={formatAmount(purchase.totalAmount)}
                />
              ))}
            </Section>

            <Section
              description="To'lov o'chirilmaydi: xato bo'lsa tuzatish so'rovi yuboriladi va mas'ul ko'rib chiqadi."
              title={`To'lovlar (${payments.length})`}
            >
              {payments.length === 0 ? <EmptyState description="Bu yetkazib beruvchiga to'lov yo'q." title="To'lov yo'q" /> : null}
              {payments.map((payment) => (
                <ListRow
                  footer={
                    canRequestCorrection ? (
                      <Button
                        icon="flag-outline"
                        label="Xatoni bildirish"
                        onPress={() =>
                          setCorrection({
                            domain: "SUPPLIER_PAYMENT",
                            sourceRecordId: payment.id,
                            title: `${supplier.name} to'lovi`,
                            details: [
                              { label: "Miqdor", value: formatAmount(payment.amount) },
                              { label: "Sana", value: formatDate(payment.paymentDate) },
                            ],
                          })
                        }
                        variant="secondary"
                      />
                    ) : undefined
                  }
                  key={payment.id}
                  meta={payment.note}
                  subtitle={`${formatDate(payment.paymentDate)} · ${labelStatus(paymentMethodLabel, payment.method)} · ${payment.allocations.map((allocation) => allocation.purchase.purchaseNumber).join(", ") || "Xarid ko'rsatilmagan"}`}
                  title={formatAmount(payment.amount)}
                />
              ))}
            </Section>

            {canWrite ? (
              <Section title="Profil boshqaruvi">
                <Button
                  icon="create-outline"
                  label="Profilni tahrirlash"
                  onPress={() => router.push({ pathname: "/(app)/finance/suppliers/form", params: { id: supplier.id } })}
                  variant="secondary"
                />
                {isActive ? (
                  <Button
                    icon="archive-outline"
                    label="Arxivlash"
                    onPress={() => {
                      archive.reset();
                      setConfirmArchive(true);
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
        confirmLabel="Ha, arxivlash"
        description={`${supplier?.name ?? ""} arxivlanadi. Tarix va qarz hisobi saqlanadi; yangi xarid kiritilmaydi.`}
        destructive
        error={archive.error}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => void doArchive()}
        pending={archive.isPending}
        title="Yetkazib beruvchini arxivlaysizmi?"
        visible={confirmArchive}
      />
      <CorrectionRequestSheet onClose={() => setCorrection(null)} target={correction} />
    </Screen>
  );
}
