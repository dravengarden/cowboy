import { createContext, useContext } from "react";
import type { LiveScenarioState } from "../../runtime/mockCowboyFixtures";
import type { PromptTarget, WritableSessionMeta } from "./cockpitFixtures";
import type { MockCowboyServer } from "../../runtime/mockCowboyServer";

export interface DesktopCockpitData {
  snapshot: LiveScenarioState;
  rootId: string;
  metas: Record<PromptTarget, WritableSessionMeta>;
  mock: MockCowboyServer;
  selectedCallId: string | null;
  selectCall: (id: string) => void;
}

export const DesktopCockpitDataContext = createContext<DesktopCockpitData | null>(null);
export function useDesktopCockpitData(): DesktopCockpitData {
  const data = useContext(DesktopCockpitDataContext);
  if (!data) throw new Error("Desktop Cockpit requires its mock dataset");
  return data;
}
