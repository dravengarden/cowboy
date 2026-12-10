// Closed, coarse context only. No event targets, coordinates, content or IDs
// survive the event handler. The hooks are inert unless a WebKit probe owns them.
export const stallContextLabels = {
  interaction: ["typing", "ime", "scroll", "swipe", "session_switch", "ui_response", "idle"],
  mounted: ["unknown", "0", "1-49", "50-199", "200+"],
  ws_messages: ["0", "1-4", "5-19", "20+"],
  react_commits: ["0", "1-4", "5-19", "20+"],
  stream: ["active", "inactive"],
  visibility: ["visible"],
  detector: ["heartbeat", "frame_gap"],
} as const;
export type StallContext = {
  [K in keyof typeof stallContextLabels]: (typeof stallContextLabels)[K][number];
};
export type StallInteraction = Exclude<StallContext["interaction"], "idle">;

export interface StallActivity {
  busy(): boolean;
  activity(kind: StallInteraction): void;
  stream(): void;
  message(): void;
  commit(mounted: number): void;
}
let active: StallActivity | undefined;
let pendingResponse = false;
export function isUiResponsePending(): boolean {
  return pendingResponse;
}
export function setUiResponsePending(pending: boolean): void {
  pendingResponse = pending;
}
export function installStallActivity(owner: StallActivity): () => void {
  active = owner;
  return () => {
    if (active === owner) active = undefined;
  };
}
export function isStallActivityBusy(): boolean {
  return active?.busy() ?? false;
}
export function noteStallInteraction(kind: StallInteraction): void {
  active?.activity(kind);
}
export function noteStallStream(): void {
  active?.stream();
}
export function noteStallMessage(): void {
  active?.message();
}
export function noteStallCommit(mounted: number): void {
  active?.commit(mounted);
}

export function countBucket(count: number): StallContext["ws_messages"] {
  return count === 0 ? "0" : count < 5 ? "1-4" : count < 20 ? "5-19" : "20+";
}
export function mountedBucket(count: number): StallContext["mounted"] {
  return count === 0 ? "0" : count < 50 ? "1-49" : count < 200 ? "50-199" : "200+";
}
