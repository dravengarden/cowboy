import { lazy, Suspense } from "react";
import { useMobileDocRequest } from "./navigation";

const MobilePinnedDocSheet = lazy(() => import("./MobilePinnedDocSheet"));

export function MobilePinnedDocSheetHost() {
  const request = useMobileDocRequest();
  return request ? (
    <Suspense fallback={null}>
      <MobilePinnedDocSheet request={request} />
    </Suspense>
  ) : null;
}
