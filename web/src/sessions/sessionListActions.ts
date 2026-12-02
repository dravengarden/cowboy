import { organizeSessionsByProject, prefetchSessionTail } from "../store";

export function prefetchSessionRowTail(sessionId: string): void {
  prefetchSessionTail(sessionId);
}

export function organizeUnboundSessionsByProject(): void {
  organizeSessionsByProject();
}
