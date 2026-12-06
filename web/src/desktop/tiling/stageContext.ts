import { createContext, useContext } from "react";
import type { DesktopStageController } from "./useDesktopStageController";

export const DesktopStageContext = createContext<DesktopStageController | null>(null);
export function useOptionalStage() {
  return useContext(DesktopStageContext);
}
export function useDesktopStage() {
  const stage = useOptionalStage();
  if (!stage) throw new Error("Desktop stage is missing its controller");
  return stage;
}
