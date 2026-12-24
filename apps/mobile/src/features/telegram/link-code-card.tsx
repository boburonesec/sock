import type { TelegramLinkTokenCreated } from "@paypoq/shared";
import { StyleSheet, Text, View } from "react-native";

import { colors, radius, spacing, typography } from "@/shared/styles/theme";
import { Button } from "@/shared/ui/controls";
import { MutationError } from "@/shared/ui/feedback";
import { Card } from "@/shared/ui/lists";
import { formatDateTime } from "@/shared/utils/format";

interface LinkCodeCardProps {
  description: string;
  token: TelegramLinkTokenCreated | undefined | null;
  pending: boolean;
  error: unknown;
  onGenerate: () => void;
}

/**
 * One-time Telegram link code. The code is only shown once, as on Web; a new
 * code replaces the previous one on the server.
 */
export function LinkCodeCard({ description, token, pending, error, onGenerate }: LinkCodeCardProps) {
  return (
    <Card>
      <Text style={styles.description}>{description}</Text>
      {token ? (
        <View style={styles.codeBox}>
          <Text selectable style={styles.code}>{token.code}</Text>
          <Text style={styles.meta}>{`Amal qilish muddati: ${formatDateTime(token.expiresAt)}`}</Text>
        </View>
      ) : null}
      {error ? <MutationError error={error} /> : null}
      <Button
        icon="paper-plane-outline"
        label={token ? "Yangi kod yaratish" : "Telegram ulash kodini olish"}
        loading={pending}
        onPress={onGenerate}
        variant="secondary"
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  description: { color: colors.textMuted, fontSize: typography.body, lineHeight: 22 },
  codeBox: {
    alignItems: "center",
    gap: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: spacing.md,
  },
  code: { color: colors.text, fontSize: 28, fontWeight: "800", letterSpacing: 4 },
  meta: { color: colors.textMuted, fontSize: typography.caption },
});
