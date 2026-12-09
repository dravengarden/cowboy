import { useState } from "react";
import { notify } from "../../store";
import { appendDraftText } from "../../draftStore";
import { writableSession } from "../tiling/stageModel";
import { useOptionalStage } from "../tiling/stageContext";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useServices } from "../../services";
import type { DocReviewProps } from "./DesktopDocReview";
import type { DocumentBlock } from "./blockSegmenter";
import { desktopCompositionActive } from "../commands/keyIntent";
import { compileReviewText, type ReadingMode } from "./annotations";
import { useAnnotations } from "./useAnnotations";
import { useDocTranslation } from "./useDocTranslation";
import { useDocViewport } from "./useDocViewport";
import { useReviewedDocument, useSegmentedDocument } from "./useReviewedDocument";
import { blockTranslatedQuote } from "./translationModel";
import { approvalDisabledReason, approvalPrompt } from "./reviewSnapshot";
import { reviewCommand, reviewLeader } from "./useReviewCommands";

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
      if (!target || !text || desktopCompositionActive()) return;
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

interface CommentDraft {
  block: DocumentBlock;
  revision: string;
  mode: ReadingMode;
  translatedQuote?: string;
  text: string;
}
const EMPTY_BLOCKS: DocumentBlock[] = [];

function useReadingMode() {
  const [mode, setMode] = useState<ReadingMode>("en");
  const [preferred, setPreferred] = useState<ReadingMode>("bilingual");
  const choose = (next: ReadingMode) => {
    if (desktopCompositionActive()) return;
    setMode(next);
    if (next !== "en") setPreferred(next);
  };
  return {
    mode,
    choose,
    cycle: () => choose(mode === "en" ? "bilingual" : mode === "bilingual" ? "zh" : "en"),
    toggle: () => choose(mode === "en" ? preferred : "en"),
  };
}

export function useDocReviewController(props: DocReviewProps) {
  const snapshot = useReviewedDocument(props);
  const reviewed = snapshot.reviewed;
  const parsed = useSegmentedDocument(
    reviewed.text,
    props.kind === "workspace_file" || props.kind === "cowboy_draft",
  );
  const blocks = parsed?.document?.blocks ?? EMPTY_BLOCKS;
  const model = useAnnotations(props.sessionId ?? "unbound", props.docPath, blocks);
  const target = useReviewTarget(props.sessionId);
  const workspace = useOptionalDesktopWorkspace();
  const inScope =
    props.focused !== false && (!workspace || workspace.focusedRegion === "cockpit.doc");
  const reading = useReadingMode();
  const viewport = useDocViewport(blocks);
  const translation = useDocTranslation(blocks, reading.mode, viewport);
  const [cursor, setCurrent] = useState(0);
  const [note, setNote] = useState(0);
  const [comment, setComment] = useState<CommentDraft | null>(null);
  const [diff, setDiff] = useState(false);
  const current = Math.min(cursor, Math.max(0, blocks.length - 1));
  const compiled = [
    compileReviewText(props.docPath, reviewed.revision, model.notes),
    props.otherArtifactNotes,
  ]
    .filter(Boolean)
    .join("\n\n");
  const reason = approvalDisabledReason({
    path: props.docPath,
    snapshot: reviewed,
    stale: snapshot.stale,
    ...(props.error ? { error: props.error } : {}),
    mode: reading.mode,
    translationsVerified:
      Boolean(parsed?.document) && translation.allVerified && !translation.degradedReason,
  });
  const canApprove =
    !reason &&
    comment === null &&
    Boolean(reviewed.spec ? target.target : target.target || props.onApprove);
  const move = (index: number, scroll = true) => {
    const next = Math.max(0, Math.min(index, blocks.length - 1));
    setCurrent(next);
    if (scroll) viewport.rowRefs.current[next]?.scrollIntoView({ block: "nearest" });
  };
  const heading = (direction: number) => {
    const headings = blocks.filter((b) => b.kind === "heading");
    const next =
      direction > 0
        ? headings.find((b) => b.index > current)
        : headings.findLast((b) => b.index < current);
    if (next) move(next.index);
  };
  const selectNote = (index: number) => {
    const next = Math.max(0, Math.min(index, model.notes.length - 1));
    setNote(next);
    const anchor = model.notes[next]?.blockIndex;
    if (anchor !== undefined) move(anchor);
  };
  const startComment = () => {
    const block = blocks[current];
    if (!block || desktopCompositionActive()) return;
    const mode = translation.degradedReason ? "en" : reading.mode;
    const translatedQuote =
      mode !== "en" ? blockTranslatedQuote(block, translation.results) : undefined;
    setComment({
      block,
      revision: reviewed.revision,
      text: "",
      mode,
      ...(translatedQuote ? { translatedQuote } : {}),
    });
  };
  const save = () => {
    if (!comment || desktopCompositionActive()) return;
    if (comment.text.trim())
      model.add(
        comment.block,
        comment.revision,
        comment.text.trim(),
        comment.mode,
        comment.translatedQuote,
      );
    setComment(null);
  };
  const approve = () => {
    if (!canApprove || desktopCompositionActive()) return;
    if (props.onApprove && !reviewed.spec) props.onApprove();
    else target.stage(approvalPrompt(props.docPath, reviewed, reading.mode));
  };
  const toggleDiff = () => {
    if (!diff) viewport.scrollRef.current?.scrollTo({ top: 0 });
    setDiff(!diff);
  };
  const reload = () => {
    if (desktopCompositionActive()) return;
    snapshot.reload();
    setDiff(false);
    setCurrent(0);
    viewport.scrollRef.current?.scrollTo({ top: 0 });
  };
  return {
    ...snapshot,
    parsed,
    blocks,
    model,
    target,
    inScope,
    reading,
    viewport,
    translation,
    current,
    note,
    selectNote,
    comment,
    setComment,
    diff,
    toggleDiff,
    compiled,
    move,
    heading,
    startComment,
    save,
    approve,
    canApprove,
    reason,
    reload,
  };
}

