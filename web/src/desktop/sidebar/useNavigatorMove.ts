import { useState } from "react";
import type { useSessionListState } from "../../sessions/useSessionListState";
import { navigatorMoveTargets } from "./moveTargets";
import { useDesktopLeaderOptional } from "../commands/leaderContext";
import { updateDesktopTabs, useDesktopTabs } from "../workspaceTabs";
import { moveToTabGap } from "./moveTabGap";

type State = ReturnType<typeof useSessionListState>;

export function useNavigatorMove(state: State) {
  const tabs = useDesktopTabs();
  const leader = useDesktopLeaderOptional();
  const [prefix, setPrefix] = useState("");
  const subject = state.movePicking ? state.movePick : null;
  const folders = [
    null,
    ...state.tree.rows.flatMap((row) => (row.kind === "folder" ? [row.folder.id] : [])),
  ].filter((folder) => state.moveLabelOf(folder) !== undefined);
  const { labels, folderTargets, tabTargets } = navigatorMoveTargets(
    folders,
    tabs.tabs,
    Boolean(subject && subject.kind !== "folder" && subject.kind !== "pinned_doc"),
  );
  const chooseTabGap = (gap: number): void => {
    if (!subject || subject.kind === "folder") return;
    updateDesktopTabs((current) => moveToTabGap(current, subject.key, gap));
    setPrefix("");
    leader?.close();
  };
  const chooseFolder = (folder: string | null): void => {
    setPrefix("");
    state.performMove(folder);
  };
  if (subject) {
    state.onMovePickKeyRef.current = (detail) => {
      if (detail.key === "Backspace") {
        setPrefix("");
        detail.pending = true;
        return;
      }
      const typed = prefix + detail.key.toLowerCase();
      const folder = folderTargets.find((target) => target.label === typed);
      const tab = tabTargets.find((target) => target.label === typed);
      if (folder) chooseFolder(folder.folder);
      else if (tab) chooseTabGap(tab.gap);
      else {
        if (labels.some((label) => label.startsWith(typed))) setPrefix(typed);
        detail.pending = true;
      }
    };
  }
  return {
    tabTargets,
    chooseTabGap,
    state: {
      ...state,
      startMovePick: (key: string | null): void => {
        setPrefix("");
        state.startMovePick(key);
      },
      movePrefix: prefix,
      moveLabelOf: (folder: string | null) =>
        folderTargets.find((target) => target.folder === folder)?.label,
      performMove: chooseFolder,
    },
  };
}
