import { useRouter } from "expo-router";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAccess } from "@/lib/access/use-access";
import { useSalesSummaryQuery } from "@/lib/api/manager-dashboard";
import { routes } from "@/lib/routes";
import { colors, radius, spacing, typography } from "@/shared/styles/theme";
import { AccessDeniedState, InfoCard, KpiGrid } from "@/shared/ui/dashboard";
import { ActionTile } from "@/shared/ui/lists";
import { EmptyState, ErrorState, LoadingState, ScreenHeader } from "@/shared/ui/states";
import { formatAmount, formatDate, formatStatus } from "@/shared/utils/format";

export default function SalesSummaryScreen() {
  const router = useRouter();
  const canView = useAccess().area("sales").allowed;
  const summaryQuery = useSalesSummaryQuery(canView);
  const data = summaryQuery.data;

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={summaryQuery.isRefetching}
            tintColor={colors.accent}
            onRefresh={() => void summaryQuery.refetch()}
          />
        }
      >
        <ScreenHeader
          eyebrow="Boshqaruv"
          title="Savdo"
          subtitle="Savdo ko'rsatkichlari, asosiy mijozlar va so'nggi buyurtmalar."
        />

        {!canView ? <AccessDeniedState /> : null}
        {canView ? (
          <View style={styles.tiles}>
            <ActionTile icon="receipt-outline" onPress={() => router.push(routes.salesOrders)} primary subtitle="Yaratish, tahrirlash, yetkazish" title="Buyurtmalar" />
            <ActionTile icon="people-outline" onPress={() => router.push(routes.salesClients)} subtitle="Mijozlar va Telegram ulash" title="Mijozlar" />
            <ActionTile icon="cash-outline" onPress={() => router.push(routes.salesPayments)} subtitle="Qabul qilish va bekor qilish" title="To'lovlar" />
            <ActionTile icon="alert-circle-outline" onPress={() => router.push(routes.salesDebts)} subtitle="Mijozlar qarzdorligi" title="Qarzdorlik" />
          </View>
        ) : null}
        {canView && summaryQuery.isLoading ? <LoadingState /> : null}
        {canView && summaryQuery.isError ? (
          <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />
        ) : null}

        {canView && data ? (
          <>
            <KpiGrid
              items={[
                { label: "Mijozlar", value: data.kpis.clientCount },
                { label: "Faol buyurtmalar", value: data.kpis.activeOrderCount },
                { label: "Oylik savdo", value: formatAmount(data.kpis.monthlySales) },
                {
                  label: "Mijoz qarzi",
                  value: formatAmount(data.kpis.totalClientDebt),
                  tone: "warning",
                },
              ]}
            />

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{"Asosiy mijozlar"}</Text>
              {data.topClients.length ? (
                data.topClients.map((client) => (
                  <InfoCard
                    key={client.client.id}
                    title={client.client.name}
                    subtitle={`To'langan ${formatAmount(client.totalPaid)} / qarz ${formatAmount(client.debt)}`}
                    right={formatAmount(client.totalOrders)}
                  />
                ))
              ) : (
                <EmptyState title="Mijoz yo'q" description="Asosiy mijozlar ma'lumoti topilmadi." />
              )}
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>{"So'nggi buyurtmalar"}</Text>
              {data.recentOrders.length ? (
                data.recentOrders.map((order) => (
                  <InfoCard
                    onPress={() => router.push({ pathname: "/(app)/sales/orders/[id]", params: { id: order.id } })}
                    key={order.id}
                    title={order.orderNumber}
                    subtitle={`${order.client.name} / ${formatDate(order.createdAt)} / ${formatStatus(order.paymentStatus)}`}
                    right={formatAmount(order.totalAmount)}
                  />
                ))
              ) : (
                <EmptyState title="Buyurtma yo'q" description="So'nggi buyurtma topilmadi." />
              )}
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    gap: spacing.lg,
    padding: spacing.xl,
  },
  tiles: {
    gap: spacing.sm,
  },
  section: {
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.surfaceRaised,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: "800",
  },
});
