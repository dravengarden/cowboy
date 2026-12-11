import { Box, Chip, Stack, TextField } from "@mui/material";
import { useMemo, useRef } from "react";
import { Markdown } from "../../Markdown";
import {
  Action,
  Keycap,
  KeyScope,
  Notice,
  Text,
  UI_FONT_FAMILY,
  useUiTokens,
  uiSize,
} from "../../ui";
import { shortcutKey } from "../commands/imeShortcut";
import { desktopCompositionActive } from "../commands/keyIntent";
import { unifiedDiff } from "../../tools/diff";
import { docReviewCommands, useDocReviewController } from "./useDocReviewController";
import { BilingualDocRows } from "./BilingualDocRows";
import { ReviewCommands } from "./useReviewCommands";
import {
  reviewDocumentKey,
  reviewTruncated,
  type DocReviewKind,
  type ReviewSnapshot,
} from "./reviewSnapshot";
import { translationDegradedMessage } from "./translationModel";
import { useApprovedDiff } from "./useReviewedDocument";
import { ConfirmApproveSheet } from "./ConfirmApproveSheet";

export interface DocReviewProps extends ReviewSnapshot {
  kind: DocReviewKind;
  docPath: string;
  previousText?: string;
  /** The host's successful explicit reload, distinct from a passive live poll. */
  refreshGeneration?: number;
  diskChanged?: boolean;
  refreshPending?: boolean;
  approvalBlockedReason?: string;
  approvalGuardNow?: () => string | undefined;
  originatingSessionStatus?: string | null;
  readingRequest?: number;
  initialReadingMode?: import("./annotations").ReadingMode;
  onPickNotesTarget?: (compiled: string) => void;
  otherArtifactNotes?: string;
  /** The immutable originating session (null after purge). */
  sessionId?: string | null;
  /** Changes only where review notes are staged, never an approval target. */
  notesTargetSessionId?: string;
  /** For isolated fixtures only; real readers consult the session inventory. */
  targetWritable?: boolean;
  /** Queue a separate message in sessionId, using the supplied operation ID.
   * Do not append to, replace, or send the existing composer draft. */
  onQuickApprove?: (prompt: string, operationId: string) => void | Promise<void>;
  focused?: boolean;
  onRefresh?: () => void;
  onOpenPath?: (path: string) => void;
  onPin?: () => void;
  onPromote?: () => void;
  onOpenSession?: (mode: import("./annotations").ReadingMode) => void;
  onRemove?: () => void;
  onRestore?: () => void;
}

type Controller = ReturnType<typeof useDocReviewController>;

function DiffText({ from, to, label }: { from: string; to: string; label: string }) {
  const diff = useMemo(() => unifiedDiff(from, to), [from, to]);
  const tokens = useUiTokens();
  return (
    <Stack gap={0.5} sx={{ p: 1, border: 1, borderColor: "divider", mb: 1 }}>
      <Text>
        {label} · +{diff.added} −{diff.removed}
      </Text>
      {diff.added || diff.removed ? (
        <Box
          component="pre"
          sx={{
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            fontFamily: UI_FONT_FAMILY.mono,
            m: 0,
          }}
        >
          {diff.text.split("\n").map((line, i) => (
            <Box
              component="div"
              key={i}
              sx={{
                color:
                  line[0] === "+"
                    ? tokens.tones.success.fg
                    : line[0] === "-"
                      ? tokens.tones.error.fg
                      : "text.secondary",
              }}
            >
              {line}
            </Box>
          ))}
        </Box>
      ) : (
        <Text tone="muted">Markdown text unchanged (metadata or revision may have changed).</Text>
      )}
    </Stack>
  );
}

function DocDiff({ c, props }: { c: Controller; props: DocReviewProps }) {
  // Prefer the amended disk package for the approved baseline if the first
  // poll noticed an amendment; retain a separate reviewed-to-disk comparison.
  const live = c.status === "live";
  const latest = live && (props.spec?.derived_state === "Amended" || c.stale) ? props : c.reviewed;
  const approved = useApprovedDiff(props.sessionId ?? undefined, latest, c.diff && live);
  if (!c.diff) return null;
  return (
    <>
      {live && c.stale && (
        <DiffText from={c.reviewed.text} to={props.text} label="Reviewed snapshot → disk" />
      )}
      {live && approved.required ? (
        approved.result?.error ? (
          <Notice tone="warning">{approved.result.error}</Notice>
        ) : approved.result?.text !== undefined ? (
          <DiffText
            from={approved.result.text}
            to={latest.text}
            label="Approved blob → current snapshot"
          />
        ) : (
          <Text tone="muted">
            {approved.oid ? "Loading approved blob…" : "No approved blob available"}
          </Text>
        )
      ) : c.previousText !== undefined ? (
        <DiffText
          from={c.previousText}
          to={c.reviewed.text}
          label="Last viewed → reviewed snapshot"
        />
      ) : (
        (!live || !c.stale) && <Text tone="muted">No previous revision available</Text>
      )}
    </>
  );
}

