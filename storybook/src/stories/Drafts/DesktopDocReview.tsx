import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase, InputBase } from "@mui/material";
import {
  CheckCircleOutlineRounded,
  ContentCopyOutlined,
  DifferenceOutlined,
  SendRounded,
} from "@mui/icons-material";
import {
  ChromeAction,
  Keycap,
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
}

const LEGEND: readonly [string, string][] = [
  ["j/k", "section"],
  ["c", "comment"],
  ["n/N", "note"],
  ["r", "resolve"],
  ["D", "diff"],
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
  const pendingG = useRef(false);
  const pending = annotations.filter((a) => a.status === "draft");
  const text = compileReviewText(path, revision, pending);

  useEffect(() => {
    if (composing) requestAnimationFrame(() => composerRef.current?.focus());
  }, [composing]);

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

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (composing) {
      if (e.key === "Escape") {
        e.preventDefault();
        setComposing(null);
        setDraft("");
        rootRef.current?.focus();
      } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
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
    if (mod) return;
    const k = e.key;
    if (k !== "g") pendingG.current = false;
    let handled = true;
    if (k === "j" || k === "ArrowDown") setCursor((c) => Math.min(paragraphs.length - 1, c + 1));
    else if (k === "k" || k === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
    else if (k === "G") setCursor(paragraphs.length - 1);
    else if (k === "g") {
      if (pendingG.current) setCursor(0);
      pendingG.current = !pendingG.current;
    } else if (k === "c" || k === "Enter") setComposing(paragraphs[cursor] ?? null);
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
    } else if (k === "r" && noteCursor !== null && annotations[noteCursor])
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
            sx={{ flexWrap: "nowrap", minWidth: 0 }}
          >
            <Stack direction="row" gap="sm" align="center" sx={{ minWidth: 0 }}>
              <Text role="mono" truncate>
                {path}
              </Text>
              <Text role="micro" tone="muted">
                {revision}
              </Text>
            </Stack>
            <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
              {/* Live legend: the reader's keys, lit while it owns focus. */}
              {LEGEND.map(([keys, label]) => (
                <Box
                  key={keys}
                  sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
                >
                  <Keycap keys={keys} size="xs" state={owns ? "available" : "inactive"} />
                  <Text role="micro" tone="muted">
                    {label}
                  </Text>
                </Box>
              ))}
              <ChromeAction
                label={diff ? "Hide changes since v1" : "Show changes since v1"}
                icon={<DifferenceOutlined />}
                shortcut="D"
                active={diff}
                inScope={owns}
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
                  placeholder="What should change?"
                  multiline
                  minRows={2}
                  fullWidth
                  sx={{ mt: uiSize(4), fontSize: UI_TYPE.md, color: tokens.text.primary }}
                />
                <Stack direction="row" justify="flex-end" gap="xs" sx={{ mt: uiSize(6) }}>
                  <Keycap keys="Esc" size="xs" />
                  <Text role="micro" tone="muted">
                    cancel
                  </Text>
                  <Keycap keys="⌘↵" size="xs" state="active" />
                  <Text role="micro" tone="muted">
                    save
                  </Text>
                </Stack>
              </Box>
            ) : null}
            {annotations.map((a, i) => {
              const focused = noteCursor === i;
              return (
                <ButtonBase
                  key={a.id}
                  onClick={() => {
                    setNoteCursor(i);
                    const pi = paragraphs.findIndex((p) => p.section === a.section);
                    if (pi >= 0) setCursor(pi);
                  }}
                  sx={{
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
                    {a.comment}
                  </Text>
                  {focused ? (
                    <Stack direction="row" gap="xs" align="center" sx={{ mt: uiSize(6) }}>
                      <Keycap keys="r" size="xs" />
                      <Text role="micro" tone="muted">
                        resolve
                      </Text>
                      <Keycap keys="x" size="xs" />
                      <Text role="micro" tone="muted">
                        remove
                      </Text>
                    </Stack>
                  ) : null}
                </ButtonBase>
              );
            })}
          </>
        }
        footer={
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
          </Box>
        }
      >
        <Stack gap="md">
          <Stack gap="xs">
            <Text
              role="title"
              sx={{ fontSize: UI_TYPE["2xl"], fontFamily: UI_FONT_FAMILY.reading }}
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
                      label={p.diff === "added" ? "Added in v2" : "Edited since v1"}
                      tone={p.diff === "added" ? "success" : "warning"}
                      icon={<DifferenceOutlined />}
                    />
                  ) : null}
                  {isCursor ? <Keycap keys="c" size="xs" state="active" /> : null}
                </Stack>
                <Text role="reading" sx={{ display: "block", mt: uiSize(4) }}>
                  {p.text}
                </Text>
              </ButtonBase>
            );
          })}
        </Stack>
      </ReaderViewport>
    </Box>
  );
}
