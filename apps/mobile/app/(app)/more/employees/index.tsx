import { compensationTypeLabel, employeeWorkProfileLabel, labelStatus } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useState } from "react";

import { useAccess } from "@/lib/access/use-access";
import { useEmployeesQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";

export default function EmployeesRoute() {
  return (
    <AreaGuard area="employees" backTo={routes.more} title="Xodimlar">
      <Employees />
    </AreaGuard>
  );
}

function Employees() {
  const router = useRouter();
  const access = useAccess();
  const employeesQuery = useEmployeesQuery();
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  // The API lists active employees only (as on Web); inactivated ones leave the list.
  const employees = (employeesQuery.data ?? []).filter(
    (employee) => !term || `${employee.name} ${employee.account?.email ?? ""}`.toLowerCase().includes(term),
  );

  return (
    <Screen
      backTo={routes.more}
      eyebrow="Xodimlar"
      footer={
        access.can("employeesCreate") ? (
          <Button icon="person-add-outline" label="Xodim qo'shish" onPress={() => router.push(routes.employeeForm)} />
        ) : undefined
      }
      onRefresh={() => void employeesQuery.refetch()}
      refreshing={employeesQuery.isRefetching}
      subtitle="Faol xodimlar, lavozim, smena va dastur hisoblari."
      title="Xodimlar"
    >
      <QueryState queries={[employeesQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Ism yoki email" value={search} />
        {employees.length === 0 ? (
          <EmptyState description={term ? "Qidiruvga mos xodim topilmadi." : "Xodim qo'shilgach shu yerda ko'rinadi."} title="Xodim yo'q" />
        ) : null}
        {employees.map((employee) => (
          <ListRow
            key={employee.id}
            meta={employee.workShift?.name ?? "Smena biriktirilmagan"}
            onPress={() => router.push({ pathname: "/(app)/more/employees/[id]", params: { id: employee.id } })}
            subtitle={`${labelStatus(employeeWorkProfileLabel, employee.workProfile)} · ${compensationTypeLabel[employee.compensationType] ?? employee.compensationType}`}
            title={employee.name}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
