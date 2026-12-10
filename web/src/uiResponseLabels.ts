import type { UiResponseKind, UiResponseTrigger } from "@cowboy/app-shell";
export const uiResponseLabels = {
  kind: ["overlay", "view", "action"],
  trigger: ["key", "pointer", "touch"],
} as const;
export interface UiResponseLabels {
  kind: UiResponseKind;
  trigger: UiResponseTrigger;
}
