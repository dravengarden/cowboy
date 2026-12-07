import type React from "react";
import { useState } from "react";

/** Mount shortcut chips only on the hovered/cursor row, not on hundreds of
 * hidden rows. The row reserves their geometry independently of this state. */
export function useDesktopRowChrome() {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const handlers = {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.target)) setFocused(true);
    },
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
    },
  };
  return { revealed: hovered || focused, focused, handlers };
}
