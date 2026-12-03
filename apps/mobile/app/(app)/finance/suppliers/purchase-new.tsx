import { isPositiveDecimalString, normalizeDecimalInput } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { optionalText, parseIsoDateInput } from "@/features/sales/format";
import { useCreateSupplierPurchase, useSuppliersQuery } from "@/lib/api/finance";
import { useCatalogMaterialsQuery } from "@/lib/api/warehouse";
import { routes } from "@/lib/routes";
import { Button, SelectField, TextField } from "@/shared/ui/controls";
import { Banner, ConfirmSheet } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Card, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { formatAmount } from "@/shared/utils/format";
import { useUiStore } from "@/stores/ui-store";

interface ItemDraft {
  key: number;
  materialId: string;
  quantity: string;
  unit: string;
  unitPrice: string;
}

let sequence = 0;
const newItem = (): ItemDraft => ({ key: ++sequence, materialId: "", quantity: "", unit: "kg", unitPrice: "" });

export default function NewPurchaseRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeSuppliers} endpoint="supplierCreatePurchase" title="Xarid kiritish">
      <NewPurchase />
    </AreaGuard>
  );
}

function NewPurchase() {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const params = useLocalSearchParams<{ supplierId?: string }>();
  const suppliersQuery = useSuppliersQuery();
  const materialsQuery = useCatalogMaterialsQuery();
  const mutation = useCreateSupplierPurchase();
  const [supplierId, setSupplierId] = useState(params.supplierId ?? "");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [note, setNote] = useState("");
  const [items, setItems] = useState<ItemDraft[]>([newItem()]);
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const supplierOptions = (suppliersQuery.data ?? [])
    .filter((supplier) => supplier.status === "ACTIVE")
    .map((supplier) => ({ value: supplier.id, label: supplier.name }));
  const materialOptions = (materialsQuery.data ?? []).map((material) => ({ value: material.id, label: material.name }));
  const itemErrors = items.map((item) => ({
    material: !item.materialId ? "Material tanlanishi shart." : null,
    quantity: !isPositiveDecimalString(normalizeDecimalInput(item.quantity) ?? "") ? "Miqdor musbat bo'lishi kerak." : null,
    unit: !item.unit.trim() ? "Birlik kiritilishi shart." : null,
    unitPrice: !isPositiveDecimalString(normalizeDecimalInput(item.unitPrice) ?? "") ? "Birlik narx musbat bo'lishi kerak." : null,
  }));
  const errors = {
    supplier: !supplierId ? "Yetkazib beruvchi tanlanishi shart." : null,
    date: purchaseDate.trim() && !parseIsoDateInput(purchaseDate) ? "Sana YYYY-MM-DD formatida bo'lishi kerak." : null,
    items: itemErrors.some((item) => Object.values(item).some(Boolean)),
  };
  const update = (key: number, patch: Partial<ItemDraft>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  async function submit() {
    try {
      const result = await mutation.submit({
        supplierId,
        purchaseDate: parseIsoDateInput(purchaseDate),
        note: optionalText(note),
        items: items.map((item) => ({
          materialId: item.materialId,
          quantity: normalizeDecimalInput(item.quantity) ?? "",
          unit: item.unit.trim(),
          unitPrice: normalizeDecimalInput(item.unitPrice) ?? "",
        })),
      });
      if (!result) return;
      setConfirming(false);
      showFlash(`${result.purchaseNumber} xaridi kiritildi: ${formatAmount(result.totalAmount)}.`);
      router.back();
    } catch {
      // Shown in the sheet.
    }
  }

  return (
    <Screen
      backTo={routes.financeSuppliers}
      eyebrow="Moliya"
      footer={
        <Button
          label="Tekshirish va saqlash"
          onPress={() => {
            setShowErrors(true);
            mutation.reset();
            if (!errors.supplier && !errors.date && !errors.items) setConfirming(true);
          }}
        />
      }
      subtitle="Xarid yetkazib beruvchi qarzini oshiradi. Ombor qoldig'i material qabul qilish orqali alohida kiritiladi."
      title="Xarid kiritish"
    >
      <QueryState queries={[suppliersQuery, materialsQuery]}>
        <SelectField
          emptyText="Faol yetkazib beruvchi yo'q."
          error={showErrors ? errors.supplier : null}
          label="Yetkazib beruvchi"
          onChange={setSupplierId}
          options={supplierOptions}
          required
          value={supplierId}
        />
        <TextField
          error={showErrors ? errors.date : null}
          hint="Bo'sh qoldirilsa bugungi sana yoziladi."
          keyboardType="numbers-and-punctuation"
          label="Xarid sanasi"
          onChangeText={setPurchaseDate}
          placeholder="YYYY-MM-DD"
          value={purchaseDate}
        />
        <Section title="Materiallar">
          {items.map((item, index) => (
            <Card key={item.key}>
              <SelectField
                error={showErrors ? itemErrors[index]?.material : null}
                label={`${index + 1}. Material`}
                onChange={(materialId) => update(item.key, { materialId })}
                options={materialOptions}
                required
                value={item.materialId}
              />
              <TextField error={showErrors ? itemErrors[index]?.quantity : null} keyboardType="decimal-pad" label="Miqdor" onChangeText={(quantity) => update(item.key, { quantity })} required value={item.quantity} />
              <TextField autoCapitalize="none" error={showErrors ? itemErrors[index]?.unit : null} label="Birlik" onChangeText={(unit) => update(item.key, { unit })} placeholder="kg" required value={item.unit} />
              <TextField error={showErrors ? itemErrors[index]?.unitPrice : null} keyboardType="decimal-pad" label="Birlik narx" onChangeText={(unitPrice) => update(item.key, { unitPrice })} required value={item.unitPrice} />
              {items.length > 1 ? (
                <Button icon="trash-outline" label="Olib tashlash" onPress={() => setItems((current) => current.filter((entry) => entry.key !== item.key))} variant="danger" />
              ) : null}
            </Card>
          ))}
          <Button icon="add-outline" label="Material qo'shish" onPress={() => setItems((current) => [...current, newItem()])} variant="secondary" />
        </Section>
        <TextField label="Izoh" multiline onChangeText={setNote} value={note} />
        <Banner message="Yakuniy summani server satrlardan hisoblaydi." tone="info" />
      </QueryState>

      <ConfirmSheet
        confirmLabel="Ha, saqlash"
        description={`${supplierOptions.find((option) => option.value === supplierId)?.label ?? ""} · ${parseIsoDateInput(purchaseDate) ?? "bugun"} · ${items.length} ta material.\nServer yakuniy summani hisoblaydi va bu summa yetkazib beruvchi qarzini oshiradi; ombor qoldig'i o'zgarmaydi.`}
        error={mutation.error}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        pending={mutation.isPending}
        title="Xaridni saqlaysizmi?"
        visible={confirming}
      />
    </Screen>
  );
}
