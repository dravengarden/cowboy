import type { DocumentBlock } from "./blockSegmenter";
import type { useDocReviewController } from "./useDocReviewController";
import { reviewCommand, reviewLeader } from "./useReviewCommands";

type Controller = ReturnType<typeof useDocReviewController>;

// The actual registry bindings are independently testable without mounting
// the reader, its translation worker or a session.
type CommandContext = Pick<
  Controller,
  | "current"
  | "note"
  | "comment"
  | "compiled"
  | "canAnnotate"
  | "canDiff"
  | "canReload"
  | "canStageNotes"
  | "canApprove"
  | "canQuickApprove"
  | "move"
  | "heading"
  | "startComment"
  | "selectNote"
  | "toggleDiff"
  | "reload"
  | "stageNotes"
  | "approve"
  | "openQuickApproval"
  | "pin"
  | "promote"
  | "openSession"
> & {
  blocks: readonly Pick<DocumentBlock, "translatable">[];
  model: Pick<Controller["model"], "resolve" | "remove"> & { notes: readonly { id: string }[] };
  target: Pick<Controller["target"], "copy">;
  reading: Pick<Controller["reading"], "mode" | "cycle" | "toggle">;
  translation: Pick<Controller["translation"], "retry">;
};

export function docReviewCommands(c: CommandContext) {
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
    vim(
      "comment",
      "Annotate canonical block",
      "c",
      c.startComment,
      () => c.canAnnotate && c.blocks.length > 0,
    ),
    vim("nextNote", "Next note", "n", () => c.selectNote(c.note + 1)),
    vim("previousNote", "Previous note", "N", () => c.selectNote(c.note - 1)),
    vim(
      "resolve",
      "Resolve or reopen note",
      "r",
      () => {
        if (selected) c.model.resolve(selected.id);
      },
      () => c.canAnnotate && Boolean(selected),
    ),
    vim(
      "remove",
      "Remove review note",
      "x",
      () => {
        if (selected) c.model.remove(selected.id);
      },
      () => c.canAnnotate && Boolean(selected),
    ),
    vim("diff", "Toggle review diff", "D", c.toggleDiff, () => c.canDiff),
    vim("reload", "Reload or retry document", "gR", c.reload, () => c.canReload),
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
        { shortcut: "Mod+Enter", vimSequence: ["s"] },
        c.stageNotes,
        () => c.canStageNotes,
      ),
      consumeWhenDisabled: c.comment === null,
    },
    {
      ...reviewCommand(
        "cockpit.doc",
        "approve",
        "Stage snapshot approval",
        { shortcut: "Mod+Shift+Enter", vimSequence: ["a"] },
        c.approve,
        () => c.canApprove,
      ),
      consumeWhenDisabled: c.comment === null,
    },
    vim(
      "quickApprove",
      "Quick approve and send",
      "A",
      c.openQuickApproval,
      () => c.canQuickApprove,
    ),
    ...(c.pin ? [vim("pin", "Pin / unpin document", "p", c.pin)] : []),
    ...(c.promote ? [vim("promote", "Promote / move document", "M", c.promote)] : []),
    ...(c.openSession
      ? [vim("openSession", "Open originating session beside review", "o", c.openSession)]
      : []),
  ];
}
