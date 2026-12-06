import { type RefObject, useContext, useLayoutEffect, useState } from "react";
import {
  DesktopExclusiveLayerContext,
  desktopKeycapLayerLive,
} from "../commands/desktopLayerState";

/** Keycaps below an exclusive layer must not light, even while the stage
 * still owns the underlying request. */
export function useAttentionLayerLive(ref: RefObject<HTMLElement | null>): boolean {
  const top = useContext(DesktopExclusiveLayerContext);
  const [live, setLive] = useState(top === null);
  useLayoutEffect(() => setLive(desktopKeycapLayerLive(top, ref.current)), [top, ref]);
  return live;
}
