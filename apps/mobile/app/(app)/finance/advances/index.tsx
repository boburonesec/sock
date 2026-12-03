import { advanceStatusLabel, labelStatus } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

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
import { formatAmount, formatDate } from "@/shared/utils/format";

export default function AdvancesRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} title="Avanslar">
      <Advances />
    </AreaGuard>
  );
}

function Advances() {
  const router = useRouter();
  const access = useAccess();
  const advancesQuery = useAdjustmentsQuery("advances");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"OPEN" | "ALL">("OPEN");
  const term = search.trim().toLowerCase();
  const advances = (advancesQuery.data ?? []).filter(
    (advance) =>
      (filter === "ALL" || advance.status === "REQUESTED" || advance.status === "APPROVED") &&
      (!term || `${advance.employee.name} ${advance.reason}`.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      footer={
        access.can("financeCreateAdvance") ? (
          <Button
            icon="add-circle-outline"
            label="Avans so'rovi"
            onPress={() => router.push({ pathname: "/(app)/finance/advances/new", params: { kind: "advances" } })}
          />
        ) : undefined
      }
      onRefresh={() => void advancesQuery.refetch()}
      refreshing={advancesQuery.isRefetching}
      subtitle="Avans oylik hisobida ushlab qolinadi; yakuniy oylik 0 dan kam bo'lmaydi."
      title="Avanslar"
    >
      <QueryState queries={[advancesQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Xodim yoki sabab" value={search} />
        <Segmented
          onChange={setFilter}
          options={[
            { value: "OPEN", label: "Jarayonda" },
            { value: "ALL", label: "Hammasi" },
          ]}
          value={filter}
        />
        {advances.length === 0 ? <EmptyState description="Ko'rsatiladigan avans yo'q." title="Avans yo'q" /> : null}
        {advances.map((advance) => (
          <ListRow
            badge={<Badge label={labelStatus(advanceStatusLabel, advance.status)} tone={requestStatusTone[advance.status] ?? "info"} />}
            key={advance.id}
            meta={`${advance.requestedBy?.name ?? "—"} · ${formatDate(advance.requestedAt)}`}
            onPress={() => router.push({ pathname: "/(app)/finance/advances/[id]", params: { id: advance.id } })}
            subtitle={advance.reason}
            title={advance.employee.name}
            value={formatAmount(advance.amount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
