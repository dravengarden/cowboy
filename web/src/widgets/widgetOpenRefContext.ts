import { createContext } from "react";
import type { WorkspaceOpenRef } from "./widgetDocument";

export type OnOpenRef = (ref: WorkspaceOpenRef) => void;
/** Local navigation and decision input authority are independent. */
export const WidgetOpenRefContext = createContext<OnOpenRef | null>(null);
