import { getPayrollPeriodActions, labelStatus, payrollItemStatusLabel, payrollPeriodStatusLabel } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { payrollStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import {
  usePayrollItemsQuery,
  usePayrollPeriodsQuery,
  usePayrollReadinessQuery,
  usePayrollTransition,
  type PayrollTransition,
} from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, SearchInput, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDateTime, formatMonth } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function PayrollPeriodRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financePayroll} title="Ish haqi davri">
      <PayrollPeriodDetail />
    </AreaGuard>
  );
}

function nextStep(status: string, hasApproval: boolean): string {
  if (status === "DRAFT") return "Keyingi qadam: xodimlar ish haqini hisoblash.";
  if (status === "CALCULATED") return hasApproval ? "Tasdiqlangan. Accountant to'lovlarni kiritadi." : "Manager joriy hisobni tasdiqlaydi, keyin Accountant to'lov kiritadi.";
  if (status === "PARTIALLY_PAID") return "Keyingi qadam: qolgan xodimlar to'lovini davom ettirish.";
  if (status === "PAID") return "Barcha to'lovlar kiritilgan. Davrni yopish mumkin.";
  if (status === "CLOSED") return "Davr yopilgan: qayta hisoblash va to'lov bloklangan.";
  return "";
}

function PayrollPeriodDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const periodsQuery = usePayrollPeriodsQuery();
  const itemsQuery = usePayrollItemsQuery(id ?? "");
  const readinessQuery = usePayrollReadinessQuery(id ?? "");
  const transition = usePayrollTransition();
  const [pending, setPending] = useState<PayrollTransition | null>(null);
  const [search, setSearch] = useState("");
  const period = (periodsQuery.data ?? []).find((item) => item.id === id);
  const items = itemsQuery.data ?? [];
  const actions = period
    ? getPayrollPeriodActions(period, items, {
        canApprovePayroll: access.can("financeApprovePayroll"),
        canRecordPayment: access.can("financePayPayroll"),
      })
    : null;
  const canCalculate = Boolean(actions?.calculate && access.can("financeCalculatePayroll"));
  const canClose = Boolean(actions?.close && access.can("financeClosePayroll"));
  const term = search.trim().toLowerCase();
  const visibleItems = items.filter((item) => !term || item.employee.name.toLowerCase().includes(term));

  const copy: Record<PayrollTransition, { title: string; label: string; body: string; done: string }> = {
    calculate: {
      title: period?.status === "CALCULATED" ? "Ish haqini qayta hisoblash" : "Ish haqini hisoblash",
      label: period?.status === "CALCULATED" ? "Qayta hisoblash" : "Hisoblash",
      body: `${period ? formatMonth(period.month) : ""} davri hisoblanadi.${period?.status === "CALCULATED" ? " Natijalar yangidan tuziladi va avvalgi tasdiq bekor bo'ladi." : ""}`,
      done: "Ish haqi hisoblandi.",
    },
    approve: {
      title: "Hisobni tasdiqlaysizmi?",
      label: "Tasdiqlash",
      body: "Joriy hisob tasdiqlanadi. Shundan keyin to'lovlar kiritiladi.",
      done: "Ish haqi hisobi tasdiqlandi.",
    },
    close: {
      title: "Davrni yopasizmi?",
      label: "Yopish",
      body: `${period ? formatMonth(period.month) : ""} davri yopiladi. Yopilgandan keyin qayta hisoblash va to'lov kiritish bloklanadi.`,
      done: "Davr yopildi.",
    },
  };

  async function confirm() {
    if (!period || !pending) return;
    try {
      const result = await transition.submit({ periodId: period.id, transition: pending });
      if (!result) return;
      showFlash(copy[pending].done);
      setPending(null);
    } catch {
      // Shown in the sheet.
    }
  }

  const open = (value: PayrollTransition) => {
    transition.reset();
    setPending(value);
  };

  return (
    <Screen
      backTo={routes.financePayroll}
      eyebrow="Ish haqi davri"
      footer={
        period && actions?.pay ? (
          <Button
            icon="wallet-outline"
            label="To'lov kiritish"
            onPress={() => router.push({ pathname: "/(app)/finance/payroll/pay", params: { periodId: period.id } })}
          />
        ) : undefined
      }
      onRefresh={() => {
        void periodsQuery.refetch();
        void itemsQuery.refetch();
        void readinessQuery.refetch();
      }}
      refreshing={periodsQuery.isRefetching}
      title={period ? formatMonth(period.month) : "Davr"}
    >
      <QueryState queries={[periodsQuery]}>
        {!period ? (
          <EmptyState description="Davr topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(payrollPeriodStatusLabel, period.status)} tone={payrollStatusTone[period.status] ?? "info"} />
              <KeyValueList
                items={[
                  { label: "Ishlangan", value: formatAmount(period.totalWorkedAmount) },
                  { label: "Bonus", value: formatAmount(period.totalBonusAmount) },
                  { label: "Jarima", value: formatAmount(period.totalPenaltyAmount) },
                  { label: "Avans", value: formatAmount(period.totalAdvanceAmount) },
                  { label: "Yakuniy", value: formatAmount(period.totalFinalAmount) },
                  { label: "To'langan", value: formatAmount(period.totalPaidAmount) },
                  { label: "Qoldiq", value: formatAmount(period.totalRemainingAmount) },
                ]}
              />
            </Card>
            <Banner message={nextStep(period.status, Boolean(actions?.hasCurrentApproval))} tone="info" />
            {period.calculatedAt ? (
              <Banner
                message={`Hisoblangan: ${formatDateTime(period.calculatedAt)} (revision ${period.calculationRevision})${actions?.hasCurrentApproval && period.approvedAt ? ` · Tasdiqlangan: ${formatDateTime(period.approvedAt)}` : ""}`}
                tone={actions?.hasCurrentApproval ? "success" : "warning"}
              />
            ) : null}

            <Section title="Tayyorlik">
              <QueryState queries={[readinessQuery]} skeletonRows={2}>
                {(readinessQuery.data?.checks ?? []).map((check) => (
                  <Banner
                    key={check.code}
                    message={`${check.detail}${check.status === "BLOCKER" ? `\nKeyingi qadam: ${check.action}` : ""}`}
                    title={`${check.status === "BLOCKER" ? "To'xtatadi" : "Tayyor"} · ${check.label}`}
                    tone={check.status === "BLOCKER" ? "error" : "success"}
                  />
                ))}
              </QueryState>
            </Section>

            {canCalculate || actions?.approve || canClose ? (
              <Section title="Amallar">
                {canCalculate ? (
                  <Button label={copy.calculate.label} onPress={() => open("calculate")} variant="secondary" />
                ) : null}
                {actions?.approve ? <Button label={copy.approve.label} onPress={() => open("approve")} /> : null}
                {canClose ? <Button label={copy.close.label} onPress={() => open("close")} variant="danger" /> : null}
              </Section>
            ) : null}

            <Section title={`Xodimlar (${items.length})`}>
              <QueryState queries={[itemsQuery]}>
                {items.length > 5 ? <SearchInput onChangeText={setSearch} placeholder="Xodim nomi" value={search} /> : null}
                {items.length === 0 ? <EmptyState description="Hisoblashdan keyin xodimlar ro'yxati paydo bo'ladi." title="Hisob yo'q" /> : null}
                {visibleItems.map((item) => (
                  <ListRow
                    badge={<Badge label={labelStatus(payrollItemStatusLabel, item.status)} tone={payrollStatusTone[item.status] ?? "info"} />}
                    key={item.id}
                    meta={`Ishlangan ${formatAmount(item.workedAmount)} · +${formatAmount(item.bonusAmount)} · −${formatAmount(item.penaltyAmount)} · avans ${formatAmount(item.advanceAmount)}`}
                    subtitle={`To'langan ${formatAmount(item.paidAmount)} · qoldiq ${formatAmount(item.remainingAmount)}`}
                    title={item.employee.name}
                    value={formatAmount(item.finalAmount)}
                  />
                ))}
              </QueryState>
            </Section>
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel={pending ? copy[pending].label : ""}
        description={pending ? copy[pending].body : ""}
        destructive={pending === "close"}
        error={transition.error}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
        pending={transition.isPending}
        title={pending ? copy[pending].title : ""}
        visible={pending !== null}
      />
    </Screen>
  );
}