function NotesRail({ c }: { c: Controller }) {
  const tokens = useUiTokens();
  if (!c.model.notes.length) return null;
  return (
    <Stack
      aria-label="Review notes"
      sx={{
        width: uiSize(220),
        maxWidth: "42%",
        minWidth: 0,
        overflow: "auto",
        borderLeft: 1,
        borderColor: "divider",
      }}
    >
      {c.model.notes.map((note, i) => (
        <Box
          key={note.id}
          onClick={() => c.selectNote(i)}
          sx={{
            p: 1,
            bgcolor: i === c.note ? tokens.surface.subtle : undefined,
            overflowWrap: "anywhere",
          }}
        >
          <Text tone="muted">
            {note.section}
            {note.resolved ? " · Resolved" : ""}
            {note.readingMode !== "en" ? " · Chinese view" : ""}
          </Text>
          {note.orphaned && (
            <Notice compact tone="warning">
              Orphaned · original passage
            </Notice>
          )}
          <Markdown text={note.comment} />
          {note.orphaned && (
            <Box component="details">
              <summary>Canonical quote</summary>
              <Markdown text={note.quote} />
            </Box>
          )}
          {c.canAnnotate && (
            <>
              <Action onClick={() => c.model.resolve(note.id)}>
                {note.resolved ? "Reopen" : "Resolve"} <Keycap keys="r" />
              </Action>
              <Action onClick={() => c.model.remove(note.id)}>
                Remove <Keycap keys="x" />
              </Action>
            </>
          )}
        </Box>
      ))}
    </Stack>
  );
}

function DocReviewBar({ c, focusReader }: { c: Controller; focusReader: () => void }) {
  const close = () => {
    if (desktopCompositionActive()) return;
    c.setComment(null);
    focusReader();
  };
  const save = () => {
    if (desktopCompositionActive()) return;
    c.save();
    focusReader();
  };
  return (
    <>
      {c.comment && (
        <Stack direction="row" gap={1} sx={{ p: 1 }}>
          <TextField
            autoFocus
            multiline
            fullWidth
            disabled={!c.canAnnotate}
            label="Comment"
            value={c.comment.text}
            onChange={(e) =>
              c.setComment((draft) => (draft ? { ...draft, text: e.target.value } : null))
            }
            onKeyDown={(e) => {
              const key = shortcutKey(e.nativeEvent);
              if (key === null) return;
              if (key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                close();
              } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                save();
              }
            }}
          />
          <Action disabled={!c.canAnnotate} onClick={save}>
            Add <Keycap keys="⌘↵" />
          </Action>
          <Action onClick={close}>Cancel</Action>
        </Stack>
      )}
      <Stack
        direction="row"
        gap={1}
        alignItems="center"
        flexWrap="wrap"
        sx={{ p: 1, borderTop: 1, borderColor: "divider" }}
      >
        <Action disabled={!c.canAnnotate || !c.blocks.length} onClick={c.startComment}>
          Comment <Keycap keys="c" />
        </Action>
        <Text tone="muted">j/k block · [[/]] heading · gg/G ends · n/N notes</Text>
        <Box sx={{ flex: 1 }} />
        <Action disabled={!c.compiled} onClick={() => c.target.copy(c.compiled)}>
          Copy <Keycap keys="␣Y" />
        </Action>
        <Action disabled={!c.canStageNotes} onClick={c.stageNotes}>
          Stage <Keycap keys="s" /> <Keycap keys="⌘↵" />
        </Action>
        <Action disabled={!c.canApprove} onClick={c.approve}>
          Approve <Keycap keys="a" /> <Keycap keys="⌘⇧↵" />
        </Action>
        {c.supportsQuickApprove && (
          <Action disabled={!c.canQuickApprove} onClick={c.openQuickApproval}>
            Quick approve &amp; send <Keycap keys="A" />
          </Action>
        )}
        {c.reason && <Text tone="muted">{c.reason}</Text>}
      </Stack>
    </>
  );
}

