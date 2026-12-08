import { useRef, useState } from "react";
import { isEditableTarget } from "../commands/desktopKeyOwnership";
import { shortcutKey } from "../commands/imeShortcut";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useReviewCommands } from "../docReview/useReviewCommands";
import { compileArtifactNotes } from "./artifactModel";
import { useArtifactBrowserController } from "./useArtifactBrowserController";

export function useArtifactPaneController(sessionId: string, root: string, focused: boolean) {
  const browser = useArtifactBrowserController(sessionId, root);
  const workspace = useOptionalDesktopWorkspace();
  const inScope = focused && (!workspace || workspace.focusedRegion === "cockpit.artifact");
  const files = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const chord = useRef("");
  const [switcher, setSwitcher] = useState(false);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState("");
  const [comment, setComment] = useState<string | null>(null);
  const compiled = compileArtifactNotes(browser.notes);
  const entries = browser.entries.filter((e) =>
    e.name.toLowerCase().includes(filter.toLowerCase()),
  );
  const file = browser.preview?.value;
  function step(direction: number) {
    const list = browser.entries.filter((e) => e.kind === "file");
    const index = list.findIndex((e) => e.path === browser.path);
    const next = list[Math.max(0, Math.min(list.length - 1, index + direction))];
    if (next) browser.selectFile(next.path);
  }
  const reveal = () => {
    setSwitcher(true);
    requestAnimationFrame(() => files.current?.focus());
  };
  const closeFiles = () => {
    setSwitcher(false);
    requestAnimationFrame(() => viewer.current?.focus());
  };
  const stage = () => browser.target.stage(compiled);
  const copy = () => {
    if (compiled) browser.target.copy(compiled);
  };
  useReviewCommands("cockpit.artifact", { files: reveal, copy }, focused);
  function onKeyDown(e: React.KeyboardEvent) {
    const key = shortcutKey(e.nativeEvent);
    // The search and comment fields have their own shortcut scope.
    if (key === null || e.defaultPrevented || isEditableTarget(e.target)) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      stage();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const inFiles = files.current?.contains(e.target as Node);
    if (key === "Tab") {
      if (inFiles) closeFiles();
      else reveal();
    } else if (key === "[") chord.current = "[";
    else if (key === "]") chord.current = "]";
    else if (key === "f" && chord.current) {
      step(chord.current === "[" ? -1 : 1);
      chord.current = "";
    } else if (key === "-") reveal();
    else if (key === "m" && inFiles) setMore(moreRef.current);
    else if (key === "c" && !inFiles && file) setComment("");
    else if (key === "j" && inFiles) step(1);
    else if (key === "k" && inFiles) step(-1);
    else if (key === "Escape" && switcher) closeFiles();
    else {
      chord.current = "";
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }
  return {
    browser,
    inScope,
    files,
    viewer,
    switcher,
    closeFiles,
    reveal,
    more,
    setMore,
    moreRef,
    filter,
    setFilter,
    comment,
    setComment,
    compiled,
    entries,
    file,
    onKeyDown,
    stage,
    copy,
    select: (entry: (typeof entries)[number]) => {
      if (entry.kind === "dir") {
        setFilter("");
        browser.selectDirectory(entry.path);
      } else {
        browser.selectFile(entry.path);
        closeFiles();
      }
    },
    addNote: () => {
      if (comment === null) return;
      browser.addNote(
        file?.name ?? "",
        file?.encoding === "utf8" ? file.text.slice(0, 1000) : (file?.name ?? ""),
        comment,
      );
      setComment(null);
    },
  };
}
