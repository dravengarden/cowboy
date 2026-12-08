import { useRef, useState } from "react";
import { notify } from "../../store";
import { appendDraftText } from "../../draftStore";
import { writableSession } from "../tiling/stageModel";
import { useOptionalStage } from "../tiling/stageContext";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useServices } from "../../services";
import type { DocReviewProps } from "./DesktopDocReview";
import { isEditableTarget } from "../commands/desktopKeyOwnership";
import { shortcutKey } from "../commands/imeShortcut";
import { useReviewCommands } from "./useReviewCommands";
import {
  annotationKey,
  compileReviewText,
  reviewSections,
  readAnnotations,
  type ReviewNote,
} from "./annotations";

export function useReviewTarget(sessionId?: string) {
  const stage = useOptionalStage();
  const workspace = useOptionalDesktopWorkspace();
  const { clipboard } = useServices();
  const candidate = sessionId ?? stage?.prompt.bound?.sessionId;
  const target =
    candidate && (!stage || writableSession(stage.sessions.get(candidate))) ? candidate : undefined;
  return {
    target,
    copy: (text: string) => {
      void clipboard.copyText(text);
    },
    stage: (text: string) => {
      if (!target || !text) return;
      appendDraftText(target, text);
      if (stage?.prompt.bound?.sessionId === target) {
        stage.revealPrompt();
        requestAnimationFrame(() => workspace?.focusRegion("prompt.composer"));
      } else {
        // Do not retarget a foreign pin or send. Stage into the owning
        // session's durable draft and navigate to that exact top-level item.
        if (stage?.rootKey === target)
          notify("Notes staged in the owning session. The Prompt remains pinned.", "info");
        else stage?.nav.pick(target);
      }
    },
  };
}

export function useAnnotations(path: string, revision: string) {
  const key = annotationKey(path, revision);
  const [state, setState] = useState(() => ({ key, notes: readAnnotations(key) }));
  const notes = state.key === key ? state.notes : readAnnotations(key);
  function update(next: ReviewNote[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Device storage unavailable. */
    }
    setState({ key, notes: next });
  }
  return {
    notes,
    add: (section: string, quote: string, comment: string) =>
      update([...notes, { id: crypto.randomUUID(), section, quote, comment, resolved: false }]),
    resolve: (id: string) =>
      update(notes.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n))),
    remove: (id: string) => update(notes.filter((n) => n.id !== id)),
  };
}

export function useDocReviewController(props: DocReviewProps) {
  const { docPath, revision, text } = props;
  const model = useAnnotations(docPath, revision);
  const target = useReviewTarget(props.sessionId);
  const workspace = useOptionalDesktopWorkspace();
  const inScope =
    props.focused !== false && (!workspace || workspace.focusedRegion === "cockpit.doc");
  const sections = reviewSections(text);
  const [current, setCurrent] = useState(0);
  const [note, setNote] = useState(0);
  const [comment, setComment] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  const pendingGo = useRef(false);
  const sectionRefs = useRef<(HTMLElement | null)[]>([]);
  const compiled = compileReviewText(docPath, revision, model.notes);
  useReviewCommands(
    "cockpit.doc",
    {
      copy: () => {
        if (compiled) target.copy(compiled);
      },
    },
    props.focused !== false,
  );
  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, sections.length - 1));
    setCurrent(next);
    sectionRefs.current[next]?.scrollIntoView({ block: "nearest" });
  };
  const save = () => {
    const section = sections[current];
    if (section && comment?.trim()) model.add(section.section, section.quote, comment.trim());
    setComment(null);
  };
  const approve = () =>
    props.onApprove ? props.onApprove() : target.stage(`Approved ${docPath} @ ${revision}`);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const key = shortcutKey(e.nativeEvent);
    if (key === null || e.defaultPrevented || isEditableTarget(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) approve();
      else target.stage(compiled);
      return;
    }
    if (mod || e.altKey) return;
    const selected = model.notes[note];
    switch (key) {
      case "j":
        move(current + 1);
        break;
      case "k":
        move(current - 1);
        break;
      case "g":
        if (pendingGo.current) move(0);
        pendingGo.current = !pendingGo.current;
        break;
      case "G":
        move(sections.length - 1);
        break;
      case "c":
        setComment("");
        break;
      case "n":
        setNote(Math.min(note + 1, model.notes.length - 1));
        break;
      case "N":
        setNote(Math.max(note - 1, 0));
        break;
      case "r":
        if (selected) model.resolve(selected.id);
        break;
      case "x":
        if (selected) model.remove(selected.id);
        break;
      case "D":
        setDiff((v) => !v);
        break;
      default:
        pendingGo.current = false;
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return {
    model,
    target,
    inScope,
    sections,
    current,
    note,
    setNote,
    comment,
    setComment,
    diff,
    setDiff,
    sectionRefs,
    compiled,
    move,
    save,
    approve,
    onKeyDown,
  };
}
