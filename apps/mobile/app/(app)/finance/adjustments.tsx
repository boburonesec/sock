import { advanceStatusLabel, labelStatus } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { adjustmentCopy, parseAdjustmentKind } from "@/features/finance/adjustments";
import { requestStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useAdjustmentsQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, Segmented } from "@/shared/ui/controls";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate, formatMonth } from "@/shared/utils/format";

/** Bonuses and penalties (Web: /employees/bonuses, /employees/penalties; permission finance.view). */
export default function AdjustmentsRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} title="Bonus va jarimalar">
      <Adjustments />
    </AreaGuard>
  );
}

function Adjustments() {
  const router = useRouter();
  const access = useAccess();
  const initialKind = parseAdjustmentKind(useLocalSearchParams<{ kind?: string }>().kind);
  const [kind, setKind] = useState<"bonuses" | "penalties">(initialKind === "penalties" ? "penalties" : "bonuses");
  const query = useAdjustmentsQuery(kind);
  const [search, setSearch] = useState("");
  const copy = adjustmentCopy[kind];
  const term = search.trim().toLowerCase();
  const items = (query.data ?? []).filter(
    (item) => !term || `${item.employee.name} ${item.reason}`.toLowerCase().includes(term),
  );

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      footer={
        access.can(copy.endpoint) ? (
          <Button
            icon="add-circle-outline"
            label={copy.createLabel}
            onPress={() => router.push({ pathname: "/(app)/finance/advances/new", params: { kind } })}
          />
        ) : undefined
      }
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      subtitle="Bonus va jarimalar keyingi oylik hisobida qo'llanadi."
      title="Bonus va jarimalar"
    >
      <Segmented
        onChange={setKind}
        options={[
          { value: "bonuses", label: "Bonuslar" },
          { value: "penalties", label: "Jarimalar" },
        ]}
        value={kind}
      />
      <QueryState queries={[query]}>
        <SearchInput onChangeText={setSearch} placeholder="Xodim yoki sabab" value={search} />
        {items.length === 0 ? <EmptyState description={`${copy.title} hali qayd etilmagan.`} title={`${copy.single} yo'q`} /> : null}
        {items.map((item) => (
          <ListRow
            badge={<Badge label={labelStatus(advanceStatusLabel, item.status)} tone={requestStatusTone[item.status] ?? "info"} />}
            key={item.id}
            meta={`${item.requestedBy?.name ?? "—"} · ${formatDate(item.requestedAt)}${item.payrollPeriod ? ` · ${formatMonth(item.payrollPeriod.month)}` : ""}`}
            subtitle={item.reason}
            title={item.employee.name}
            value={formatAmount(item.amount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
