import { Suspense } from "react";

import { ListPageSkeleton } from "~/components/skeleton";
import PlatformAdminClient from "./client";

export const instant = false;

export default function PlatformAdminPage() {
  return (
    <Suspense fallback={<ListPageSkeleton />}>
      <PlatformAdminClient />
    </Suspense>
  );
}
