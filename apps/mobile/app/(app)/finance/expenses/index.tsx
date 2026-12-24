import { expenseStatusLabel, labelStatus } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

import { requestStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useExpensesQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, Segmented } from "@/shared/ui/controls";
import { Badge, Banner } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";

export default function ExpensesRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.finance} title="Xarajatlar">
      <Expenses />
    </AreaGuard>
  );
}

function Expenses() {
  const router = useRouter();
  const access = useAccess();
  const expensesQuery = useExpensesQuery();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"OPEN" | "ALL">("OPEN");
  const term = search.trim().toLowerCase();
  const all = expensesQuery.data?.items ?? [];
  const expenses = all.filter(
    (expense) =>
      (filter === "ALL" || expense.status === "REQUESTED" || expense.status === "APPROVED") &&
      (!term || `${expense.reason} ${expense.category.name} ${expense.requestedBy?.name ?? ""}`.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.finance}
      eyebrow="Moliya"
      footer={
        access.can("financeCreateExpense") ? (
          <Button icon="add-circle-outline" label="Xarajat so'rovi" onPress={() => router.push(routes.financeExpenseNew)} />
        ) : undefined
      }
      onRefresh={() => void expensesQuery.refetch()}
      refreshing={expensesQuery.isRefetching}
      subtitle="So'rov → tasdiqlash → to'lash. So'rovchi o'z so'rovini tasdiqlay olmaydi."
      title="Xarajatlar"
    >
      <QueryState queries={[expensesQuery]}>
        {expensesQuery.data ? (
          <Banner message={`To'langan xarajatlar jami: ${formatAmount(expensesQuery.data.totalPaidAmount)}`} tone="info" />
        ) : null}
        <SearchInput onChangeText={setSearch} placeholder="Sabab, kategoriya yoki so'rovchi" value={search} />
        <Segmented
          onChange={setFilter}
          options={[
            { value: "OPEN", label: "Jarayonda" },
            { value: "ALL", label: "Hammasi" },
          ]}
          value={filter}
        />
        {expenses.length === 0 ? (
          <EmptyState description="Ko'rsatiladigan xarajat yo'q." title="Xarajat yo'q" />
        ) : null}
        {expenses.map((expense) => (
          <ListRow
            badge={<Badge label={labelStatus(expenseStatusLabel, expense.status)} tone={requestStatusTone[expense.status] ?? "info"} />}
            key={expense.id}
            meta={`${expense.requestedBy?.name ?? "—"} · ${formatDate(expense.requestedAt)}`}
            onPress={() => router.push({ pathname: "/(app)/finance/expenses/[id]", params: { id: expense.id } })}
            subtitle={expense.category.name}
            title={expense.reason}
            value={formatAmount(expense.amount)}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
