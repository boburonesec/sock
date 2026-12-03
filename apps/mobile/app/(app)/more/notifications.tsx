import { useState } from "react";

import { useMarkNotificationRead, useNotificationsQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Button } from "@/shared/ui/controls";
import { Badge, MutationError } from "@/shared/ui/feedback";
import { QueryState } from "@/shared/ui/guard";
import { ListRow } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatDateTime } from "@/shared/utils/format";

/** Personal notifications: every authenticated user sees only their own (API-scoped). */
export default function NotificationsScreen() {
  const query = useNotificationsQuery();
  const markRead = useMarkNotificationRead();
  const [busyId, setBusyId] = useState<string | null>(null);
  const items = query.data ?? [];
  const unread = items.filter((item) => !item.readAt).length;

  async function read(id: string) {
    setBusyId(id);
    try {
      await markRead.submit(id);
    } catch {
      // MutationError shows the API message.
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Screen
      backTo={routes.more}
      eyebrow="Akkaunt"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      subtitle={unread ? `${unread} ta o'qilmagan` : "Barchasi o'qilgan"}
      title="Bildirishnomalar"
    >
      {markRead.error ? <MutationError error={markRead.error} /> : null}
      <QueryState queries={[query]}>
        {items.length === 0 ? <EmptyState description="Yangi bildirishnoma yo'q." title="Bo'sh" /> : null}
        {items.map((item) => (
          <ListRow
            badge={item.readAt ? undefined : <Badge label="Yangi" tone="info" />}
            footer={
              item.readAt ? undefined : (
                <Button
                  label="O'qildi deb belgilash"
                  loading={busyId === item.id}
                  onPress={() => void read(item.id)}
                  variant="secondary"
                />
              )
            }
            key={item.id}
            meta={formatDateTime(item.createdAt)}
            subtitle={item.body}
            title={item.title}
          />
        ))}
      </QueryState>
    </Screen>
  );
}
