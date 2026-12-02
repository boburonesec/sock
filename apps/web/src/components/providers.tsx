"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { useEffect, useState, useSyncExternalStore } from "react";
import { getApiContextGeneration, subscribeApiContext, subscribeApiContextInvalidation } from "@/lib/api/client";

function ContextBoundary({ children }: { children: React.ReactNode }) {
  const generation = useSyncExternalStore(subscribeApiContext, getApiContextGeneration, () => 0);
  return <div key={generation} className="contents">{children}</div>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  useEffect(() => subscribeApiContextInvalidation(() => {
    void queryClient.cancelQueries();
    queryClient.clear();
  }), [queryClient]);
  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem={false}>
      <QueryClientProvider client={queryClient}><ContextBoundary>{children}</ContextBoundary></QueryClientProvider>
    </ThemeProvider>
  );
}
