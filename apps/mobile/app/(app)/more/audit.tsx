import { useState } from "react";

import { AUDIT_LOG_LIMIT, useAuditLogsQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { SelectField } from "@/shared/ui/controls";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatDateTime } from "@/shared/utils/format";

/** Read-only audit trail (Web /audit). Raw before/after JSON stays on Web. */
export default function AuditRoute() {
  return (
    <AreaGuard area="audit" backTo={routes.more} title="Audit jurnali">
      <Audit />
    </AreaGuard>
  );
}

function Audit() {
  const query = useAuditLogsQuery();
  const [search, setSearch] = useState("");
  const [entity, setEntity] = useState("");
  const all = query.data ?? [];
  const entityOptions = Array.from(new Set(all.map((log) => log.entityType))).map((value) => ({ value, label: value }));
  const term = search.trim().toLowerCase();
  const logs = all.filter(
    (log) =>
      (!entity || log.entityType === entity) &&
      (!term || `${log.action} ${log.entityType} ${log.user?.name ?? ""}`.toLowerCase().includes(term)),
  );

  return (
    <Screen
      backTo={routes.more}
      eyebrow="Nazorat"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      subtitle={`Muhim amallar jurnali (so'nggi ${AUDIT_LOG_LIMIT} ta yozuv).`}
      title="Audit jurnali"
    >
      <QueryState queries={[query]}>
        <SearchInput onChangeText={setSearch} placeholder="Amal, obyekt yoki foydalanuvchi" value={search} />
        <SelectField clearLabel="Barcha obyektlar" label="Obyekt turi" onChange={setEntity} options={entityOptions} placeholder="Barcha obyektlar" value={entity} />
        {logs.length === 0 ? <EmptyState description="Ko'rsatiladigan yozuv yo'q." title="Jurnal bo'sh" /> : null}
        {logs.map((log) => (
          <ListRow
            key={log.id}
            meta={log.entityId ? `ID: ${log.entityId.slice(0, 8)}` : null}
            subtitle={`${log.user?.name ?? "Tizim"} · ${formatDateTime(log.createdAt)}`}
            title={`${log.action} · ${log.entityType}`}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
