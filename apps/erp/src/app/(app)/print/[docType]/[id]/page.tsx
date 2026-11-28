import { Suspense } from "react";

import { ListPageSkeleton } from "~/components/skeleton";
import PrintDocumentClient from "./client";

export const instant = false;

export default function PrintDocumentPage() {
  return (
    <Suspense fallback={<ListPageSkeleton />}>
      <PrintDocumentClient />
    </Suspense>
  );
}
