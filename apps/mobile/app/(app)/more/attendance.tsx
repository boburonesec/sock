import { attendanceStatusLabel, labelStatus, shiftMonthKey, toMonthKey } from "@paypoq/shared";
import { useState } from "react";

import { useAttendanceQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Button, Segmented } from "@/shared/ui/controls";
import { Badge, Banner } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, ListRow, SearchInput } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatDateTime, formatIsoDay } from "@/shared/utils/format";

const statusTone = { COMPLETE: "success", OPEN: "info", MISSING_CHECK_OUT: "warning" } as const;

export default function AttendanceRoute() {
  return (
    <AreaGuard area="attendance" backTo={routes.more} title="Davomat">
      <Attendance />
    </AreaGuard>
  );
}

function Attendance() {
  const [month, setMonth] = useState(() => toMonthKey(new Date()));
  const [view, setView] = useState<"employees" | "records">("employees");
  const [search, setSearch] = useState("");
  const query = useAttendanceQuery(month);
  const data = query.data;
  const term = search.trim().toLowerCase();

  return (
    <Screen
      backTo={routes.more}
      eyebrow="Xodimlar"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      subtitle="Turniket kirish-chiqish ma'lumotlari asosida oylik davomat."
      title="Davomat"
    >
      <Card>
        <KeyValueList items={[{ label: "Oy", value: month }]} />
        <Button icon="chevron-back-outline" label="Oldingi oy" onPress={() => setMonth((value) => shiftMonthKey(value, -1))} variant="secondary" />
        <Button
          disabled={month >= toMonthKey(new Date())}
          icon="chevron-forward-outline"
          label="Keyingi oy"
          onPress={() => setMonth((value) => shiftMonthKey(value, 1))}
          variant="secondary"
        />
      </Card>
      <QueryState queries={[query]}>
        {data ? (
          <>
            {data.integration.message ? <Banner message={data.integration.message} tone="info" /> : null}
            <Card tone="accent">
              <KeyValueList
                items={[
                  { label: "Faol xodimlar", value: data.totals.activeEmployees },
                  { label: "Kelgan kunlar", value: data.totals.attendedDays },
                  { label: "To'liq kunlar", value: data.totals.completedDays },
                  { label: "Chiqish qayd etilmagan", value: data.totals.missingCheckoutDays },
                  { label: "Ochiq kunlar", value: data.totals.openDays },
                ]}
              />
            </Card>
            <Segmented
              onChange={setView}
              options={[
                { value: "employees", label: "Xodimlar" },
                { value: "records", label: "Yozuvlar" },
              ]}
              value={view}
            />
            <SearchInput onChangeText={setSearch} placeholder="Xodim nomi" value={search} />
            {view === "employees" ? (
              <>
                {data.employees.length === 0 ? <EmptyState description="Bu oy uchun davomat yo'q." title="Ma'lumot yo'q" /> : null}
                {data.employees
                  .filter((row) => !term || row.employeeName.toLowerCase().includes(term))
                  .map((row) => (
                    <ListRow
                      key={row.employeeId}
                      meta={`To'liq ${row.completedDays} · chiqishsiz ${row.missingCheckoutDays} · ochiq ${row.openDays}`}
                      subtitle={row.shiftName ?? "Smena biriktirilmagan"}
                      title={row.employeeName}
                      value={`${row.attendedDays} kun`}
                    />
                  ))}
              </>
            ) : (
              <>
                {data.records.length === 0 ? <EmptyState description="Bu oy uchun yozuv yo'q." title="Yozuv yo'q" /> : null}
                {data.records
                  .filter((record) => !term || record.employee.name.toLowerCase().includes(term))
                  .map((record) => (
                    <ListRow
                      badge={<Badge label={labelStatus(attendanceStatusLabel, record.status)} tone={statusTone[record.status]} />}
                      key={record.id}
                      meta={`${formatDateTime(record.checkInAt)} → ${record.checkOutAt ? formatDateTime(record.checkOutAt) : "—"}`}
                      subtitle={`${formatIsoDay(record.workDate)} · ${record.shift.name}`}
                      title={record.employee.name}
                      value={record.durationMinutes !== null ? `${Math.floor(record.durationMinutes / 60)} soat ${record.durationMinutes % 60} daq` : undefined}
                    />
                  ))}
              </>
            )}
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}
