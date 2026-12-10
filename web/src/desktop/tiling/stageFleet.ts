import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { SessionMeta } from "../../protocol";
import { sameAppChromeSessions } from "../../sessionIdentity";
import type { TilingState } from "../stage/tilingStore";

type Sessions = ReadonlyMap<string, SessionMeta>;
const EMPTY: Sessions = new Map();

function sameMap<T>(
  a: ReadonlyMap<string, T>,
  b: ReadonlyMap<string, T>,
  equal: (a: T, b: T) => boolean,
) {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, value] of b) if (!a.has(id) || !equal(a.get(id)!, value)) return false;
  return true;
}

export function useStableStageMap<T>(map: ReadonlyMap<string, T>, equal = Object.is) {
  const ref = useRef(map);
  if (!sameMap(ref.current, map, equal)) ref.current = map;
  return ref.current;
}

// Match App chrome's semantic boundary. A meaningful fleet broadcast can
// also contain incidental context counters/timestamps on the active session.
// The editor and usage meter already subscribe to their own live counters.
function sameStageSession(a: SessionMeta, b: SessionMeta) {
  return a === b || sameAppChromeSessions([a], [b]);
}

export function useStableStageRoot(root: SessionMeta | null) {
  const ref = useRef(root);
  if (!root || !ref.current || !sameStageSession(ref.current, root)) ref.current = root;
  return ref.current;
}

/** The fleet is a separate subscription domain. Gesture handlers can read the
 * live lookup without putting the entire fleet into the Stage snapshot. */
export function useStageFleet(sessions: readonly SessionMeta[]) {
  const map = useMemo(() => new Map(sessions.map((session) => [session.id, session])), [sessions]);
  const live = useRef<Sessions>(map);
  live.current = map;
  const fleet = useMemo(() => {
    const listeners = new Set<() => void>();
    return {
      get: () => live.current,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      publish: () => {
        for (const listener of listeners) listener();
      },
    };
  }, []);
  useLayoutEffect(() => fleet.publish(), [fleet, map]);
  return fleet;
}

export type StageFleet = ReturnType<typeof useStageFleet>;

// Closed menus don't subscribe or construct fleet-sized choices.
const noSubscribe = () => () => {};
const emptySnapshot = () => EMPTY;
export function useStageFleetSnapshot(fleet: StageFleet, enabled = true): Sessions {
  const get = enabled ? fleet.get : emptySnapshot;
  return useSyncExternalStore(enabled ? fleet.subscribe : noSubscribe, get, get);
}

export function useStageSession(fleet: StageFleet, id: string | null | undefined) {
  const get = () => (id ? fleet.get().get(id) : undefined);
  return useSyncExternalStore(fleet.subscribe, get, get);
}

/** Parked tabs still participate in prompt targeting and tab labels. Keep
 * their metadata, but not that of unrelated sessions, in the Stage context. */
export function useStagePaneSessions(
  fleet: Sessions,
  state: TilingState,
  rootId: string | null,
  extraId?: string,
) {
  const ids = new Set([
    rootId,
    extraId,
    ...state.slots.flatMap((slot) => slot.tabs.map((tab) => tab.surface.sessionId)),
  ]);
  const projected = new Map<string, SessionMeta>();
  for (const id of ids) {
    const session = id ? fleet.get(id) : undefined;
    if (session) projected.set(session.id, session);
  }
  return useStableStageMap(projected, sameStageSession);
}