export function docReviewCommands(c: ReturnType<typeof useDocReviewController>) {
  const selected = c.model.notes[c.note];
  const vim = (id: string, title: string, keys: string, run: () => void, enabled = () => true) =>
    reviewCommand("cockpit.doc", id, title, { vimSequence: [...keys] }, run, enabled);
  return [
    vim("next", "Next review block", "j", () => c.move(c.current + 1)),
    vim("previous", "Previous review block", "k", () => c.move(c.current - 1)),
    vim("start", "First review block", "gg", () => c.move(0)),
    vim("end", "Last review block", "G", () => c.move(c.blocks.length - 1)),
    vim("nextHeading", "Next heading", "]]", () => c.heading(1)),
    vim("previousHeading", "Previous heading", "[[", () => c.heading(-1)),
    vim("comment", "Annotate canonical block", "c", c.startComment, () => c.blocks.length > 0),
    vim("nextNote", "Next note", "n", () => c.selectNote(c.note + 1)),
    vim("previousNote", "Previous note", "N", () => c.selectNote(c.note - 1)),
    vim(
      "resolve",
      "Resolve or reopen note",
      "r",
      () => {
        if (selected) c.model.resolve(selected.id);
      },
      () => Boolean(selected),
    ),
    vim(
      "remove",
      "Remove review note",
      "x",
      () => {
        if (selected) c.model.remove(selected.id);
      },
      () => Boolean(selected),
    ),
    vim("diff", "Toggle review diff", "D", c.toggleDiff),
    vim("cycleTranslation", "Cycle EN / Bilingual / ZH", "t", c.reading.cycle),
    vim("toggleTranslation", "Toggle English / translated view", "T", c.reading.toggle),
    vim(
      "retryTranslation",
      "Retry current block translation",
      "R",
      () => c.translation.retry(c.current),
      () => c.reading.mode !== "en" && Boolean(c.blocks[c.current]?.translatable),
    ),
    reviewCommand(
      "cockpit.doc",
      "copyNotes",
      "Copy review notes",
      reviewLeader("Y"),
      () => c.target.copy(c.compiled),
      () => Boolean(c.compiled),
    ),
    {
      ...reviewCommand(
        "cockpit.doc",
        "stageNotes",
        "Stage review notes",
        { shortcut: "Mod+Enter" },
        () => c.target.stage(c.compiled),
        () => Boolean(c.compiled && c.target.target && !c.comment),
      ),
      consumeWhenDisabled: c.comment === null,
    },
    {
      ...reviewCommand(
        "cockpit.doc",
        "approve",
        "Stage snapshot approval",
        { shortcut: "Mod+Shift+Enter" },
        c.approve,
        () => c.canApprove,
      ),
      consumeWhenDisabled: c.comment === null,
    },
  ];
}
