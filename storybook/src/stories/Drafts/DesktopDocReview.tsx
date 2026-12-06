import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase, InputBase } from "@mui/material";
import {
  CheckCircleOutlineRounded,
  ContentCopyOutlined,
  DifferenceOutlined,
  SendRounded,
} from "@mui/icons-material";
import {
  Action,
  ChromeAction,
  CloseAction,
  Keycap,
  KeyClaim,
  KeyScope,
  MicroBadge,
  ReaderViewport,
  Stack,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
  uiSize,
  UI_TYPE,
} from "@cowboy/web/ui";
import type { PlanParagraph } from "./cockpitFixtures";
import { isLeaderKey, LEADER_GROUP_KEYS } from "./DesktopArtifactViewers";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import { imeOwnsKey, isEditableTarget, physicalKey } from "./desktopKeyOwnership";
import { markdownCodeFontSize } from "@cowboy/web/markdown/markdownStyles";

/**
 * The review is always sendable text: every pending annotation becomes a
 * numbered section quoting the passage it is about, under a header naming the
 * document and revision, so the agent can act on it without the UI.
 */
export function compileReviewText(
  path: string,
  revision: string,
  annotations: readonly DocAnnotation[],
): string {
  const items = annotations.map(
    (a, i) =>
      `### ${String(i + 1)}. ${a.section}\n> ${a.quote.replace(/\n/g, "\n> ")}\n\n${a.comment}`,
  );
  return [
    `## Review of \`${path}\` @ ${revision}`,
    `${String(annotations.length)} comment${annotations.length === 1 ? "" : "s"} — address each, then reply with what changed.`,
    ...items,
  ].join("\n\n");
}

export interface DesktopDocReviewProps {
  path: string;
  revision: string;
  title: string;
  subtitle: string;
  paragraphs: readonly PlanParagraph[];
  annotations: readonly DocAnnotation[];
  targetLabel: string;
  onAddAnnotation: (annotation: DocAnnotation) => void;
  onResolveAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  /** Stage the compiled review text into the target session's Prompt (never blind-send). */
  onStageText: (text: string) => void;
  onCopyText: (text: string) => void;
  onApprove: () => void;
  newId: () => string;
  /**
   * Mounted inside the Artifact Browser: the browser's header already shows
   * the path and its notes bar carries Copy / Approve / Stage, so the reader
   * drops its own path and footer (no CSS reaching into its children).
   */
  embedded?: boolean | undefined;
  /** What the diff compares against, for its labels ("the last review"). */
  baseLabel?: string | undefined;
}

/** Inline Markdown in section text: `code`, **bold** and *emphasis* (V-01). */
/**
 * Inline code keeps the shared Markdown code-to-prose proportion, snapped to a
 * UI type step for its host text (R3-18, S-06): `markdownCodeFontSize(15)` in
 * reading prose, `markdownCodeFontSize(11.5)` in caption-sized note cards.
 */
function InlineMarkdown({
  text,
  codeSize = markdownCodeFontSize(15),
}: {
  text: string;
  codeSize?: string | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
          return (
            <Box
              key={i}
              component="code"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: codeSize,
                px: "0.3em",
                borderRadius: `${String(UI_RADIUS.tail)}px`,
                bgcolor: tokens.surface.subtle,
                border: `1px solid ${tokens.border.subtle}`,
              }}
            >
              {part.slice(1, -1)}
            </Box>
          );
        if (part.startsWith("**") && part.endsWith("**") && part.length > 3)
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) return <em key={i}>{part.slice(1, -1)}</em>;
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </>
  );
}

// `D` is the diff chip's own keycap; the legend never repeats it (C-07).
const LEGEND: readonly [string, string][] = [
  ["j/k", "section"],
  ["c", "comment"],
  ["n/N", "note"],
];

