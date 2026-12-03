import type { Supplier } from "@paypoq/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { optionalText } from "@/features/sales/format";
import { useSaveSupplier, useSuppliersQuery } from "@/lib/api/finance";
import { routes } from "@/lib/routes";
import { Button, TextField } from "@/shared/ui/controls";
import { MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { useUiStore } from "@/stores/ui-store";

export default function SupplierFormRoute() {
  return (
    <AreaGuard area="finance" backTo={routes.financeSuppliers} endpoint="supplierCreate" title="Yetkazib beruvchi">
      <SupplierFormLoader />
    </AreaGuard>
  );
}

function SupplierFormLoader() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const suppliersQuery = useSuppliersQuery(Boolean(id));
  if (!id) return <SupplierForm />;
  const supplier = (suppliersQuery.data ?? []).find((item) => item.id === id);
  if (supplier) return <SupplierForm initial={supplier} />;
  return (
    <Screen backTo={routes.financeSuppliers} title="Tahrirlash">
      <QueryState queries={[suppliersQuery]}>
        <EmptyState description="Yetkazib beruvchi topilmadi." title="Topilmadi" />
      </QueryState>
    </Screen>
  );
}

function SupplierForm({ initial }: { initial?: Supplier }) {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const mutation = useSaveSupplier();
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [showErrors, setShowErrors] = useState(false);
  const nameError = !name.trim() ? "Nomi kiritilishi shart." : null;

  async function submit() {
    setShowErrors(true);
    if (nameError) return;
    try {
      const result = await mutation.submit({
        supplierId: initial?.id,
        payload: { name: name.trim(), phone: optionalText(phone), notes: optionalText(notes) },
      });
      if (!result) return;
      showFlash(initial ? "Profil yangilandi." : "Yetkazib beruvchi qo'shildi.");
      router.back();
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.financeSuppliers}
      eyebrow="Moliya"
      footer={<Button label={initial ? "O'zgarishni saqlash" : "Qo'shish"} loading={mutation.isPending} onPress={() => void submit()} />}
      title={initial ? "Profilni tahrirlash" : "Yangi yetkazib beruvchi"}
    >
      <TextField error={showErrors ? nameError : null} label="Nomi" onChangeText={setName} required value={name} />
      <TextField keyboardType="phone-pad" label="Telefon" onChangeText={setPhone} value={phone} />
      <TextField label="Izoh" multiline onChangeText={setNotes} value={notes} />
      {mutation.error ? <MutationError error={mutation.error} /> : null}
    </Screen>
  );
}
