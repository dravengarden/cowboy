// The conversation around the published HTML widget: the person's request,
// the agent's tool calls and its reply. Typed with the transcript's own types.
import type { ContentChunk, RenderItem } from "cowboy-web/components";
import type { SurfaceProfile } from "cowboy-web/services";

type ToolItem = Extract<RenderItem, { kind: "tool" }>;

/** 2026-11-30 14:40 UTC: two minutes after v3 was published. */
export const NOW = Date.UTC(2026, 10, 30, 14, 40);
export const PUBLISHED_AT = NOW - 2 * 60_000;

export const PROVIDER = "codex";

export const userRequest: ContentChunk[] = [
  {
    type: "text",
    text: "Prototype the background-task bar redesign against cowboy.app so I can review it on my phone too.",
  },
];

export const toolCalls: ToolItem[] = [
  {
    key: "t-lint",
    kind: "tool",
    id: "call-lint",
    title: "ux-pack lint design",
    toolKind: "execute",
    toolName: "shell",
    status: "completed",
    rawInput: { command: ["ux-pack", "lint", "design"] },
  },
  {
    key: "t-publish",
    kind: "tool",
    id: "call-publish",
    title: "cowboy widgets.publish html_app",
    toolKind: "other",
    toolName: "mcp__cowboy__widgets_publish",
    status: "completed",
    rawInput: { kind: "html_app", title: "Background task bar redesign", version: 3 },
  },
];

export const agentReply: ContentChunk[] = [
  {
    type: "text",
    text: "**v3** is up: the bar collapses to one line, rows filter by state, and a detail pane holds Retry and Ask.\n\nSince v2: detail pane, live counts, approve flow.",
  },
];

export const desktopSurface: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};

export const phoneSurface: SurfaceProfile = {
  kind: "mobile",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};
