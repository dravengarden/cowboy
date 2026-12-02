import type { Envelope } from "./protocol";
import { useStoreSelector } from "./store";

const EMPTY_TIMELINE: Envelope[] = [];

export function useForkSessionTimeline(sessionId: string): Envelope[] {
  return useStoreSelector((state) => state.timelines.get(sessionId) ?? EMPTY_TIMELINE);
}
