import { useState } from "react";
import { appendDraftText } from "../../draftStore";
import { useOptionalStage } from "../tiling/stageContext";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useServices } from "../../services";
import { annotationKey, readAnnotations, type ReviewNote } from "./annotations";

export function useReviewTarget(sessionId?: string) {
  const stage = useOptionalStage();
  const workspace = useOptionalDesktopWorkspace();
  const { clipboard } = useServices();
  const target = sessionId ?? stage?.prompt.bound?.sessionId;
  return {
    target,
    copy: (text: string) => { void clipboard.copyText(text); },
    stage: (text: string) => {
      if (!target || !text) return;
      appendDraftText(target, text);
      if (stage?.prompt.bound?.sessionId === target)
        workspace?.focusRegion("prompt.composer");
      else stage?.nav.pick(`session:${target}`);
    },
  };
}

export function useAnnotations(path: string, revision: string) {
  const key = annotationKey(path, revision);
  const [state, setState] = useState(() => ({ key, notes: readAnnotations(key) }));
  const notes = state.key === key ? state.notes : readAnnotations(key);
  function update(next: ReviewNote[]) {
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Device storage unavailable. */ }
    setState({ key, notes: next });
  }
  return {
    notes,
    add: (section: string, quote: string, comment: string) =>
      update([...notes, { id: crypto.randomUUID(), section, quote, comment, resolved: false }]),
    resolve: (id: string) => update(notes.map(n => n.id === id ? { ...n, resolved: !n.resolved } : n)),
    remove: (id: string) => update(notes.filter(n => n.id !== id)),
  };
}