function DocStatus({ c, props }: { c: Controller; props: DocReviewProps }) {
  switch (c.status) {
    case "live":
      return c.stale ? (
        <Notice
          compact
          tone="warning"
          action={
            <Stack direction="row" gap={0.5}>
              <Action onClick={c.reload}>
                Reload <Keycap keys="gR" />
              </Action>
              <Action disabled={!c.canDiff} onClick={c.toggleDiff}>
                Diff <Keycap keys="D" />
              </Action>
            </Stack>
          }
        >
          Updated — {props.spec || c.reviewed.spec ? "Spec" : "Document"} changed on disk
        </Notice>
      ) : null;
    case "unavailable":
      return (
        <Notice
          compact
          tone="warning"
          action={
            <Action disabled={!c.canReload} onClick={c.reload}>
              Retry <Keycap keys="gR" />
            </Action>
          }
        >
          Worktree temporarily unavailable — retaining last snapshot. {props.error}
        </Notice>
      );
    case "closed_in_git": {
      const sha = props.closedIn ?? c.reviewed.closedIn;
      const targets =
        props.livingSpecTargets ??
        props.spec?.spec_meta?.targets ??
        c.reviewed.livingSpecTargets ??
        c.reviewed.spec?.spec_meta?.targets ??
        [];
      return (
        <Stack gap={0.5}>
          <Notice compact tone="neutral">
            Closed · Archived{sha ? ` @ ${sha.slice(0, 12)}` : ""}
          </Notice>
          {targets.length > 0 && (
            <Stack direction="row" gap={0.5} alignItems="center" flexWrap="wrap" sx={{ px: 1 }}>
              <Text tone="muted">Living Specs</Text>
              {targets.map((path) => (
                <Action
                  key={path}
                  disabled={!props.onOpenPath}
                  onClick={() => {
                    if (!desktopCompositionActive()) props.onOpenPath?.(path);
                  }}
                >
                  {path}
                </Action>
              ))}
            </Stack>
          )}
        </Stack>
      );
    }
    case "removed":
      return (
        <Notice
          compact
          tone="warning"
          action={
            (c.removeDoc || c.pin) && <Action onClick={c.removeDoc ?? c.pin}>Unpin / Remove</Action>
          }
        >
          Removed from worktree (last snapshot)
        </Notice>
      );
    case "deleted_draft":
      return (
        <Notice
          compact
          tone="neutral"
          action={
            <Stack direction="row" gap={0.5}>
              {c.restoreDoc && <Action onClick={c.restoreDoc}>Restore</Action>}
              {c.removeDoc && <Action onClick={c.removeDoc}>Remove</Action>}
            </Stack>
          }
        >
          Draft deleted
        </Notice>
      );
    case "detached":
      return (
        <Notice
          compact
          tone="neutral"
          action={c.removeDoc && <Action onClick={c.removeDoc}>Remove</Action>}
        >
          Originating session deleted (read-only snapshot)
        </Notice>
      );
  }
}

