import type { ReactNode } from "react";
import { WidgetOpenRefContext } from "../widgets/widgetOpenRefContext";
import { PinnedDocHostContext, type PinnedDocHost } from "./hostContext";

export function DocRefHost({ host, children }: { host: PinnedDocHost; children: ReactNode }) {
  return (
    <PinnedDocHostContext.Provider value={host}>
      <WidgetOpenRefContext.Provider value={host.open}>{children}</WidgetOpenRefContext.Provider>
    </PinnedDocHostContext.Provider>
  );
}
