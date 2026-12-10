import { useEffect, useRef, useState } from "react";
import { isKeyOwnedElsewhere, physicalKey } from "../commands/desktopKeyOwnership";
import { popupListChordMotion } from "../commands/menuNavigation";
import { optionHalfPageSize } from "../../ui/workbench/InputPickerChrome";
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
  const go = useRef<number | null>(null);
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
    go.current = null;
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
      event.altKey ||
      isKeyOwnedElsewhere(event.nativeEvent, { owner: ref.current })
    )
      return;
    const stroke = physicalKey(event.nativeEvent);
    const motion = !labels || event.ctrlKey ? popupListChordMotion(event.nativeEvent, go) : null;
    if (event.ctrlKey && !motion) return;
    const key = motion ?? stroke;
    const index = keys.indexOf(focusedKey ?? "");
    if (key === "g" && motion) {
      // Wait for the second g; don't run a row mnemonic.
    } else if (key === "Home" || key === "End") focusKey(key === "Home" ? keys[0] : keys.at(-1));
    else if (key === "halfDown" || key === "halfUp") {
      const row = ref.current?.querySelector<HTMLElement>("[data-agent-row]");
      const step = ref.current ? optionHalfPageSize(ref.current, row ?? undefined) : 8;
      focusKey(
        keys[Math.max(0, Math.min(keys.length - 1, index + (key === "halfDown" ? step : -step)))],
      );
    } else if (key === "Escape") {
      if (!event.repeat && !event.shiftKey) close();
    } else if (key === "'") {
      go.current = null;
      setLabels(!labels);
    } else if (labels && DESKTOP_JUMP_LABELS.includes(key) && key.length === 1) {
      const row = visibleRows[DESKTOP_JUMP_LABELS.indexOf(key)];
      if (row) choose(row);
    } else if (key === "ArrowDown") focusKey(keys[(index + 1) % keys.length]);
    else if (key === "ArrowUp") focusKey(keys[(index - 1 + keys.length) % keys.length]);
    else if (key === "Enter" || (key === " " && focusedKey === COMPLETED_TOGGLE)) {
      if (!event.repeat) {
        if (focusedKey === COMPLETED_TOGGLE) toggleCompleted();
        else if (focused) choose(focused);
      }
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
