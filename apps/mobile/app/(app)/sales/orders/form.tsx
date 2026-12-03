import {
  formatVariantLabel,
  isOrderEditable,
  isPositiveDecimalString,
  normalizeDecimalInput,
  parsePositiveInteger,
  type SalesOrder,
} from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { optionalText, parseIsoDateInput } from "@/features/sales/format";
import { useActivePriceQuery, useClientsQuery, useOrdersQuery, useSaveOrder } from "@/lib/api/sales";
import { useCatalogProductsQuery } from "@/lib/api/warehouse";
import { routes } from "@/lib/routes";
import { colors, spacing, typography } from "@/shared/styles/theme";
import { Button, SelectField, TextField, type SelectOption } from "@/shared/ui/controls";
import { Banner, MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatAmount } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

export default function OrderFormRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesOrders} endpoint="salesCreateOrder" title="Buyurtma">
      <OrderFormLoader />
    </AreaGuard>
  );
}

function OrderFormLoader() {
  const { id, clientId } = useLocalSearchParams<{ id?: string; clientId?: string }>();
  const ordersQuery = useOrdersQuery(Boolean(id));
  if (!id) return <OrderForm initialClientId={clientId} />;
  const order = (ordersQuery.data ?? []).find((item) => item.id === id);
  if (order && isOrderEditable(order.status)) return <OrderForm order={order} />;
  return (
    <Screen backTo={routes.salesOrders} title="Buyurtmani tahrirlash">
      <QueryState queries={[ordersQuery]}>
        <EmptyState
          description={order ? "Bu holatdagi buyurtmani tahrirlab bo'lmaydi." : "Buyurtma topilmadi."}
          title="Tahrirlash mumkin emas"
        />
      </QueryState>
    </Screen>
  );
}

interface ItemDraft {
  key: number;
  productVariantId: string;
  quantity: string;
  unitPrice: string;
}

let itemSequence = 0;
const newItem = (partial: Partial<ItemDraft> = {}): ItemDraft => ({
  key: ++itemSequence,
  productVariantId: "",
  quantity: "1",
  unitPrice: "",
  ...partial,
});

