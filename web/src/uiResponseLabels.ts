export const uiResponseLabels = {
  kind: ["overlay", "view", "action"],
  trigger: ["key", "pointer", "touch"],
} as const;
export interface UiResponseLabels {
  kind: (typeof uiResponseLabels.kind)[number];
  trigger: (typeof uiResponseLabels.trigger)[number];
}