/**
 * Doc review (FOCUS.md "Doc review"): keyboard-first reading and annotation.
 * The reader owns its keys while focused — `j/k` `gg/G` move the section
 * cursor, `c` comments on it (`⌘↵` save, `Esc` cancel), `n/N` walk notes, `r`
 * resolves and `x` removes the focused note, `D` toggles the diff, `⌘↵`
 * stages the compiled review into the target Prompt, `␣Y` copies it as text,
 * `⌘⇧↵` approves. No edge stripes: the cursor is a neutral fill, sections
 * with notes an accent tint, diffs a badge.
 */
export function DesktopDocReview({
  path,
  revision,
  title,
  subtitle,
  paragraphs,
  annotations,
  targetLabel,
  onAddAnnotation,
  onResolveAnnotation,
  onRemoveAnnotation,
  onStageText,
  onCopyText,
  onApprove,
  newId,
  embedded = false,
  baseLabel = "the last review",
}: DesktopDocReviewProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const [cursor, setCursor] = useState(0);
  const [noteCursor, setNoteCursor] = useState<number | null>(null);
  const [composing, setComposing] = useState<PlanParagraph | null>(null);
  const [draft, setDraft] = useState("");
  const [diff, setDiff] = useState(true);
  const [owns, setOwns] = useState(false);
  const pendingG = usePendingG();
  /** The previous leader key opened a hub group (`␣T`…): this one is its second key. */
  const leaderGroupRef = useRef(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const pending = annotations.filter((a) => a.status === "draft");
  const text = compileReviewText(path, revision, pending);

  useEffect(() => {
    if (composing) requestAnimationFrame(() => composerRef.current?.focus());
  }, [composing]);

  // The section cursor stays in view (j/k/gg/G/n/N).
  const sectionId = paragraphs[cursor]?.id;
  useEffect(() => {
    if (!sectionId) return;
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-doc-section="${CSS.escape(sectionId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [sectionId]);

  const cancelComposer = () => {
    setComposing(null);
    setDraft("");
    rootRef.current?.focus({ preventScroll: true });
  };

  const saveNote = () => {
    if (!composing || !draft.trim()) return;
    onAddAnnotation({
      id: newId(),
      section: composing.section,
      quote: composing.text.slice(0, 96),
      comment: draft.trim(),
      status: "draft",
    });
    setDraft("");
    setComposing(null);
    requestAnimationFrame(() => rootRef.current?.focus());
  };

  /** Standalone `␣` leader (no cockpit hub on the page). */
  const localLeaderRef = useRef(false);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // An owner upstream (the artifact pane, a layer) already used the key, or
    // it continues the hub's leader (`␣T R` must not resolve a note, R2-02).
    if (e.defaultPrevented || isLeaderKey(e)) return;
    // IME composition owns every key, Esc and ⌘↵ included (L-18, K-07).
    if (imeOwnsKey(e.nativeEvent)) return;
    const hubLeader = document.documentElement.dataset.desktopLeader;
    if (!embedded && hubLeader !== "armed") {
      // Standalone (never mounted unembedded in the cockpit; a stale hub
      // `idle` mark may linger in the preview iframe): a local leader so the footer's `␣Y`
      // works here too (R3-08). Space arms it; the next key resolves it.
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (bare && e.key === " " && !isEditableTarget(e.target)) {
        e.preventDefault();
        if (!e.repeat) localLeaderRef.current = !localLeaderRef.current;
        return;
      }
      if (localLeaderRef.current && !isBareModifierKey(e.key)) {
        localLeaderRef.current = false;
        if (bare && !e.repeat && physicalKey(e.nativeEvent).toLowerCase() === "y") {
          e.preventDefault();
          e.stopPropagation();
          onCopyText(text);
        }
        return;
      }
    }
    if (hubLeader === "armed") {
      // The hub owns every leader key; standalone, the reader's footer `␣Y`
      // (copy the review) is read here and the hub closes its leader itself
      // (an unbound root key). Embedded, the artifact pane owns `␣Y`.
      const group = leaderGroupRef.current;
      const k = e.key === " " ? " " : physicalKey(e.nativeEvent).toLowerCase();
      leaderGroupRef.current = !group && LEADER_GROUP_KEYS.has(k);
      if (!embedded && !group && k === "y" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat)
        onCopyText(text);
      return;
    }
    leaderGroupRef.current = false;
    const inComposer = composerRef.current !== null && e.target === composerRef.current;
    if (composing && (inComposer || e.key === "Escape")) {
      // The composer owns its keys while it has focus; Esc cancels from anywhere.
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelComposer();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        saveNote();
      }
      return;
    }
    if (e.nativeEvent.isComposing || e.altKey) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.shiftKey && e.key === "Enter") {
      e.preventDefault();
      onApprove();
      return;
    }
    if (mod && e.key === "Enter") {
      e.preventDefault();
      if (pending.length) onStageText(text);
      return;
    }
    if (mod || isBareModifierKey(e.key)) return;
    // Physical letters (non-Latin layouts keep the map); case follows Shift.
    const k = physicalKey(e.nativeEvent);
    // `gg` within timeoutlen; any other continuation is consumed (FOCUS.md).
    if (pendingG.take()) {
      e.preventDefault();
      e.stopPropagation();
      if (k === "g") setCursor(0);
      return;
    }
    let handled = true;
    const last = Math.max(0, paragraphs.length - 1);
    if (k === "j" || k === "ArrowDown") setCursor((c) => Math.min(last, c + 1));
    else if (k === "k" || k === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
    else if (k === "G") setCursor(last);
    else if (k === "g") pendingG.arm();
    else if (k === "c" || k === "Enter") {
      // A kept draft (composer blurred) is resumed, not replaced.
      if (composing) composerRef.current?.focus();
      else setComposing(paragraphs[cursor] ?? null);
    }
    else if (k === "n" || k === "N") {
      if (!annotations.length) return;
      setNoteCursor((n) => {
        const next =
          n === null ? 0 : (n + (k === "n" ? 1 : -1) + annotations.length) % annotations.length;
        const sec = annotations[next]?.section;
        const pi = paragraphs.findIndex((p) => p.section === sec);
        if (pi >= 0) setCursor(pi);
        return next;
      });
    } else if (k === "r" && noteCursor !== null && annotations[noteCursor]?.status === "draft")
      onResolveAnnotation(annotations[noteCursor].id);
    else if (k === "x" && noteCursor !== null && annotations[noteCursor]) {
      onRemoveAnnotation(annotations[noteCursor].id);
      setNoteCursor(null);
    } else if (k === "D") setDiff((v) => !v);
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <Box
      ref={rootRef}
      tabIndex={0}
      data-desktop-keys="own"
      data-ui-doc-review=""
      onFocus={() => setOwns(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOwns(false);
      }}
      onKeyDown={onKeyDown}
      sx={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        outline: "none",
      }}
    >
      <ReaderViewport
        sx={{ flex: 1, minHeight: 0 }}
        header={
          <Stack
            direction="row"
            justify="space-between"
            align="center"
            // Space first (S-03): the legend wraps under the path instead of
            // colliding with it when the reader is narrow.
            sx={{ flexWrap: "wrap", rowGap: uiSize(4), columnGap: uiSize(10), minWidth: 0 }}
          >
            <Stack direction="row" gap="sm" align="center" sx={{ minWidth: 0, flex: "1 1 auto" }}>
              {embedded ? null : (
                <Text role="mono" truncate>
                  {path}
                </Text>
              )}
              <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
                {revision}
              </Text>
            </Stack>
            <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0, flexWrap: "wrap" }}>
              {/* Live legend: the reader's keys, lit while it owns focus (dim while typing a note). */}
              <KeyScope focused={owns && !composing}>
                {LEGEND.map(([keys, label]) => (
                  <Box
                    key={keys}
                    sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
                  >
                    <Keycap keys={keys} size="xs" state={owns && !composing ? "available" : "inactive"} />
                    <Text role="micro" tone="muted">
                      {label}
                    </Text>
                  </Box>
                ))}
              </KeyScope>
              <ChromeAction
                label={diff ? `Hide changes since ${baseLabel}` : `Show changes since ${baseLabel}`}
                icon={<DifferenceOutlined />}
                shortcut="D"
                active={diff}
                inScope={owns && !composing}
                onClick={() => setDiff((v) => !v)}
              />
            </Stack>
          </Stack>
        }
        marginRail={
          <>
            <Text role="overline" tone="muted">{`Notes · ${String(annotations.length)}`}</Text>
            {composing ? (
              <Box
                sx={{
                  p: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  bgcolor: tokens.surface.elevated,
                  border: `1px solid ${tokens.accent.softBorder}`,
                }}
              >
                <Text role="micro" tone="accent" weight={650}>
                  {composing.section}
                </Text>
                <InputBase
                  inputRef={composerRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onFocus={() => setComposerFocused(true)}
                  // Clicking away from an empty note closes it; a typed draft
                  // stays (resume with c) and the reader's keys work again.
                  onBlur={() => {
                    setComposerFocused(false);
                    if (!draft.trim()) setComposing(null);
                  }}
                  placeholder="What should change?"
                  multiline
                  minRows={2}
                  fullWidth
                  sx={{ mt: uiSize(4), fontSize: UI_TYPE.md, color: tokens.text.primary }}
                />
                {/* The composer owns Esc while open (from anywhere in the reader)
                    and ⌘↵ Save only while it has focus (one live Esc/⌘↵, L74). */}
                <KeyClaim keys={composerFocused ? ["Esc", "⌘↵"] : ["Esc"]} active={owns}>
                  <Stack direction="row" justify="flex-end" align="center" gap="xs" sx={{ mt: uiSize(6) }}>
                    <CloseAction subject="note" onClick={cancelComposer} />
                    <KeyScope focused={composerFocused}>
                      <Action
                        variant="primary"
                        shortcut="⌘↵"
                        icon={<SendRounded fontSize="inherit" />}
                        disabled={!draft.trim()}
                        onClick={saveNote}
                      >
                        Save
                      </Action>
                    </KeyScope>
                  </Stack>
                </KeyClaim>
              </Box>
            ) : null}
            {annotations.map((a, i) => {
              const focused = noteCursor === i;
              return (
                <Box
                  key={a.id}
                  // Not a button: it holds the Resolve / Remove actions, and
                  // interactive controls never nest (D-11, V-07). The pointer
                  // still selects it; the keyboard uses n / N.
                  role="group"
                  aria-label={`Note on ${a.section}`}
                  onClick={() => {
                    setNoteCursor(i);
                    const pi = paragraphs.findIndex((p) => p.section === a.section);
                    if (pi >= 0) setCursor(pi);
                  }}
                  sx={{
                    cursor: "pointer",
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    p: uiSize(8),
                    borderRadius: `${String(UI_RADIUS.control)}px`,
                    bgcolor: focused ? tokens.surface.selected : tokens.surface.panel,
                    border: `1px solid ${tokens.border.subtle}`,
                    opacity: a.status === "resolved" ? 0.55 : 1,
                  }}
                >
                  <Stack direction="row" gap="xs" align="center" justify="space-between">
                    <Text role="micro" tone="secondary" weight={620} truncate>
                      {a.section}
                    </Text>
                    {a.status === "resolved" ? (
                      <MicroBadge
                        id="resolved"
                        label="Resolved"
                        tone="success"
                        icon={<CheckCircleOutlineRounded />}
                      />
                    ) : null}
                  </Stack>
                  <Text
                    role="micro"
                    tone="muted"
                    sx={{
                      display: "block",
                      mt: uiSize(4),
                      fontFamily: UI_FONT_FAMILY.reading,
                      fontStyle: "italic",
                    }}
                  >
                    {`“${a.quote}”`}
                  </Text>
                  <Text role="caption" sx={{ display: "block", mt: uiSize(4) }}>
                    <InlineMarkdown text={a.comment} codeSize={markdownCodeFontSize(11.5)} />
                  </Text>
                  {focused ? (
                    // `r` / `x` are the reader's keys: live only while it owns focus (C-06).
                    <KeyScope focused={owns && !composing}>
                    <Stack direction="row" gap="xs" align="center" sx={{ mt: uiSize(6) }}>
                      {a.status === "draft" ? (
                        <Action variant="ghost" shortcut="r" onClick={() => onResolveAnnotation(a.id)}>
                          Resolve
                        </Action>
                      ) : null}
                      <Action
                        variant="ghost"
                        shortcut="x"
                        onClick={() => {
                          onRemoveAnnotation(a.id);
                          setNoteCursor(null);
                        }}
                      >
                        Remove
                      </Action>
                    </Stack>
                    </KeyScope>
                  ) : null}
                </Box>
              );
            })}
          </>
        }
        footer={
          embedded ? undefined : (
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(6),
              px: uiSize(12),
              py: uiSize(6),
              bgcolor: tokens.surface.subtle,
              borderTop: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Text role="micro" tone="muted" truncate sx={{ flex: 1, minWidth: 0 }}>
              {pending.length
                ? `${String(pending.length)} pending → ${targetLabel} Prompt (you review before it sends)`
                : "No pending notes"}
            </Text>
            <ChromeAction
              label="Copy the review as text"
              icon={<ContentCopyOutlined />}
              shortcut="␣Y"
              onClick={() => onCopyText(text)}
            />
            {/* ⌘⇧↵ / ⌘↵ are the reader's keys: lit only while it owns focus and
                the note field does not (C-06, L-18). */}
            <KeyScope focused={owns && !composing}>
            <ChromeAction
              label="Approve this revision"
              icon={<CheckCircleOutlineRounded />}
              shortcut="⌘⇧↵"
              onClick={onApprove}
            />
            <ChromeAction
              label={`Stage ${String(pending.length)} comments into ${targetLabel}'s Prompt`}
              icon={<SendRounded />}
              text={String(pending.length)}
              shortcut="⌘↵"
              tone="primary"
              disabled={pending.length === 0}
              onClick={() => onStageText(text)}
            />
            </KeyScope>
          </Box>
          )
        }
      >
        <Stack gap="md">
          <Stack gap="xs">
            <Text
              role="title"
              // Document titles use the UI face (L80): the Reading font is for prose.
              sx={{ fontSize: UI_TYPE["2xl"], fontFamily: UI_FONT_FAMILY.ui }}
            >
              {title}
            </Text>
            <Text role="caption" tone="muted">
              {subtitle}
            </Text>
          </Stack>
          {paragraphs.map((p, i) => {
            const isCursor = owns && i === cursor;
            const hasNote = annotations.some((a) => a.section === p.section);
            return (
              <ButtonBase
                key={p.id}
                data-doc-section={p.id}
                onClick={() => {
                  setCursor(i);
                  setComposing(p);
                }}
                sx={{
                  display: "block",
                  textAlign: "left",
                  width: "100%",
                  px: uiSize(12),
                  py: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  // Fill-only states (FOCUS.md): cursor = neutral raised fill,
                  // noted = accent tint; diffs are badges, never edge stripes.
                  bgcolor: isCursor
                    ? tokens.surface.selected
                    : hasNote
                      ? tokens.accent.focusFill
                      : "transparent",
                  "&:hover": { bgcolor: isCursor ? tokens.surface.selected : tokens.surface.hover },
                }}
              >
                <Stack direction="row" gap="xs" align="center">
                  <Text role="overline" tone={hasNote ? "accent" : "muted"}>
                    {p.section}
                  </Text>
                  {diff && p.diff !== "unchanged" ? (
                    <MicroBadge
                      id="diff"
                      label={p.diff === "added" ? `Added since ${baseLabel}` : `Edited since ${baseLabel}`}
                      tone={p.diff === "added" ? "success" : "warning"}
                      icon={<DifferenceOutlined />}
                    />
                  ) : null}
                  {isCursor ? <Keycap keys="c" size="xs" state="active" /> : null}
                </Stack>
                <Text role="reading" sx={{ display: "block", mt: uiSize(4) }}>
                  <InlineMarkdown text={p.text} />
                </Text>
              </ButtonBase>
            );
          })}
        </Stack>
      </ReaderViewport>
    </Box>
  );
}