function DocHeader({ c, props }: { c: Controller; props: DocReviewProps }) {
  const provenance =
    c.status === "live"
      ? c.stale
        ? c.reviewed.provenance
        : (props.provenance ?? c.reviewed.provenance)
      : undefined;
  const revision = c.reviewed.revisionLabel ?? c.reviewed.revision;
  return (
    <>
      <Stack
        direction="row"
        alignItems="center"
        gap={0.5}
        flexWrap="wrap"
        sx={{ p: 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Box
          title={`${props.docPath} · ${c.reviewed.revision}`}
          sx={{ flex: "1 1 140px", minWidth: 0 }}
        >
          <Text as="div" truncate>
            {c.reviewed.title ?? props.docPath}
          </Text>
          <Text as="div" tone="muted" truncate>
            {revision.length > 24 ? revision.slice(0, 24) + "…" : revision}
            {props.originatingSessionStatus ? ` · Session: ${props.originatingSessionStatus}` : ""}
          </Text>
        </Box>
        {c.reviewed.spec?.derived_state && (
          <Text tone="muted">{c.reviewed.spec.derived_state}</Text>
        )}
        {c.reviewed.resourceLabel && (
          <Chip size="small" variant="outlined" label={c.reviewed.resourceLabel} />
        )}
        {c.reviewed.externalUrl && (
          <a href={c.reviewed.externalUrl} target="_blank" rel="noopener noreferrer">
            Open external resource
          </a>
        )}
        {provenance && (
          <Chip
            size="small"
            variant="outlined"
            title={`${provenance.machine} · ${provenance.branch} @ ${provenance.sha}`}
            label={`${provenance.machine} · ${provenance.branch} @ ${provenance.sha.slice(0, 12)}`}
          />
        )}
        {(["en", "bilingual", "zh"] as const).map((mode) => (
          <Action
            key={mode}
            active={mode === c.reading.mode}
            variant="ghost"
            onClick={() => c.reading.choose(mode)}
          >
            {mode === "en" ? "EN" : mode === "zh" ? "ZH" : "Bilingual"}
          </Action>
        ))}
        <Action variant="ghost" ariaLabel="Cycle reading mode" onClick={c.reading.cycle}>
          <Keycap keys="t" />
        </Action>
        <Action variant="ghost" ariaLabel="Toggle English translation" onClick={c.reading.toggle}>
          <Keycap keys="T" />
        </Action>
        <Action active={c.diff} disabled={!c.canDiff} onClick={c.toggleDiff}>
          Diff <Keycap keys="D" />
        </Action>
        {c.status === "live" && !c.stale && c.canReload && (
          <Action onClick={c.reload}>
            Reload <Keycap keys="gR" />
          </Action>
        )}
        {c.pin && c.status !== "removed" && (
          <Action onClick={c.pin}>
            Pin / unpin <Keycap keys="p" />
          </Action>
        )}
        {c.promote && (
          <Action onClick={c.promote}>
            Move <Keycap keys="M" />
          </Action>
        )}
        {c.openSession && (
          <Action onClick={c.openSession}>
            Open session beside <Keycap keys="o" />
          </Action>
        )}
      </Stack>
      <DocStatus c={c} props={props} />
      {(reviewTruncated(c.reviewed) || reviewTruncated(props)) && (
        <Notice compact tone="warning">
          Preview truncated — approval disabled
        </Notice>
      )}
      {c.translation.degradedReason && c.reading.mode !== "en" && (
        <Notice
          compact
          tone="neutral"
          action={
            <Action onClick={() => c.translation.retry(c.current)}>
              Retry translation <Keycap keys="R" />
            </Action>
          }
        >
          English only —{" "}
          {translationDegradedMessage(c.translation.degradedReason, c.translation.degradedMessage)}
        </Notice>
      )}
      {c.reading.mode !== "en" && c.translation.providerModel && !c.translation.degradedReason && (
        <Text tone="muted" sx={{ px: 1 }}>
          {c.translation.providerModel} ·{" "}
          {c.translation.allVerified ? "All translations verified" : "Translation on demand"}
        </Text>
      )}
    </>
  );
}

function ReviewDocument(props: DocReviewProps) {
  const c = useDocReviewController(props);
  const reader = useRef<HTMLDivElement>(null);
  return (
    <KeyScope focused={c.inScope}>
      <Stack
        ref={reader}
        data-ui-doc-review
        data-doc-reading-mode={c.reading.mode}
        data-doc-review-status={c.status}
        data-desktop-region="cockpit.doc"
        data-desktop-keys="own"
        data-desktop-focus-default
        tabIndex={0}
        sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}
      >
        <ReviewCommands enabled={props.focused !== false} commands={docReviewCommands(c)} />
        <DocHeader c={c} props={props} />
        <Stack direction="row" sx={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          <Box
            ref={c.viewport.scrollRef}
            data-cockpit-reader-scroll
            sx={{ flex: 1, minWidth: 0, overflow: "auto", overflowAnchor: "none", p: uiSize(8) }}
          >
            <DocDiff c={c} props={props} />
            <BilingualDocRows c={c} {...(props.onOpenPath ? { openPath: props.onOpenPath } : {})} />
          </Box>
          <NotesRail c={c} />
        </Stack>
        <DocReviewBar c={c} focusReader={() => reader.current?.focus({ preventScroll: true })} />
        {c.quickApproval && (
          <ConfirmApproveSheet
            intent={c.quickApproval}
            session={c.target.approvalSession}
            sourceSession={c.target.sourceSession}
            onCancel={c.cancelQuickApproval}
            onConfirm={() => void c.confirmQuickApproval()}
          />
        )}
      </Stack>
    </KeyScope>
  );
}

export function DocReviewSurface(props: DocReviewProps) {
  return (
    <ReviewDocument
      key={reviewDocumentKey(props.docId, props.sessionId, props.docPath)}
      {...props}
    />
  );
}
export const DesktopDocReview = DocReviewSurface;
