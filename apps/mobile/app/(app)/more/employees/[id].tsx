import {
  compensationTypeLabel,
  employeeWorkProfileLabel,
  entityStatusLabel,
  formatRoleName,
  labelStatus,
  type TelegramLinkTokenCreated,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { LinkCodeCard } from "@/features/telegram/link-code-card";
import { useAccess } from "@/lib/access/use-access";
import { useEmployeeLinkToken, useEmployeesQuery, useInactivateEmployee } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDate } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

const minutesToClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export default function EmployeeDetailRoute() {
  return (
    <AreaGuard area="employees" backTo={routes.employees} title="Xodim">
      <EmployeeDetail />
    </AreaGuard>
  );
}

function EmployeeDetail() {
  const router = useRouter();
  const access = useAccess();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const employeesQuery = useEmployeesQuery();
  const inactivate = useInactivateEmployee();
  const linkToken = useEmployeeLinkToken();
  const [token, setToken] = useState<TelegramLinkTokenCreated | null>(null);
  const [confirming, setConfirming] = useState(false);
  const employee = (employeesQuery.data ?? []).find((item) => item.id === id);
  const isActive = employee?.status === "ACTIVE";
  const canWrite = access.can("employeesUpdate");

  async function doInactivate() {
    if (!employee) return;
    try {
      const result = await inactivate.submit(employee.id);
      if (!result) return;
      setConfirming(false);
      showFlash(`${employee.name} nofaol qilindi.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  async function generateCode() {
    if (!employee) return;
    try {
      setToken((await linkToken.submit(employee.id)) ?? null);
    } catch {
      // Rendered by LinkCodeCard.
    }
  }

  return (
    <Screen
      backTo={routes.employees}
      eyebrow="Xodim"
      onRefresh={() => void employeesQuery.refetch()}
      refreshing={employeesQuery.isRefetching}
      title={employee?.name ?? "Xodim"}
    >
      <QueryState queries={[employeesQuery]}>
        {!employee ? (
          <EmptyState description="Xodim topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(entityStatusLabel, employee.status)} tone={isActive ? "success" : "warning"} />
              <KeyValueList
                items={[
                  { label: "Lavozim", value: labelStatus(employeeWorkProfileLabel, employee.workProfile) },
                  { label: "Hisoblash turi", value: compensationTypeLabel[employee.compensationType] ?? employee.compensationType },
                  ...(employee.salaryAgreement
                    ? [{ label: "Oylik", value: `${formatAmount(employee.salaryAgreement.monthlyAmount)} (${formatDate(employee.salaryAgreement.effectiveFrom)} dan)` }]
                    : []),
                ]}
              />
            </Card>

            <Section title="Ish smenasi">
              <Card>
                <KeyValueList
                  items={
                    employee.workShift
                      ? [
                          { label: "Smena", value: employee.workShift.name },
                          { label: "Vaqt", value: `${minutesToClock(employee.workShift.startMinute)}–${minutesToClock(employee.workShift.endMinute)}` },
                        ]
                      : [{ label: "Smena", value: "Biriktirilmagan" }]
                  }
                />
              </Card>
            </Section>

            {employee.stages.length ? (
              <Section title="Ish bosqichlari">
                <Card>
                  <KeyValueList items={employee.stages.map((stage) => ({ label: `${stage.sortOrder}`, value: stage.name }))} />
                </Card>
              </Section>
            ) : null}

            <Section title="Dastur hisobi">
              <Card>
                <KeyValueList
                  items={
                    employee.account
                      ? [
                          { label: "Email", value: employee.account.email },
                          { label: "Rol", value: employee.account.roleNames.map(formatRoleName).join(", ") || "—" },
                        ]
                      : [{ label: "Hisob", value: "Dasturga kirish hisobi yo'q" }]
                  }
                />
              </Card>
            </Section>

            {canWrite && isActive ? (
              <Section title="Telegram">
                <LinkCodeCard
                  description="Xodim Telegram bot orqali o'z ishi va ish haqini ko'rishi uchun bir martalik kod."
                  error={linkToken.error}
                  onGenerate={() => void generateCode()}
                  pending={linkToken.isPending}
                  token={token}
                />
              </Section>
            ) : null}

            {canWrite && isActive ? (
              <Section title="Boshqarish">
                <Button
                  icon="create-outline"
                  label="Tahrirlash"
                  onPress={() => router.push({ pathname: "/(app)/more/employees/form", params: { id: employee.id } })}
                  variant="secondary"
                />
                <Button
                  icon="person-remove-outline"
                  label="Nofaol qilish"
                  onPress={() => {
                    inactivate.reset();
                    setConfirming(true);
                  }}
                  variant="danger"
                />
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel="Nofaol qilish"
        description={`${employee?.name ?? ""} nofaol qilinadi. Xodim o'chirilmaydi va tarixiy yozuvlar saqlanadi.`}
        destructive
        error={inactivate.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void doInactivate()}
        pending={inactivate.isPending}
        title="Xodimni nofaol qilasizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
