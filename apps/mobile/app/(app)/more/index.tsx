import { useRouter } from "expo-router";

import { useAccess } from "@/lib/access/use-access";
import { isApiError } from "@/lib/api/errors";
import { useEmployeeMeQuery } from "@/lib/api/mobile-employee";
import { routes } from "@/lib/routes";
import { ActionTile, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";

export default function MoreScreen() {
  const router = useRouter();
  const meQuery = useEmployeeMeQuery();
  const access = useAccess();
  const managementTiles = [
    { area: "employees", icon: "people-outline", route: routes.employees, title: "Xodimlar", subtitle: "Xodimlar ro'yxati va profillari" },
    { area: "attendance", icon: "time-outline", route: routes.attendance, title: "Davomat", subtitle: "Oylik kirish-chiqish ma'lumotlari" },
    { area: "reports", icon: "bar-chart-outline", route: routes.reports, title: "Hisobotlar", subtitle: "Hisobot toifalari va so'nggilari" },
    { area: "audit", icon: "shield-checkmark-outline", route: routes.audit, title: "Audit jurnali", subtitle: "Muhim amallar tarixi" },
  ] as const;
  const visibleManagement = managementTiles.filter((tile) => access.area(tile.area).allowed);
  // Owners/managers without an employee profile have no personal payroll data.
  const hasEmployeeProfile = Boolean(meQuery.data) && !isApiError(meQuery.error, 403);

  return (
    <Screen
      onRefresh={() => void meQuery.refetch()}
      refreshing={meQuery.isRefetching}
      subtitle="Profil, boshqaruv va shaxsiy ma'lumotlar."
      title="Yana"
    >
      <Section title="Akkaunt">
        <ActionTile
          icon="person-outline"
          onPress={() => router.push(routes.profile)}
          subtitle="Ma'lumotlar va tizimdan chiqish"
          title="Profil"
        />
        <ActionTile
          icon="notifications-outline"
          onPress={() => router.push(routes.notifications)}
          subtitle="Shaxsiy bildirishnomalar"
          title="Bildirishnomalar"
        />
      </Section>

      {visibleManagement.length ? (
        <Section title="Boshqaruv">
          {visibleManagement.map((tile) => (
            <ActionTile
              icon={tile.icon}
              key={tile.area}
              onPress={() => router.push(tile.route)}
              subtitle={tile.subtitle}
              title={tile.title}
            />
          ))}
        </Section>
      ) : null}

      {hasEmployeeProfile ? (
        <Section title="Shaxsiy">
          <ActionTile
            icon="wallet-outline"
            onPress={() => router.push(routes.payroll)}
            subtitle="Oylik hisob-kitoblari"
            title="Oylik"
          />
          <ActionTile
            icon="list-outline"
            onPress={() => router.push(routes.activities)}
            subtitle="So'nggi faoliyatlar"
            title="Ishlar"
          />
          <ActionTile
            icon="cash-outline"
            onPress={() => router.push(routes.advances)}
            subtitle="Avans tarixi"
            title="Avanslar"
          />
        </Section>
      ) : null}
    </Screen>
  );
}
