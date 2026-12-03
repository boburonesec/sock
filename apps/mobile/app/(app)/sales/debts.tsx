import { useRouter } from "expo-router";
import { useState } from "react";

import { useClientDebtsQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Segmented } from "@/shared/ui/controls";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount } from "@/shared/utils/format";

const hasDebt = (debt: string) => /[1-9]/.test(debt) && !debt.trim().startsWith("-");

export default function DebtsRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.sales} title="Qarzdorlik">
      <Debts />
    </AreaGuard>
  );
}

function Debts() {
  const router = useRouter();
  const debtsQuery = useClientDebtsQuery();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"DEBT" | "ALL">("DEBT");
  const term = search.trim().toLowerCase();
  const debts = (debtsQuery.data ?? []).filter(
    (debt) => (filter === "ALL" || hasDebt(debt.debt)) && (!term || debt.client.name.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.sales}
      eyebrow="Savdo"
      onRefresh={() => void debtsQuery.refetch()}
      refreshing={debtsQuery.isRefetching}
      subtitle="Qarz = buyurtmalar jami − to'lovlar. Qiymatlar tizimda hisoblanadi."
      title="Qarzdorlik"
    >
      <QueryState queries={[debtsQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Mijoz nomi" value={search} />
        <Segmented
          onChange={setFilter}
          options={[
            { value: "DEBT", label: "Qarzdorlar" },
            { value: "ALL", label: "Hammasi" },
          ]}
          value={filter}
        />
        {debts.length === 0 ? (
          <EmptyState description="Ko'rsatiladigan qarz yo'q." title="Qarz yo'q" />
        ) : null}
        {debts.map((debt) => (
          <ListRow
            key={debt.client.id}
            meta={`Buyurtmalar: ${formatAmount(debt.totalOrders)} · To'langan: ${formatAmount(debt.totalPaid)}`}
            onPress={() => router.push({ pathname: "/(app)/sales/clients/[id]", params: { id: debt.client.id } })}
            subtitle={debt.client.phone ?? undefined}
            title={debt.client.name}
            value={formatAmount(debt.debt)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
