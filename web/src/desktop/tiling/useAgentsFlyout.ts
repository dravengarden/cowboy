import { useEffect, useRef, useState } from "react";
import { isKeyOwnedElsewhere, physicalKey } from "../commands/desktopKeyOwnership";
import { DESKTOP_JUMP_LABELS } from "../commands/workspaceShortcuts";
import type { StageAgent } from "./agentsModel";

export function useAgentsFlyout({
  open,
  rows,
  selected,
  close,
  choose,
  pin,
  clear,
}: {
  open: boolean;
  rows: readonly StageAgent[];
  selected: string | null;
  close: () => void;
  choose: (agent: StageAgent) => void;
  pin: (agent: StageAgent) => void;
  clear: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState<string | null>(selected);
  const [labels, setLabels] = useState(false);
  const focused =
    rows.find((row) => row.key === cursor) ?? rows.find((row) => row.key === selected) ?? rows[0];
  useEffect(() => {
    if (!open) return;
    setCursor(selected);
    setLabels(false);
    const frame = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, selected]);
  const focusRow = (row: StageAgent | undefined) => {
    if (!row) return;
    setCursor(row.key);
    ref.current
      ?.querySelector<HTMLElement>(`[data-agent-row="${CSS.escape(row.key)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isKeyOwnedElsewhere(event.nativeEvent, { owner: ref.current })
    )
      return;
    const key = physicalKey(event.nativeEvent);
    const index = focused ? rows.indexOf(focused) : -1;
    if (key === "Escape" || (!labels && key === "h")) close();
    else if (key === "'") setLabels(!labels);
    else if (labels && DESKTOP_JUMP_LABELS.includes(key) && key.length === 1) {
      const row = rows[DESKTOP_JUMP_LABELS.indexOf(key)];
      if (row) choose(row);
    } else if (key === "j" || key === "ArrowDown")
      focusRow(rows[Math.min(rows.length - 1, index + 1)]);
    else if (key === "k" || key === "ArrowUp") focusRow(rows[Math.max(0, index - 1)]);
    else if (key === "Enter" || key === "l") {
      if (focused) choose(focused);
    } else if (key.toLowerCase() === "p") {
      if (focused) pin(focused);
    } else if (key.toLowerCase() === "x") clear();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { ref, focused, labels, onKeyDown, focusRow };
}
