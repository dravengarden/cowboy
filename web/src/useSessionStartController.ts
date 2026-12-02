import type { ConfigOption } from "./protocol";
import { setSessionConfigOptions, useStoreSelector } from "./store";

const EMPTY_OPTIONS: readonly ConfigOption[] = [];

export function useSessionStartStore(sessionId: string) {
  const session = useStoreSelector((state) => state.sessions.find((item) => item.id === sessionId));
  const rawOptions = useStoreSelector(
    (state) => state.configOptions.get(sessionId) ?? EMPTY_OPTIONS,
  );
  const connected = useStoreSelector((state) => state.connected);
  return { session, rawOptions, connected };
}

export { setSessionConfigOptions };
