import { expenseStatusLabel, getVisibleExpenseActions, labelStatus } from "@paypoq/shared";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { useRequesterCheck } from "@/features/finance/use-sod";
import { requestStatusTone } from "@/features/sales/format";
import { useAccess } from "@/lib/access/use-access";
import { useExpenseAction, useExpensesQuery, type ExpenseAction } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, KeyValueList, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount, formatDateTime } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

const ACTION_COPY: Record<ExpenseAction, { label: string; title: string; body: string; done: string; destructive?: boolean }> = {
  approve: { label: "Tasdiqlash", title: "Xarajatni tasdiqlaysizmi?", body: "Tasdiqlangan xarajat to'lovga tayyor bo'ladi.", done: "Xarajat tasdiqlandi." },
  reject: { label: "Rad etish", title: "Xarajatni rad etasizmi?", body: "Rad etilgan so'rovni qayta ochib bo'lmaydi.", done: "Xarajat rad etildi.", destructive: true },
  pay: { label: "To'landi deb belgilash", title: "To'lovni qayd etasizmi?", body: "Xarajat to'langan deb yoziladi va oylik xarajatga qo'shiladi.", done: "Xarajat to'landi." },
  cancel: { label: "Bekor qilish", title: "So'rovni bekor qilasizmi?", body: "Bekor qilingan so'rovni qayta tiklab bo'lmaydi.", done: "So'rov bekor qilindi.", destructive: true },
};

export default function ExpenseDetailRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeExpenses} title="Xarajat">
      <ExpenseDetail />
    </AreaGuard>
  );
}

function ExpenseDetail() {
  const access = useAccess();
  const isRequester = useRequesterCheck();
  const showFlash = useUiStore((state) => state.showFlash);
  const { id } = useLocalSearchParams<{ id: string }>();
  const expensesQuery = useExpensesQuery();
  const mutation = useExpenseAction();
  const [pending, setPending] = useState<ExpenseAction | null>(null);
  const expense = (expensesQuery.data?.items ?? []).find((item) => item.id === id);
  const requester = isRequester(expense?.requestedBy?.id);
  const actions = expense
    ? getVisibleExpenseActions(expense.status, {
        canApprove: access.can("financeApproveExpense"),
        canPay: access.can("financePayExpense"),
        isRequester: requester,
      })
    : null;
  const visible = (Object.keys(ACTION_COPY) as ExpenseAction[]).filter(
    (action) => actions?.[action] && (action !== "cancel" || access.can("financeCancelExpense")),
  );

  async function confirm() {
    if (!expense || !pending) return;
    try {
      const result = await mutation.submit({ expenseId: expense.id, action: pending });
      if (!result) return;
      showFlash(ACTION_COPY[pending].done);
      setPending(null);
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.financeExpenses}
      eyebrow="Xarajat"
      onRefresh={() => void expensesQuery.refetch()}
      refreshing={expensesQuery.isRefetching}
      title={expense ? formatAmount(expense.amount) : "Xarajat"}
    >
      <QueryState queries={[expensesQuery]}>
        {!expense ? (
          <EmptyState description="Xarajat topilmadi." title="Topilmadi" />
        ) : (
          <>
            <Card tone="accent">
              <Badge label={labelStatus(expenseStatusLabel, expense.status)} tone={requestStatusTone[expense.status] ?? "info"} />
              <KeyValueList
                items={[
                  { label: "Sabab", value: expense.reason },
                  { label: "Kategoriya", value: expense.category.name },
                  { label: "Summa", value: formatAmount(expense.amount) },
                ]}
              />
            </Card>
            <Section title="Jarayon">
              <Card>
                <KeyValueList
                  items={[
                    { label: "So'radi", value: `${expense.requestedBy?.name ?? "—"} · ${formatDateTime(expense.requestedAt)}` },
                    { label: "Tasdiqladi", value: expense.approvedAt ? `${expense.approvedBy?.name ?? "—"} · ${formatDateTime(expense.approvedAt)}` : "—" },
                    { label: "To'ladi", value: expense.paidAt ? `${expense.paidBy?.name ?? "—"} · ${formatDateTime(expense.paidAt)}` : "—" },
                    { label: "Bekor qilingan", value: expense.cancelledAt ? formatDateTime(expense.cancelledAt) : "—" },
                  ]}
                />
              </Card>
            </Section>
            {requester && ["REQUESTED", "APPROVED"].includes(expense.status) ? (
              <Banner message="Bu so'rovni siz yaratgansiz: tasdiqlash va to'lashni boshqa mas'ul bajaradi." tone="info" />
            ) : null}
            {visible.length ? (
              <Section title="Amallar">
                {visible.map((action) => (
                  <Button
                    key={action}
                    label={ACTION_COPY[action].label}
                    onPress={() => {
                      mutation.reset();
                      setPending(action);
                    }}
                    variant={ACTION_COPY[action].destructive ? "danger" : action === "approve" || action === "pay" ? "primary" : "secondary"}
                  />
                ))}
              </Section>
            ) : null}
          </>
        )}
      </QueryState>

      <ConfirmSheet
        confirmLabel={pending ? ACTION_COPY[pending].label : ""}
        description={pending && expense ? `${expense.reason} · ${formatAmount(expense.amount)}\n\n${ACTION_COPY[pending].body}` : ""}
        destructive={pending ? ACTION_COPY[pending].destructive : false}
        error={mutation.error}
        onCancel={() => setPending(null)}
        onConfirm={() => void confirm()}
        pending={mutation.isPending}
        title={pending ? ACTION_COPY[pending].title : ""}
        visible={pending !== null}
      />
    </Screen>
  );
}
