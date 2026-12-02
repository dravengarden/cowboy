import { sameAppChromeSessions } from "../appSessionChrome";
import type { ClientCapacity, ConfigOption, Envelope, MachineSummary, SessionMeta } from "../protocol";
import type { SessionFoldersValue } from "../sessionFolders";
import { retrySyncNow, useStoreSelector, useSyncStatus } from "../store";

export { retrySyncNow, useSyncStatus };

const EMPTY_CONFIG_OPTIONS: readonly ConfigOption[] = [];

export function useAppChromeSessions(): SessionMeta[] {
  return useStoreSelector((snapshot) => snapshot.sessions, sameAppChromeSessions);
}

export function useAppSessionDetailSlice(sessionId: string): {
  timeline: Envelope[] | undefined;
  hydrated: boolean;
  connected: boolean;
  session: SessionMeta | undefined;
  rawConfigOptions: readonly ConfigOption[];
} {
  const timeline = useStoreSelector((snapshot) => snapshot.timelines.get(sessionId));
  const hydrated = useStoreSelector((snapshot) => snapshot.hydrated.has(sessionId));
  const connected = useStoreSelector((snapshot) => snapshot.connected);
  const session = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId));
  const rawConfigOptions = useStoreSelector(
    (snapshot) => snapshot.configOptions.get(sessionId) ?? EMPTY_CONFIG_OPTIONS,
  );
  return { timeline, hydrated, connected, session, rawConfigOptions };
}

export function useAppRailFolderSlice(): {
  railFolders: SessionFoldersValue;
  railTrashFolders: SessionFoldersValue;
  workspaceOrder: readonly string[];
} {
  const railFolders = useStoreSelector((snapshot) => snapshot.sessionFolders);
  const railTrashFolders = useStoreSelector((snapshot) => snapshot.trashFolders);
  const workspaceOrder = useStoreSelector((snapshot) => snapshot.workspaceOrder);
  return { railFolders, railTrashFolders, workspaceOrder };
}

export function useActiveCapacityState(): ClientCapacity | undefined {
  return useStoreSelector((state) => state.activeCapacity);
}

export function useSetupMachinesSlice(): {
  pushedMachines: readonly MachineSummary[];
  pushedMachinesLoaded: boolean;
} {
  const pushedMachines = useStoreSelector((snapshot) => snapshot.machines);
  const pushedMachinesLoaded = useStoreSelector((snapshot) => snapshot.machinesLoaded);
  return { pushedMachines, pushedMachinesLoaded };
}

export function useStoreMachines(): readonly MachineSummary[] {
  return useStoreSelector((state) => state.machines);
}
