import { entityStatusLabel, labelStatus } from "@paypoq/shared";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";

import { useAccess } from "@/lib/access/use-access";
import { useClientDebtsQuery, useClientsQuery } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, Segmented } from "@/shared/ui/controls";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount } from "@/shared/utils/format";

export default function ClientsRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.sales} title="Mijozlar">
      <Clients />
    </AreaGuard>
  );
}

function Clients() {
  const router = useRouter();
  const access = useAccess();
  const clientsQuery = useClientsQuery();
  const debtsQuery = useClientDebtsQuery();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"ACTIVE" | "ALL">("ACTIVE");
  const debtByClient = useMemo(
    () => new Map((debtsQuery.data ?? []).map((debt) => [debt.client.id, debt.debt])),
    [debtsQuery.data],
  );
  const term = search.trim().toLowerCase();
  const clients = (clientsQuery.data ?? []).filter(
    (client) =>
      (status === "ALL" || client.status === "ACTIVE") &&
      (!term || `${client.name} ${client.phone ?? ""} ${client.address ?? ""}`.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.sales}
      eyebrow="Savdo"
      footer={
        access.can("salesCreateClient") ? (
          <Button icon="person-add-outline" label="Yangi mijoz" onPress={() => router.push(routes.salesClientForm)} />
        ) : undefined
      }
      onRefresh={() => {
        void clientsQuery.refetch();
        void debtsQuery.refetch();
      }}
      refreshing={clientsQuery.isRefetching}
      subtitle="Mijozlar ro'yxati, aloqa ma'lumotlari va qarzdorlik."
      title="Mijozlar"
    >
      <QueryState queries={[clientsQuery, debtsQuery]}>
        <SearchInput onChangeText={setSearch} placeholder="Ism, telefon yoki manzil" value={search} />
        <Segmented
          onChange={setStatus}
          options={[
            { value: "ACTIVE", label: "Faol" },
            { value: "ALL", label: "Hammasi" },
          ]}
          value={status}
        />
        {clients.length === 0 ? (
          <EmptyState
            description={term ? "Qidiruvga mos mijoz topilmadi." : "Yangi mijoz qo'shilgach shu yerda ko'rinadi."}
            title="Mijoz yo'q"
          />
        ) : null}
        {clients.map((client) => {
          const debt = debtByClient.get(client.id);
          return (
            <ListRow
              badge={
                client.status === "ACTIVE" ? undefined : (
                  <Badge label={labelStatus(entityStatusLabel, client.status)} tone="warning" />
                )
              }
              key={client.id}
              meta={client.address}
              onPress={() =>
                router.push({ pathname: "/(app)/sales/clients/[id]", params: { id: client.id } })
              }
              subtitle={client.phone ?? "Telefon kiritilmagan"}
              title={client.name}
              value={debt ? `Qarz: ${formatAmount(debt)}` : undefined}
            />
          );
        })}
      </QueryState>
    </Screen>
  );
}
