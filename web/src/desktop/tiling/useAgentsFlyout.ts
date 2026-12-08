import { useEffect, useRef, useState } from "react";
import { isKeyOwnedElsewhere, physicalKey } from "../commands/desktopKeyOwnership";
import { DESKTOP_JUMP_LABELS } from "../commands/workspaceShortcuts";
import {
  agentFlyoutKeys,
  COMPLETED_TOGGLE,
  defaultCompletedExpanded,
  isTerminalAgentSection,
  type StageAgent,
} from "./agentsModel";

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
  const [expanded, setExpanded] = useState(() => defaultCompletedExpanded(rows, selected));
  const keys = agentFlyoutKeys(rows, expanded);
  const visibleRows = rows.filter((row) => !isTerminalAgentSection(row.section) || expanded);
  const focusedKey = cursor && keys.includes(cursor) ? cursor : keys[0];
  const focused = visibleRows.find((row) => row.key === focusedKey);
  useEffect(() => {
    if (!open) return;
    setCursor(selected);
    setLabels(false);
    const frame = requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [open, selected]);
  const focusKey = (key: string | undefined) => {
    if (!key) return;
    setCursor(key);
    ref.current
      ?.querySelector<HTMLElement>(`[data-agent-row="${CSS.escape(key)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const toggleCompleted = () => {
    setCursor(COMPLETED_TOGGLE);
    setExpanded((value) => !value);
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
    const index = keys.indexOf(focusedKey ?? "");
    if (key === "Escape" || (!labels && key === "h")) close();
    else if (key === "'") setLabels(!labels);
    else if (labels && DESKTOP_JUMP_LABELS.includes(key) && key.length === 1) {
      const row = visibleRows[DESKTOP_JUMP_LABELS.indexOf(key)];
      if (row) choose(row);
    } else if (key === "j" || key === "ArrowDown") focusKey(keys[(index + 1) % keys.length]);
    else if (key === "k" || key === "ArrowUp")
      focusKey(keys[(index - 1 + keys.length) % keys.length]);
    else if (
      key === "Enter" ||
      key === "l" ||
      (key === "Space" && focusedKey === COMPLETED_TOGGLE)
    ) {
      if (focusedKey === COMPLETED_TOGGLE) toggleCompleted();
      else if (focused) choose(focused);
    } else if (key.toLowerCase() === "p") {
      if (focused) pin(focused);
    } else if (key.toLowerCase() === "x") clear();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return {
    ref,
    focused,
    focusedKey,
    labels,
    onKeyDown,
    focusKey,
    expanded,
    toggleCompleted,
    visibleRows,
  };
}
