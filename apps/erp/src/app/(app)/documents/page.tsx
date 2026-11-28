import { Suspense } from "react";
import { dehydrate, HydrationBoundary } from "@tanstack/react-query";

import { ListPageSkeleton } from "~/components/skeleton";
import { getQueryClient } from "~/trpc/query-client";
import { trpc } from "~/trpc/server";
import DocumentsHubClient from "./client";

export const instant = false;

export default function DocumentsPage() {
  return (
    <Suspense fallback={<ListPageSkeleton />}>
      <DocumentsPrefetch />
    </Suspense>
  );
}

async function DocumentsPrefetch() {
  const queryClient = getQueryClient();

  try {
    await Promise.all([
      queryClient.prefetchQuery(
        trpc.rag.listDocuments.queryOptions({ limit: 40 }),
      ),
      queryClient.prefetchQuery(
        trpc.rag.listIngestionJobs.queryOptions({ limit: 15 }),
      ),
    ]);
  } catch {
    // Non-fatal SSR prefetch fallback
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <DocumentsHubClient />
    </HydrationBoundary>
  );
}
