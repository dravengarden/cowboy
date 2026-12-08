import { useMemo, useEffect } from "react";
import { type DesktopCommand, useDesktopCommandActions } from "../commands/DesktopCommandProvider";
import type { DesktopTabItem } from "../DesktopTabStrip";
import { DESKTOP_OPEN_TAB_OVERFLOW_EVENT } from "../DesktopTabOverflowButton";
import {
  DESKTOP_TAB_GROUP,
  DESKTOP_TAB_KEYS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderLabel,
  desktopLeaderSequence,
} from "../commands/workspaceShortcuts";
import {
  type DesktopTabCloseScope,
  desktopTabAfterClose,
  desktopTabs,
  desktopTabsToClose,
  desktopTabStep,
  keepDesktopTab,
  moveDesktopTab,
  reopenDesktopTab,
  toggleDesktopTabPin,
  updateDesktopTabs,
  withoutDesktopTabs,
} from "../workspaceTabs";

interface TabStripLive {
  items: readonly DesktopTabItem[];
  visible: readonly DesktopTabItem[];
  overflow: readonly DesktopTabItem[];
  currentKey: string | null;
  visits: readonly string[];
  exists: (key: string) => boolean;
  onOpen: (key: string) => void;
  onRename: (key: string) => void;
}
export function useTabActions(live: React.MutableRefObject<TabStripLive>) {
  return useMemo(() => {
    const order = (): string[] => live.current.items.map((item) => item.key);
    const closeKeys = (keys: readonly string[]): void => {
      const { currentKey: current, visits: visited, onOpen: open } = live.current;
      const { tabs } = desktopTabs();
      const pinnedKeys = new Set(tabs.filter((t) => t.pinned).map((t) => t.key));
      let closing = keys.filter((k) => !pinnedKeys.has(k));
      if (closing.length === 0) return;
      if (current && closing.includes(current)) {
        const next = desktopTabAfterClose(tabs, current, closing, visited);
        if (next === null) closing = closing.filter((k) => k !== current);
        else open(next);
      }
      updateDesktopTabs((state) => withoutDesktopTabs(state, closing));
    };
    const close = (key: string | null, scope: DesktopTabCloseScope): void => {
      const { currentKey: current, visits: visited, onOpen: open } = live.current;
      if (!key) return;
      const { tabs } = desktopTabs();
      let closing = desktopTabsToClose(tabs, key, scope);
      if (current && closing.includes(current)) {
        const next = desktopTabAfterClose(tabs, current, closing, visited);
        // The item on screen always has a tab: the last one stays.
        if (next === null) closing = closing.filter((k) => k !== current);
        else open(next);
      }
      updateDesktopTabs((state) => withoutDesktopTabs(state, closing));
    };
    return {
      close,
      closeKeys,
      step: (delta: number): void => {
        const { currentKey: current, onOpen: open } = live.current;
        const keys = order();
        const at = keys.indexOf(current ?? "");
        const next = desktopTabStep(
          keys.map((key) => ({ key, pinned: false, preview: false })),
          at === -1 ? null : current,
          delta,
        );
        if (next && next !== current) open(next);
      },
      openAt: (index: number): void => {
        const key = live.current.visible[index]?.key;
        if (key && key !== live.current.currentKey) live.current.onOpen(key);
      },
      pin: (key: string | null): void => {
        if (key) updateDesktopTabs((s) => toggleDesktopTabPin(s, key));
      },
      keep: (key: string | null): void => {
        if (key) updateDesktopTabs((s) => keepDesktopTab(s, key));
      },
      move: (key: string | null, delta: number): void => {
        if (!key) return;
        updateDesktopTabs((s) => {
          const at = s.tabs.findIndex((tab) => tab.key === key);
          return at === -1 ? s : moveDesktopTab(s, key, at + delta);
        });
      },
      moveRelative: (moved: string, target: string, after: boolean): void => {
        updateDesktopTabs((state) => {
          const from = state.tabs.findIndex((tab) => tab.key === moved);
          const over = state.tabs.findIndex((tab) => tab.key === target);
          if (from === -1 || over === -1) return state;
          return moveDesktopTab(state, moved, (after ? over + 1 : over) - (from < over ? 1 : 0));
        });
      },
      reopen: (): void => {
        const { exists: live_exists, currentKey: current, onOpen: open } = live.current;
        const result = reopenDesktopTab(desktopTabs(), live_exists, current);
        updateDesktopTabs(() => result.state);
        if (result.key) open(result.key);
      },
      canReopen: (): boolean => {
        const state = desktopTabs();
        return state.closed.some(
          (key) => live.current.exists(key) && !state.tabs.some((tab) => tab.key === key),
        );
      },
    };
  }, []);
}