function OrderForm({ order, initialClientId }: { order?: SalesOrder; initialClientId?: string }) {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const clientsQuery = useClientsQuery();
  const productsQuery = useCatalogProductsQuery();
  const mutation = useSaveOrder();
  const [clientId, setClientId] = useState(order?.client.id ?? initialClientId ?? "");
  const [deadline, setDeadline] = useState(order?.deadline ? order.deadline.slice(0, 10) : "");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>(
    order
      ? order.items.map((item) =>
          newItem({ productVariantId: item.productVariant.id, quantity: String(item.quantity), unitPrice: item.unitPrice }),
        )
      : [newItem()],
  );
  const [showErrors, setShowErrors] = useState(false);

  const clientOptions: SelectOption[] = (clientsQuery.data ?? [])
    .filter((client) => client.status === "ACTIVE" || client.id === order?.client.id)
    .map((client) => ({ value: client.id, label: client.name, description: client.phone ?? undefined }));
  const variantOptions: SelectOption[] = (productsQuery.data ?? []).flatMap((product) =>
    product.variants.map((variant) => ({ value: variant.id, label: formatVariantLabel(variant) })),
  );

  const itemErrors = items.map((item) => ({
    variant: !item.productVariantId ? "Mahsulot varianti tanlanishi shart." : null,
    quantity: parsePositiveInteger(item.quantity) === null ? "Miqdor 1 dan katta butun son bo'lishi kerak." : null,
    unitPrice:
      item.unitPrice.trim() && !isPositiveDecimalString(normalizeDecimalInput(item.unitPrice) ?? "")
        ? "Birlik narx musbat bo'lishi kerak."
        : null,
  }));
  const errors = {
    client: !clientId ? "Mijoz tanlanishi shart." : null,
    deadline: deadline.trim() && !parseIsoDateInput(deadline) ? "Sana YYYY-MM-DD formatida bo'lishi kerak." : null,
    items: itemErrors.some((item) => item.variant || item.quantity || item.unitPrice) ? "items" : null,
  };

  function updateItem(key: number, patch: Partial<ItemDraft>) {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  async function submit() {
    setShowErrors(true);
    mutation.reset();
    if (errors.client || errors.deadline || errors.items) return;
    try {
      const result = await mutation.submit({
        orderId: order?.id,
        payload: {
          clientId,
          deadline: parseIsoDateInput(deadline),
          note: optionalText(note),
          items: items.map((item) => ({
            productVariantId: item.productVariantId,
            quantity: parsePositiveInteger(item.quantity) ?? 0,
            // Empty price → the API applies the active (historical) price.
            unitPrice: item.unitPrice.trim() ? normalizeDecimalInput(item.unitPrice) : null,
          })),
        },
      });
      if (!result) return;
      showFlash(order ? "Buyurtma yangilandi." : `Buyurtma ${result.orderNumber} yaratildi.`);
      if (order) router.back();
      else router.replace({ pathname: "/(app)/sales/orders/[id]", params: { id: result.id } });
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.salesOrders}
      eyebrow="Savdo"
      footer={
        <Button
          label={order ? "O'zgarishni saqlash" : "Buyurtma yaratish"}
          loading={mutation.isPending}
          onPress={() => void submit()}
        />
      }
      subtitle="Jami summa va narxlar tizimda hisoblanadi va buyurtmada saqlanadi."
      title={order ? `${order.orderNumber} — tahrirlash` : "Yangi buyurtma"}
    >
      <QueryState queries={[clientsQuery, productsQuery]}>
        <SelectField
          emptyText="Faol mijoz yo'q. Avval mijoz qo'shing."
          error={showErrors ? errors.client : null}
          label="Mijoz"
          onChange={setClientId}
          options={clientOptions}
          required
          value={clientId}
        />
        <TextField
          error={showErrors ? errors.deadline : null}
          keyboardType="numbers-and-punctuation"
          label="Muddat (ixtiyoriy)"
          onChangeText={setDeadline}
          placeholder="YYYY-MM-DD"
          value={deadline}
        />

        <Section title="Mahsulotlar">
          {items.map((item, index) => (
            <OrderItemEditor
              canRemove={items.length > 1}
              errors={showErrors ? itemErrors[index] : undefined}
              index={index}
              item={item}
              key={item.key}
              onChange={(patch) => updateItem(item.key, patch)}
              onRemove={() => setItems((current) => current.filter((entry) => entry.key !== item.key))}
              variantOptions={variantOptions}
            />
          ))}
          <Button
            icon="add-outline"
            label="Mahsulot qo'shish"
            onPress={() => setItems((current) => [...current, newItem()])}
            variant="secondary"
          />
        </Section>

        <TextField label="Izoh" multiline onChangeText={setNote} placeholder="Ixtiyoriy izoh" value={note} />
        {mutation.error ? <MutationError error={mutation.error} /> : null}
      </QueryState>
    </Screen>
  );
}

function OrderItemEditor({
  item,
  index,
  errors,
  variantOptions,
  canRemove,
  onChange,
  onRemove,
}: {
  item: ItemDraft;
  index: number;
  errors?: { variant: string | null; quantity: string | null; unitPrice: string | null };
  variantOptions: SelectOption[];
  canRemove: boolean;
  onChange: (patch: Partial<ItemDraft>) => void;
  onRemove: () => void;
}) {
  const priceQuery = useActivePriceQuery(item.productVariantId);
  const activePrice = priceQuery.data?.amount ?? null;
  const priceMissing = Boolean(item.productVariantId) && priceQuery.isSuccess && !activePrice;

  return (
    <Card>
      <View style={styles.itemHeader}>
        <Text style={styles.itemTitle}>{`${index + 1}-mahsulot`}</Text>
      </View>
      <SelectField
        emptyText="Mahsulot varianti yo'q."
        error={errors?.variant}
        label="Variant"
        onChange={(value) => onChange({ productVariantId: value, unitPrice: "" })}
        options={variantOptions}
        required
        value={item.productVariantId}
      />
      <TextField
        error={errors?.quantity}
        keyboardType="number-pad"
        label="Miqdor (dona)"
        onChangeText={(quantity) => onChange({ quantity })}
        required
        value={item.quantity}
      />
      <TextField
        error={errors?.unitPrice}
        hint={
          activePrice
            ? `Joriy narx: ${formatAmount(activePrice)}. Bo'sh qoldirilsa shu narx qo'llanadi.`
            : priceQuery.isFetching
              ? "Joriy narx yuklanmoqda…"
              : null
        }
        keyboardType="decimal-pad"
        label="Birlik narx"
        onChangeText={(unitPrice) => onChange({ unitPrice })}
        placeholder={activePrice ?? "Narx kiriting"}
        value={item.unitPrice}
      />
      {priceMissing && !item.unitPrice.trim() ? (
        <Banner message="Bu variant uchun faol narx yo'q — narxni qo'lda kiriting." tone="warning" />
      ) : null}
      {canRemove ? <Button icon="trash-outline" label="Olib tashlash" onPress={onRemove} variant="danger" /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  itemHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.xs },
  itemTitle: { color: colors.text, fontSize: typography.body, fontWeight: "800" },
});
