import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { ListPageSkeleton } from "~/components/skeleton";
import { getQueryClient } from "~/trpc/query-client";
import { trpc } from "~/trpc/server";
import MarketingHubClient from "./client";

export const instant = false;

export default function MarketingPage() {
  return (
    <Suspense fallback={<ListPageSkeleton />}>
      <MarketingPrefetch />
    </Suspense>
  );
}

async function MarketingPrefetch() {
  const queryClient = getQueryClient();

  try {
    await queryClient.prefetchQuery(trpc.campaigns.overviewKpis.queryOptions());
    await queryClient.prefetchQuery(
      trpc.campaigns.listCustomerProfiles.queryOptions({ limit: 100 }),
    );
    await queryClient.prefetchQuery(
      trpc.campaigns.listCampaigns.queryOptions(),
    );
  } catch {
    // Non-fatal SSR prefetch fallback
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <MarketingHubClient />
    </HydrationBoundary>
  );
}
