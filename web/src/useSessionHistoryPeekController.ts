import { conn, useStoreSelector } from "./store";

export function currentHistoryConnVersion(): string {
  return conn.version() ?? "0";
}

export function useTrashedSessionEntry(sessionId: string) {
  return useStoreSelector((state) => state.trashedSessions.find((entry) => entry.id === sessionId));
}
