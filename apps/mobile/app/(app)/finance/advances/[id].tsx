import { advanceStatusLabel, getVisibleAdvanceActions, labelStatus } from "@paypoq/shared";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { useRequesterCheck } from "@/features/finance/use-sod";
import { requestStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useAdjustmentsQuery, useAdvanceAction, type AdvanceAction } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDateTime, formatMonth } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

const COPY: Record<AdvanceAction, { label: string; title: string; body: string; done: string; destructive?: boolean }> = {
  approve: { label: "Tasdiqlash", title: "Avansni tasdiqlaysizmi?", body: "Tasdiqlangan avans to'lovga tayyor bo'ladi.", done: "Avans tasdiqlandi." },
  reject: { label: "Rad etish", title: "Avansni rad etasizmi?", body: "Rad etilgan so'rovni qayta ochib bo'lmaydi.", done: "Avans rad etildi.", destructive: true },
  pay: { label: "To'landi deb belgilash", title: "Avans to'lovini qayd etasizmi?", body: "Avans to'langan deb yoziladi va keyingi oylikdan ushlab qolinadi.", done: "Avans to'landi." },
};

export default function AdvanceDetailRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeAdvances} title="Avans">
      <AdvanceDetail />
    </AreaGuard>
  );
}

function AdvanceDetail() {
  const access = useAccess();
  const isRequester = useRequesterCheck();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const advancesQuery = useAdjustmentsQuery("advances");
  const mutation = useAdvanceAction();
  const [pending, setPending] = useState<AdvanceAction | null>(null);
  const advance = (advancesQuery.data ?? []).find((item) => item.id === id);
  const requester = isRequester(advance?.requestedBy?.id);
  const actions = advance
    ? getVisibleAdvanceActions(advance.status, {
        canApprove: access.can("financeApproveAdvance"),
        canPay: access.can("financePayAdvance"),
        isRequester: requester,
      })
    : null;
  const visible = (Object.keys(COPY) as AdvanceAction[]).filter((action) => actions?.[action]);

  async function confirm() {
    if (!advance || !pending) return;
    try {
      const result = await mutation.submit({ advanceId: advance.id, action: pending });
      if (!result) return;
      showFlash(COPY[pending].done);
      setPending(null);
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.financeAdvances}
      eyebrow="Avans"
      onRefresh={() => void advancesQuery.refetch()}
      refreshing={advancesQuery.isRefetching}
      title={advance ? advance.employee.name : "Avans"}
    >
      <QueryState queries={[advancesQuery]}>
        {!advance ? (
          <EmptyState description="Avans topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(advanceStatusLabel, advance.status)} tone={requestStatusTone[advance.status] ?? "info"} />
              <KeyValueList
                items={[
                  { label: "Xodim", value: advance.employee.name },
                  { label: "Summa", value: formatAmount(advance.amount) },
                  { label: "Sabab", value: advance.reason },
                  { label: "Oylik davri", value: advance.payrollPeriod ? formatMonth(advance.payrollPeriod.month) : "—" },
                ]}
              />
            </Card>
            <Section title="Jarayon">
              <Card>
                <KeyValueList
                  items={[
                    { label: "So'radi", value: `${advance.requestedBy?.name ?? "—"} · ${formatDateTime(advance.requestedAt)}` },
                    { label: "Tasdiqladi", value: advance.approvedAt ? `${advance.approvedBy?.name ?? "—"} · ${formatDateTime(advance.approvedAt)}` : "—" },
                    { label: "To'ladi", value: advance.paidAt ? `${advance.paidBy?.name ?? "—"} · ${formatDateTime(advance.paidAt)}` : "—" },
                  ]}
                />
              </Card>
            </Section>
            {requester && ["REQUESTED", "APPROVED"].includes(advance.status) ? (
              <Banner message="Bu so'rovni siz yaratgansiz: tasdiqlash va to'lashni boshqa mas'ul bajaradi." tone="info" />
            ) : null}
            {visible.length ? (
              <Section title="Amallar">
                {visible.map((action) => (
                  <Button
                    key={action}
                    label={COPY[action].label}
                    onPress={() => {
                      mutation.reset();
                      setPending(action);
                    }}
                    variant={COPY[action].destructive ? "danger" : "primary"}
                  />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel={pending ? COPY[pending].label : ""}
        description={pending && advance ? `${advance.employee.name} · ${formatAmount(advance.amount)}\n\n${COPY[pending].body}` : ""}
        destructive={pending ? COPY[pending].destructive : false}
        error={mutation.error}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
        pending={mutation.isPending}
        title={pending ? COPY[pending].title : ""}
        visible={pending !== null}
      />
    </Screen>
  );
}
