import type { TelegramLinkTokenCreated } from "@paypoq/shared";
import { Link } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { LinkCodeCard } from "@/features/telegram/link-code-card";
import { isApiError } from "@/lib/api/errors";
import { useEmployeeMeQuery } from "@/lib/api/mobile-employee";
import { useMyLinkToken } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { colors, radius, spacing, typography } from "@/shared/styles/theme";
import { BackButton } from "@/shared/ui/screen";
import { EmptyState, ErrorState, LoadingState, ScreenHeader } from "@/shared/ui/states";
import { formatDate, formatStatus } from "@/shared/utils/format";
import { useAuthStore } from "@/stores/auth-store";

export default function ProfileScreen() {
  const meQuery = useEmployeeMeQuery();
  const logout = useAuthStore((state) => state.logout);
  const sessionError = useAuthStore((state) => state.sessionError);
  const factoryPreferenceError = useAuthStore((state) => state.factoryPreferenceError);
  const currentUser = useAuthStore((state) => state.currentUser);
  const activeFactoryId = useAuthStore((state) => state.activeFactoryId);
  const accessibleFactories = useAuthStore((state) => state.accessibleFactories);
  const setActiveFactory = useAuthStore((state) => state.setActiveFactory);
  const myLinkToken = useMyLinkToken();
  const [telegramToken, setTelegramToken] = useState<TelegramLinkTokenCreated | null>(null);

  async function generateTelegramCode() {
    try {
      const created = await myLinkToken.submit(undefined);
      if (created) setTelegramToken(created);
    } catch {
      // Rendered by LinkCodeCard.
    }
  }
  const factorySwitcher =
    accessibleFactories.length > 1 ? (
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Korxonaga kirish ruxsatlari</Text>
        {accessibleFactories.map((factory) => {
          const isActive = factory.id === activeFactoryId;

          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              key={factory.id}
              onPress={() => setActiveFactory(factory.id)}
              style={({ pressed }) => [
                styles.secondaryButton,
                styles.factoryRow,
                isActive && styles.factoryRowActive,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.secondaryButtonText}>{factory.name}</Text>
              {isActive ? <Text style={styles.factoryActiveText}>Tanlangan</Text> : null}
            </Pressable>
          );
        })}
      </View>
    ) : null;
  const hasNoEmployeeProfile = isApiError(meQuery.error, 403);

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={meQuery.isRefetching}
            tintColor={colors.accent}
            onRefresh={() => void meQuery.refetch()}
          />
        }
      >
        <BackButton backTo={routes.more} />
        <ScreenHeader
          eyebrow="Profil"
          title="Xodim profili"
          subtitle="Ma'lumotlar faqat o'qish uchun."
        />

        {meQuery.isLoading ? <LoadingState /> : null}

        {meQuery.isError && !hasNoEmployeeProfile ? (
          <ErrorState error={meQuery.error} onRetry={() => void meQuery.refetch()} />
        ) : null}

        {currentUser ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Akkaunt</Text>
            <InfoRow label="Ism" value={currentUser.name} />
            <InfoRow label="Email" value={currentUser.email} />
            <InfoRow label="Holat" value={formatStatus(currentUser.status)} />
          </View>
        ) : null}
        {factorySwitcher}
        {factoryPreferenceError || sessionError ? <Text style={styles.rowValue}>{factoryPreferenceError ?? sessionError}</Text> : null}
        {currentUser ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Telegram</Text>
            <LinkCodeCard
              description="Shaxsiy Telegram bildirishnomalarini olish uchun botga shu bir martalik kodni yuboring."
              error={myLinkToken.error}
              onGenerate={() => void generateTelegramCode()}
              pending={myLinkToken.isPending}
              token={telegramToken}
            />
          </View>
        ) : null}
        <LogoutButton disabled={false} onPress={logout} />

        {meQuery.data ? (
          <>
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Xodim</Text>
              <InfoRow label="F.I.Sh." value={meQuery.data.employee.name} />
              <InfoRow
                label="Holat"
                value={formatStatus(meQuery.data.employee.status)}
              />
              <InfoRow
                label="Yaratilgan"
                value={formatDate(meQuery.data.employee.createdAt)}
              />
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Korxona</Text>
              <InfoRow label="Fabrika" value={meQuery.data.factory.name} />
              <InfoRow label="Korxona" value={meQuery.data.tenant.name} />
            </View>

            <Link asChild href={routes.advances}>
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.secondaryButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={styles.secondaryButtonText}>
                  {"Avanslar tarixini ko'rish"}
                </Text>
              </Pressable>
            </Link>

          </>
        ) : null}

        {!meQuery.isLoading && !meQuery.isError && !meQuery.data ? (
          <EmptyState
            title="Profil topilmadi"
            description="Xodim profilingiz hozircha ko'rinmayapti."
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function LogoutButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.logoutButton,
        pressed && !disabled && styles.buttonPressed,
        disabled && styles.buttonDisabled,
      ]}
    >
      {disabled ? (
        <ActivityIndicator color={colors.text} />
      ) : (
        <Text style={styles.logoutText}>Chiqish</Text>
      )}
    </Pressable>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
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
  section: {
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    backgroundColor: colors.surface,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: "800",
  },
  row: {
    gap: spacing.xs,
  },
  rowLabel: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontWeight: "700",
  },
  rowValue: {
    color: colors.text,
    fontSize: typography.body,
    lineHeight: 22,
  },
  secondaryButton: {
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceRaised,
  },
  factoryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
  },
  factoryRowActive: {
    borderColor: colors.accent,
  },
  factoryActiveText: {
    color: colors.accent,
    fontSize: typography.caption,
    fontWeight: "800",
  },
  secondaryButtonText: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: "800",
  },
  logoutButton: {
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  logoutText: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: "800",
  },
  buttonPressed: {
    opacity: 0.82,
  },
  buttonDisabled: {
    opacity: 0.55,
  },
});
