// Build-time replacement for src/store.ts (parameters.ux.aliases). The real
// store opens IndexedDB and listeners at import, which a srcdoc review frame
// must not do. Transcript Views import a few actions from it; scenes never
// trigger them, so they are inert here. Remove this alias once the transcript
// rows take their actions through props or services
// (design/app/audits/0001-html-widget.md, item 3).

export function canonicalTimeline(_sessionId: string): undefined {
  return undefined;
}
export function cancelSubagent(_sessionId: string, _subagentSessionId: string): boolean {
  return false;
}
export function notify(_message: string, _severity?: "error" | "warning" | "info"): void {}
export function retryMessage(_sessionId: string, _cmid: string): void {}
export async function discardMessage(_sessionId: string, _cmid: string): Promise<void> {}
export async function returnFailedMessage(_sessionId: string, _cmid: string): Promise<void> {}
export async function submitPrompt(
  _sessionId: string,
  _text: string,
  ..._rest: unknown[]
): Promise<void> {}
export function useConnected(): boolean {
  return true;
}
export function useStoreSelector<T>(_selector: (snapshot: never) => T): T {
  return undefined as T;
}
