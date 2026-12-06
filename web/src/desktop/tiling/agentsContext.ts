import { createContext, useContext } from "react";
import type { AgentsGroupController } from "./useAgentsGroupController";

export const AgentsGroupContext = createContext<AgentsGroupController | null>(null);
export function useOptionalAgentsGroup() {
  return useContext(AgentsGroupContext);
}
export function useAgentsGroup() {
  const controller = useContext(AgentsGroupContext);
  if (!controller) throw new Error("Agents group is not mounted");
  return controller;
}
