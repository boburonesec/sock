import { useReportsQuery } from "@/lib/api/people";
import { routes } from "@/lib/routes";
import { Badge } from "@/shared/ui/feedback";
import { AreaGuard, QueryState } from "@/shared/ui/guard";
import { ListRow, Section } from "@/shared/ui/lists";
import { Screen } from "@/shared/ui/screen";
import { EmptyState } from "@/shared/ui/states";
import { formatDateTime } from "@/shared/utils/format";

export default function ReportsRoute() {
  return (
    <AreaGuard area="reports" backTo={routes.more} title="Hisobotlar">
      <Reports />
    </AreaGuard>
  );
}

function Reports() {
  const query = useReportsQuery();
  const data = query.data;

  return (
    <Screen
      backTo={routes.more}
      eyebrow="Boshqaruv"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      subtitle="Hisobot toifalari va so'nggi hisobotlar. Barcha qiymatlar tizimda hisoblanadi."
      title="Hisobotlar"
    >
      <QueryState queries={[query]}>
        {data ? (
          <>
            <Section title="Toifalar">
              {data.categoryCards.length === 0 ? <EmptyState description="Hisobot toifasi yo'q." title="Bo'sh" /> : null}
              {data.categoryCards.map((card) => (
                <ListRow
                  badge={<Badge label={card.status === "AVAILABLE" ? "Mavjud" : "Tez orada"} tone={card.status === "AVAILABLE" ? "success" : "info"} />}
                  key={card.id}
                  meta={card.lastUpdatedAt ? `Yangilangan: ${formatDateTime(card.lastUpdatedAt)}` : null}
                  subtitle={card.description}
                  title={card.name}
                  value={`${card.reportCount} ta`}
                />
              ))}
            </Section>
            {data.quickReports.length ? (
              <Section title="Tezkor hisobotlar">
                {data.quickReports.map((report) => (
                  <ListRow key={report.id} subtitle={report.description} title={report.label} />
                ))}
              </Section>
            ) : null}
            <Section title="So'nggi hisobotlar">
              {data.recentReports.length === 0 ? <EmptyState description="Hali hisobot yaratilmagan." title="Bo'sh" /> : null}
              {data.recentReports.map((report) => (
                <ListRow
                  key={report.id}
                  meta={report.owner}
                  subtitle={`${report.category} · ${formatDateTime(report.updatedAt)}`}
                  title={report.name}
                  value={report.status}
                />
              ))}
            </Section>
          </>
        ) : null}
      </QueryState>
    </Screen>
  );
}
