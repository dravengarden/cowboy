import type { RenderItem } from "../derive";
import { mcpIdentity, mcpPresentationIdentity } from "./presentation";

export type ToolItem = Extract<RenderItem, { kind: "tool" }>;

export interface ToolRun {
  key: string;
  server: string | null;
  tools: ToolItem[];
}

/** Group only an uninterrupted run of detail-bearing calls to the same MCP
 * server. Thought rows are commentary on the active operation and may sit
 * between calls; every other transcript item is an explicit boundary. */
export function toolRuns(items: RenderItem[]): ToolRun[] {
  const runs: ToolRun[] = [];
  let current: ToolRun | null = null;

  const flush = (): void => {
    if (current) runs.push(current);
    current = null;
  };

  for (const item of items) {
    if (item.kind === "thought" && current?.server) continue;
    if (item.kind !== "tool") {
      flush();
      continue;
    }
    const mcp = mcpIdentity(item.toolName, item.rawInput, item.title);
    if (item.rawInput === undefined && item.content === undefined && !mcp) {
      flush();
      continue;
    }
    const server = mcp ? mcpPresentationIdentity(mcp).split(":")[0]! : null;
    const active = current as ToolRun | null;
    if (server && active?.server === server) {
      active.tools.push(item);
      continue;
    }
    flush();
    current = { key: item.key, server, tools: [item] };
  }
  flush();
  return runs;
}
