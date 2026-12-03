import { isMonthKey, labelStatus, payrollPeriodStatusLabel, shiftMonthKey, toMonthKey } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

import { payrollStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useCreatePayrollPeriod, usePayrollPeriodsQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, TextField } from "@/shared/ui/controls";
import { Badge, MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatMonth } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function PayrollPeriodsRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} title="Ish haqi">
      <PayrollPeriods />
    </AreaGuard>
  );
}

function PayrollPeriods() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const periodsQuery = usePayrollPeriodsQuery();
  const create = useCreatePayrollPeriod();
  const [month, setMonth] = useState(() => shiftMonthKey(toMonthKey(new Date()), 0));
  const [showErrors, setShowErrors] = useState(false);
  const monthError = !isMonthKey(month) ? "Oy YYYY-MM formatida bo'lishi kerak." : null;

  async function createPeriod() {
    setShowErrors(true);
    create.reset();
    if (monthError) return;
    try {
      const result = await create.submit({ month: month.trim() });
      if (!result) return;
      showFlash(`${formatMonth(result.month)} davri yaratildi.`);
      router.push({ pathname: "/(app)/finance/payroll/[id]", params: { id: result.id } });
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      onRefresh={() => void periodsQuery.refetch()}
      refreshing={periodsQuery.isRefetching}
      subtitle="Hisoblash → Manager tasdiqi → Accountant to'lovi → yopish. Barcha summalar tizimda hisoblanadi."
      title="Ish haqi"
    >
      {access.can("financeCreatePayrollPeriod") ? (
        <Section title="Yangi davr">
          <Card>
            <TextField
              error={showErrors ? monthError : null}
              keyboardType="numbers-and-punctuation"
              label="Oy"
              onChangeText={setMonth}
              placeholder="YYYY-MM"
              value={month}
            />
            {create.error ? <MutationError error={create.error} /> : null}
            <Button label="Davr yaratish" loading={create.isPending} onPress={() => void createPeriod()} variant="secondary" />
          </Card>
        </Section>
      ) : null}

      <QueryState queries={[periodsQuery]}>
        {(periodsQuery.data ?? []).length === 0 ? (
          <EmptyState description="Ish haqi davri hali yaratilmagan." title="Davr yo'q" />
        ) : null}
        {(periodsQuery.data ?? []).map((period) => (
          <ListRow
            badge={<Badge label={labelStatus(payrollPeriodStatusLabel, period.status)} tone={payrollStatusTone[period.status] ?? "info"} />}
            key={period.id}
            meta={`To'langan ${formatAmount(period.totalPaidAmount)} · qoldiq ${formatAmount(period.totalRemainingAmount)}`}
            onPress={() => router.push({ pathname: "/(app)/finance/payroll/[id]", params: { id: period.id } })}
            title={formatMonth(period.month)}
            value={formatAmount(period.totalFinalAmount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
