import type { StageStore } from "../stage/deviceLocalStore";
import {
  armAutoReturn,
  cancelAutoReturn,
  completeAutoReturn,
  type JumpLocation,
  type JumplistState,
} from "../stage/jumplistStore";
import { JUMPLIST_SHORTCUTS } from "../stage/jumplistStore";
import type { AttentionReturn } from "./attentionReturn";
import type { AttentionRequest } from "./attentionRequests";

/** The stage owns pane selection, Draft flush, and transcript restoration.
 * Supply a current location on every navigation (including pane/work-tab
 * changes). Capture at the gesture to include the actual reader offset.
 * openSession/restoreLocation must use the normal workspace navigation path
 * and its expected-jump-arrival contract, not mutate a Prompt target.
 */
export interface DesktopAttentionNavigation {
  readonly location: JumpLocation | null;
  captureLocation(): JumpLocation | null;
  openSession(
    sessionId: string,
    requestKey: string,
    newPane: boolean,
  ): void | boolean | Promise<void | boolean>;
  restoreLocation(location: JumpLocation): void | boolean | Promise<void | boolean>;
  focusRequest?(requestKey: string, sessionId: string): void;
  locationLabel?(location: JumpLocation): string;
  readonly canOpenInPane?: boolean | undefined;
}

function samePlace(a: JumpLocation | null, b: JumpLocation | null): boolean {
  return (
    a === b ||
    (!!a && !!b && a.sessionId === b.sessionId && a.itemId === b.itemId && a.paneId === b.paneId)
  );
}

interface JumpPorts {
  history: StageStore<JumplistState>;
  navigation: () => DesktopAttentionNavigation;
  preference: () => AttentionReturn;
  notify: (message: string) => void;
}

/** Auto-return belongs to one exact answer, and only while the visit is
 * still current. Keep the two ordinary jumplist stacks in T1.2's store. */
export function createAttentionJumpCoordinator(ports: JumpPorts) {
  let visit: {
    origin: JumpLocation;
    destination: JumpLocation | null;
    key: string;
    sessionId: string;
  } | null = null;

  const cancel = (): void => {
    visit = null;
    ports.history.update(cancelAutoReturn);
  };

  const observeLocation = (current: JumpLocation | null): void => {
    if (!visit) return;
    if (ports.history.get().autoReturn?.requestKey !== visit.key) {
      visit = null;
      return;
    }
    if (visit.destination) {
      if (!samePlace(visit.destination, current)) cancel();
      return;
    }
    if (samePlace(visit.origin, current)) return;
    if (current?.sessionId !== visit.sessionId) {
      cancel();
      return;
    }
    visit.destination = current;
    ports.navigation().focusRequest?.(visit.key, visit.sessionId);
  };

  function go(request: AttentionRequest, newPane = false): void {
    const navigation = ports.navigation();
    const origin = navigation.captureLocation();
    const sessionId = request.owner.sessionId;
    cancel();
    if (origin) {
      ports.history.update((state) => armAutoReturn(state, origin, request.key, sessionId));
      visit = { origin, destination: null, key: request.key, sessionId };
    }
    const started = visit;
    void (async () => {
      try {
        const opened = await navigation.openSession(sessionId, request.key, newPane);
        if (opened === false && visit === started) cancel();
        else if (!origin && navigation.captureLocation()?.sessionId === sessionId)
          navigation.focusRequest?.(request.key, sessionId);
      } catch (reason) {
        if (visit === started) cancel();
        ports.notify(
          reason instanceof Error ? reason.message : "Could not open the request's session",
        );
      }
    })();
  }

  function answered(request: AttentionRequest): void {
    if (!visit || visit.key !== request.key) return;
    const navigation = ports.navigation();
    const current = navigation.captureLocation();
    observeLocation(current);
    if (!visit || !visit.destination || !current) return;
    const result = completeAutoReturn(
      ports.history.get(),
      current,
      request.key,
      ports.preference() === "stay",
    );
    visit = null;
    ports.history.update(() => result.state);
    if (!result.location) return;
    const origin = result.location;
    void (async () => {
      try {
        if ((await navigation.restoreLocation(origin)) === false) return;
        const backIn = navigation.locationLabel?.(origin) ?? origin.sessionId ?? "previous item";
        ports.notify(
          `Answered · back in ${backIn} · ${JUMPLIST_SHORTCUTS().forward} to go forward`,
        );
      } catch (reason) {
        ports.notify(
          reason instanceof Error
            ? reason.message
            : "Answered; could not restore your previous place",
        );
      }
    })();
  }

  function abandoned(requestKey: string): void {
    if (visit?.key === requestKey) cancel();
  }

  return { go, answered, abandoned, cancel, observeLocation };
}
