import { useStoreSelector } from "./store";

export function useSessionContextSettingsStore(sessionId: string) {
  const liveOptions = useStoreSelector((state) => state.configOptions.get(sessionId));
  const machines = useStoreSelector((state) => state.machines);
  const queued = useStoreSelector((state) => state.queues.get(sessionId)?.length ?? 0);
  return { liveOptions, machines, queued };
}
