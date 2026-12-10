import type { RenderItem } from "../derive";

export interface ToolRunInputs {
  group: readonly RenderItem[];
  desktop: boolean;
  openTool: (key: string) => void;
  selectedToolKey: string | null;
  locatedToolKey: string | null;
  streamingRowKey: string | null;
}

// Only the run containing a changed key should invalidate its wrapper.
// Tool rows do not read the session status, provider, task or fork state.
export function toolRunInputs(
  group: readonly RenderItem[],
  desktop: boolean,
  openTool: (key: string) => void,
  selectedToolKey: string | null,
  locatedToolKey: string | null,
  streamingRowKey: string | null,
): ToolRunInputs {
  const inRun = (key: string | null) =>
    key !== null && group.some((item) => item.key === key) ? key : null;
  return {
    group,
    desktop,
    openTool,
    selectedToolKey: inRun(selectedToolKey),
    locatedToolKey: inRun(locatedToolKey),
    streamingRowKey: inRun(streamingRowKey),
  };
}

// groupToolRuns produces new arrays; derive preserves unchanged RenderItems.
// Compare the ordered member identities, not just the first key or status.
export function sameToolRun(previous: ToolRunInputs, next: ToolRunInputs): boolean {
  return (
    previous.desktop === next.desktop &&
    previous.openTool === next.openTool &&
    previous.selectedToolKey === next.selectedToolKey &&
    previous.locatedToolKey === next.locatedToolKey &&
    previous.streamingRowKey === next.streamingRowKey &&
    previous.group.length === next.group.length &&
    previous.group.every((item, index) => item === next.group[index])
  );
}
