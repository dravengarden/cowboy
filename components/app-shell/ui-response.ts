// Optional product telemetry port. Shared primitives report a visible commit;
// the product owns admission, input correlation, timing and transport.
export type UiResponseKind = "overlay" | "view" | "action";
export type UiResponseTrigger = "key" | "pointer" | "touch";
export interface UiResponsePort {
  present(kind: UiResponseKind, event?: Event): void;
  expect(kind: UiResponseKind, event: Event): void;
}
let port: UiResponsePort | undefined;
export function installUiResponsePort(next: UiResponsePort): () => void {
  port = next;
  return () => {
    if (port === next) port = undefined;
  };
}
export function presentUiResponse(kind: UiResponseKind, event?: Event): void {
  port?.present(kind, event);
}
export function expectUiResponse(kind: UiResponseKind, event: Event): void {
  port?.expect(kind, event);
}