/** The root pin toggle and the familiar Tabs-group alias run the same action. */
export function tabPinCommands(run: () => void, when: () => boolean): DesktopCommand[] {
  const primary: DesktopCommand = {
    id: "tabs.pin",
    title: "Pin or Unpin Tab",
    description: "Toggle the current top tab",
    group: "Tabs",
    sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.pinTab),
    leaderAnywhere: true,
    when,
    run,
  };
  return [
    primary,
    {
      ...primary,
      id: "tabs.pin.group",
      title: "Pin or Unpin Tab (Tabs group)",
      description: `Alias for ${desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.pinTab)}`,
      sequence: desktopLeaderSequence(`${DESKTOP_TAB_GROUP}${DESKTOP_TAB_KEYS.pin}`),
    },
  ];
}

export function useTabCommands(
  live: React.MutableRefObject<TabStripLive>,
  actions: ReturnType<typeof useTabActions>,
) {
  const registry = useDesktopCommandActions();
  useEffect(() => {
    const current = (): string | null => live.current.currentKey;
    const tab = (key = current()) => live.current.items.find((item) => item.key === key);
    const count = (): number => live.current.items.length;
    const group = (key: string): string[] => desktopLeaderSequence(`${DESKTOP_TAB_GROUP}${key}`);
    const base = { group: "Tabs", leaderAnywhere: true } as const;
    const commands: DesktopCommand[] = [
      {
        ...base,
        id: "tabs.previous",
        title: "Previous Tab",
        sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.previousTab),
        allowInEditor: true,
        when: () => count() > 1,
        run: () => actions.step(-1),
      },
      {
        ...base,
        id: "tabs.next",
        title: "Next Tab",
        sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.nextTab),
        allowInEditor: true,
        when: () => count() > 1,
        run: () => actions.step(1),
      },
      {
        ...base,
        id: "tabs.close",
        title: "Close Tab",
        description: "The Session or Draft itself is kept",
        sequence: group(DESKTOP_TAB_KEYS.close),
        when: () => count() > 1 && tab()?.pinned !== true,
        run: () => actions.close(current(), "one"),
      },
      {
        ...base,
        id: "tabs.closeOthers",
        title: "Close Other Tabs",
        description: "Pinned tabs stay",
        sequence: group(DESKTOP_TAB_KEYS.closeOthers),
        when: () => count() > 1,
        run: () => actions.close(current(), "others"),
      },
      {
        ...base,
        id: "tabs.closeRight",
        title: "Close Tabs to the Right",
        sequence: group(DESKTOP_TAB_KEYS.closeRight),
        when: () => count() > 1,
        run: () => actions.close(current(), "right"),
      },
      {
        ...base,
        id: "tabs.closeLeft",
        title: "Close Tabs to the Left",
        sequence: group(DESKTOP_TAB_KEYS.closeLeft),
        when: () => count() > 1,
        run: () => actions.close(current(), "left"),
      },
      {
        ...base,
        id: "tabs.closeAll",
        title: "Close All Tabs",
        description: "Pinned tabs and the current item stay",
        sequence: group(DESKTOP_TAB_KEYS.closeAll),
        when: () => count() > 1,
        run: () => actions.close(current(), "all"),
      },
      ...tabPinCommands(
        () => actions.pin(current()),
        () => tab() !== undefined,
      ),
      {
        ...base,
        id: "tabs.keep",
        title: "Keep Tab Open",
        description: "Turn the preview tab into a permanent one",
        sequence: group(DESKTOP_TAB_KEYS.keep),
        when: () => tab()?.preview === true,
        run: () => actions.keep(current()),
      },
      {
        ...base,
        id: "tabs.reopen",
        title: "Reopen Closed Tab",
        sequence: group(DESKTOP_TAB_KEYS.reopen),
        when: actions.canReopen,
        run: actions.reopen,
      },
      {
        ...base,
        id: "tabs.moveLeft",
        title: "Move Tab Left",
        sequence: group(DESKTOP_TAB_KEYS.moveLeft),
        when: () => count() > 1,
        run: () => actions.move(current(), -1),
      },
      {
        ...base,
        id: "tabs.moveRight",
        title: "Move Tab Right",
        sequence: group(DESKTOP_TAB_KEYS.moveRight),
        when: () => count() > 1,
        run: () => actions.move(current(), 1),
      },
      {
        ...base,
        id: "tabs.overflow",
        title: "Open Overflow Tabs Menu",
        description: "Inspect or close open tabs folded beyond the 10 visible slots",
        when: () => live.current.overflow.length > 0,
        run: () => globalThis.dispatchEvent(new CustomEvent(DESKTOP_OPEN_TAB_OVERFLOW_EVENT)),
      },
      ...Array.from(
        { length: 10 },
        (_, index): DesktopCommand => ({
          ...base,
          id: `tabs.open.${String((index + 1) % 10)}`,
          title: `Open Tab ${String((index + 1) % 10)}`,
          sequence: desktopLeaderSequence(String((index + 1) % 10)),
          fallback: true,
          when: () => index < live.current.visible.length,
          run: () => actions.openAt(index),
        }),
      ),
    ];
    const release = commands.map((command) => registry.register(command));
    return () => {
      for (const off of release) off();
    };
  }, [actions, registry.register]);
}
