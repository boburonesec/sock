import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { optionalText } from "@/features/sales/format";
import { useClientsQuery, useSaveClient } from "@/lib/api/sales";
import { routes } from "@/lib/routes";
import { Button, TextField } from "@/shared/ui/controls";
import { MutationError } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { useUiStore } from "@/stores/ui-store";

export default function ClientFormRoute() {
  return (
    <AreaGuard area="sales" backTo={routes.salesClients} endpoint="salesCreateClient" title="Mijoz">
      <ClientFormLoader />
    </AreaGuard>
  );
}

function ClientFormLoader() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const clientsQuery = useClientsQuery(Boolean(id));
  if (!id) return <ClientForm />;
  const client = (clientsQuery.data ?? []).find((item) => item.id === id);
  if (client) return <ClientForm initial={client} />;
  return (
    <Screen backTo={routes.salesClients} title="Mijozni tahrirlash">
      <QueryState queries={[clientsQuery]}>
        <EmptyState description="Mijoz topilmadi." title="Topilmadi" />
      </QueryState>
    </Screen>
  );
}

function ClientForm({
  initial,
}: {
  initial?: { id: string; name: string; phone: string | null; address: string | null; notes: string | null };
}) {
  const router = useRouter();
  const showFlash = useUiStore((state) => state.showFlash);
  const mutation = useSaveClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [showErrors, setShowErrors] = useState(false);
  const nameError = !name.trim() ? "Mijoz nomi kiritilishi shart." : null;

  async function submit() {
    setShowErrors(true);
    if (nameError) return;
    try {
      const result = await mutation.submit({
        clientId: initial?.id,
        payload: {
          name: name.trim(),
          phone: optionalText(phone),
          address: optionalText(address),
          notes: optionalText(notes),
        },
      });
      if (!result) return;
      showFlash(initial ? "Mijoz ma'lumotlari yangilandi." : "Yangi mijoz qo'shildi.");
      router.back();
    } catch {
      // MutationError shows the API message.
    }
  }

  return (
    <Screen
      backTo={routes.salesClients}
      eyebrow="Savdo"
      footer={
        <Button
          label={initial ? "O'zgarishni saqlash" : "Mijoz qo'shish"}
          loading={mutation.isPending}
          onPress={() => void submit()}
        />
      }
      title={initial ? "Mijozni tahrirlash" : "Yangi mijoz"}
    >
      <TextField error={showErrors ? nameError : null} label="Nomi" onChangeText={setName} required value={name} />
      <TextField keyboardType="phone-pad" label="Telefon" onChangeText={setPhone} placeholder="+998 90 123 45 67" value={phone} />
      <TextField label="Manzil" onChangeText={setAddress} value={address} />
      <TextField label="Izoh" multiline onChangeText={setNotes} value={notes} />
      {mutation.error ? <MutationError error={mutation.error} /> : null}
    </Screen>
  );
}
