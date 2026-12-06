import { createContext, useContext } from "react";
import type { DesktopAttentionController } from "./useDesktopAttentionController";

export const DesktopAttentionContext = createContext<DesktopAttentionController | null>(null);

export function useDesktopAttention(): DesktopAttentionController | null {
  return useContext(DesktopAttentionContext);
}

/** Status line/Prompt summaries count snoozed requests too. Read this from
 * the same host, not a second attention inbox with a separate ordering. */
export function useDesktopAttentionSummary() {
  const attention = useDesktopAttention();
  return {
    count: attention?.partition.count ?? 0,
    snoozedCount: attention?.partition.snoozedCount ?? 0,
    elsewhere: attention?.partition.banner.length ?? 0,
    target: attention?.partition.target ?? null,
  };
}
