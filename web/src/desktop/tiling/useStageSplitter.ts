import { useState } from "react";
import { isKeyOwnedElsewhere, physicalKey } from "../commands/desktopKeyOwnership";
import { useDesktopStage } from "./stageContext";
import type { StageSplit } from "./stageGeometry";

function splitters(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-cockpit-splitter]")].filter(
    (node) => node.offsetParent !== null,
  );
}

export function focusStageSplitter(preferred?: StageSplit): boolean {
  const nodes = splitters();
  const node =
    nodes.find((candidate) => candidate.dataset.cockpitSplitter === preferred) ?? nodes[0];
  node?.focus({ preventScroll: true });
  return !!node;
}

export function useStageSplitter(id: StageSplit) {
  const stage = useDesktopStage();
  const [active, setActive] = useState(false);
  const vertical = id !== "rows";
  function delta(px: number) {
    const scope = document.querySelector("[data-cockpit-grid]");
    const extent = vertical ? scope?.clientWidth : scope?.clientHeight;
    stage.resize(id, px, extent ?? 1);
  }
  const keydown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isKeyOwnedElsewhere(event.nativeEvent, { owner: event.currentTarget })
    )
      return;
    const key = physicalKey(event.nativeEvent);
    let direction = 0;
    if (vertical)
      direction = ["h", "H", "ArrowLeft"].includes(key)
        ? -1
        : ["l", "L", "ArrowRight"].includes(key)
          ? 1
          : 0;
    else
      direction = ["k", "K", "ArrowUp", "h", "ArrowLeft"].includes(key)
        ? -1
        : ["j", "J", "ArrowDown", "l", "ArrowRight"].includes(key)
          ? 1
          : 0;
    if (direction) delta(direction * (event.shiftKey ? 48 : 16) * stage.geometry.scale);
    else if (key === "0") stage.resetSplit(id);
    else if (key === "Escape" || key === "Enter") stage.nav.focusSlot(stage.state.focusedPaneId);
    else if (key === "Tab") {
      const nodes = splitters();
      const index = nodes.indexOf(event.currentTarget);
      nodes[(index + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { active, setActive, delta, keydown, vertical };
}
