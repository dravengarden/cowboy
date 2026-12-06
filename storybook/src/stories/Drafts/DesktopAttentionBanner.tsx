import React, { useLayoutEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  ArrowForwardRounded,
  SnoozeOutlined,
  UnfoldLessRounded,
  UnfoldMoreRounded,
  VerticalSplitOutlined,
  MoreHorizOutlined,
} from "@mui/icons-material";
import {
  ChoiceMenu,
  KeyClaim,
  KeyScope,
  Keycap,
  OpensChevron,
  Text,
  UI_CHIP_LABEL,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import {
  ConversationApprovalDock,
  classifyApprovalRisk,
  riskMeta,
} from "./DesktopApprovalDockDraft";
import type { AttentionRequest } from "./desktopAttention";

/*
 * Attention banner (requirements L78, `docs/design/attention-banner.md` §3, §6).
 * One 32px line under the work-pane tab strip for a request that belongs to a
 * session or child not on screen: risk glyph (the only tone colour), Provider
 * mark, who and where, the request in mono, the queue position, then
 * `[Peek ␣A] [Go ␣AG ›] [⋯ ␣AM]`. It pushes the pane's content down, never
 * overlaps it, and is absent when nothing waits elsewhere. Peek expands it in
 * place into the dock's own approval card (`framing="peek"`), answered with
 * the same `␣A` letters; while open it owns `Esc` (KeyClaim, L74).
 *
 * Space first (L63): when short it folds right to left — `⋯` first (Snooze
 * keeps `␣AZ`), then Peek's label, then Go's label. Keycaps always stay.
 */

export interface DesktopAttentionBannerProps {
  request: AttentionRequest;
  /** 1-based position in the banner queue (oldest first). */
  position: number;
  total: number;
  peek: boolean;
  /** Answer state shared with the dock (taken choice spins). */
  takenId: string | null;
  courseOpen: boolean;
  moreOpen: boolean;
  onMoreOpenChange: (open: boolean) => void;
  onTogglePeek: () => void;
  onGo: () => void;
  onSnooze: () => void;
  /** Absent when the request's session cannot share this window (another session). */
  onOpenInPane?: (() => void) | undefined;
  onAnswer: (choiceId: string) => void;
  onSendCourse: (text: string) => void;
  onCancelCourse: () => void;
}

type Fold = 0 | 1 | 2 | 3;

/** Design-px widths below which the banner sheds one more thing (§6). */
const FOLD_AT: readonly number[] = [640, 560, 480];

function BannerChip({
  label,
  icon,
  text,
  shortcut,
  active = false,
  opens = false,
  onClick,
  data,
}: {
  label: string;
  icon: React.ReactNode;
  text?: string | undefined;
  shortcut: string;
  active?: boolean | undefined;
  opens?: boolean | undefined;
  onClick: () => void;
  data: string;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      data-ui-chrome-action="neutral"
      data-desktop-attention-action={data}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        height: uiSize(24),
        pl: uiSize(6),
        pr: uiSize(opens ? 1 : 3),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
        color: active ? tokens.accent.fg : tokens.text.secondary,
        ...UI_CHIP_LABEL,
        fontFamily: UI_FONT_FAMILY.ui,
        flexShrink: 0,
        whiteSpace: "nowrap",
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
          borderColor: active ? tokens.accent.softBorder : tokens.border.strong,
          color: active ? tokens.accent.fg : tokens.text.primary,
        },
      }}
    >
      <Box component="span" sx={{ display: "inline-flex", fontSize: UI_TYPE.lg, lineHeight: 0 }}>
        {icon}
      </Box>
      {text ? <span>{text}</span> : null}
      <Keycap keys={shortcut} size="xs" state={active ? "active" : "available"} />
      {opens ? <OpensChevron /> : null}
    </ButtonBase>
  );
}

export function DesktopAttentionBanner({
  request,
  position,
  total,
  peek,
  takenId,
  courseOpen,
  moreOpen,
  onMoreOpenChange,
  onTogglePeek,
  onGo,
  onSnooze,
  onOpenInPane,
  onAnswer,
  onSendCourse,
  onCancelCourse,
}: DesktopAttentionBannerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const risk = request.risk ?? classifyApprovalRisk(request.subject);
  const meta = riskMeta(risk, tokens);
  const g14 = { fontSize: uiSize(14) };

  const rootRef = useRef<HTMLDivElement | null>(null);
  const [fold, setFold] = useState<Fold>(0);
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10.4;
      const design = (el.clientWidth * 10.4) / rootPx;
      const next = FOLD_AT.filter((w) => design < w).length as Fold;
      setFold((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // The global font scale lives on <html>: a scale change re-measures even
    // when the banner's pixel width stays the same (L-09).
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-font-scale"] });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, []);

  const oneLine = request.subject
    .split("\n")
    .map((l) => l.trim().replace(/\\$/, "").trim())
    .join(" ");

  return (
    <KeyClaim keys={["Esc"]} active={peek}>
      <KeyScope focused={peek}>
        <Box
          ref={rootRef}
          role="region"
          aria-label={`Waiting elsewhere: ${request.who}`}
          data-desktop-attention-banner={peek ? "peek" : "line"}
          data-desktop-attention-request={request.key}
          data-desktop-attention-fold={String(fold)}
          sx={{
            flexShrink: 0,
            minWidth: 0,
            bgcolor: tokens.surface.elevated,
            borderBottom: `1px solid ${tokens.border.subtle}`,
            fontFamily: UI_FONT_FAMILY.ui,
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(8),
              height: uiSize(32),
              pl: uiSize(10),
              pr: uiSize(6),
              minWidth: 0,
            }}
          >
            <Box
              component="span"
              role="img"
              aria-label={meta.label}
              title={meta.label}
              sx={{ display: "inline-flex", flexShrink: 0, color: meta.tone.fg, lineHeight: 0 }}
            >
              <meta.Icon sx={g14} />
            </Box>
            {request.mark && fold < 3 ? (
              <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
                {request.mark}
              </Box>
            ) : null}
            <Text
              role="caption"
              weight={UI_WEIGHT.strong}
              truncate
              // L-09: at the narrowest fold the text yields to the controls,
              // which never clip (icon + keycap, `⋯ ␣AM` always mounted).
              sx={{ flex: "0 1 auto", minWidth: fold >= 3 ? 0 : uiSize(60), maxWidth: "42%" }}
            >
              {request.who}
            </Text>
            {fold < 3 ? (
              <Text role="caption" tone="muted" sx={{ flexShrink: 0 }}>
                —
              </Text>
            ) : null}
            <Box
              component="span"
              data-desktop-attention-subject=""
              title={request.subject}
              sx={{
                flex: "1 1 0px",
                minWidth: fold >= 3 ? 0 : uiSize(48),
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.md,
                color: tokens.text.secondary,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {oneLine}
            </Box>
            {total > 1 && fold < 3 ? (
              <Text
                role="micro"
                tone="muted"
                data-desktop-attention-position=""
                sx={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
              >
                {`${String(position)}/${String(total)}`}
              </Text>
            ) : null}
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
              <BannerChip
                data="peek"
                label={peek ? "Collapse the request" : "Peek: answer here without leaving"}
                icon={peek ? <UnfoldLessRounded sx={g14} /> : <UnfoldMoreRounded sx={g14} />}
                text={fold >= 2 ? undefined : peek ? "Collapse" : "Peek"}
                shortcut={peek ? "Esc" : "␣A"}
                active={peek}
                onClick={onTogglePeek}
              />
              <BannerChip
                data="go"
                label={`Go to ${request.sessionLabel} · returns after you answer`}
                icon={<ArrowForwardRounded sx={g14} />}
                // Labels shed first (L63/L81): `Go` text goes before anything folds.
                text={fold >= 1 ? undefined : "Go"}
                shortcut="␣AG"
                opens
                onClick={onGo}
              />
              {/* `⋯ ␣AM` stays at every fold level: it holds "Open in new pane" (L51/L63). */}
              {(
                <ChoiceMenu<"snooze" | "pane">
                  label="More for this request"
                  chord="␣AM"
                  open={moreOpen}
                  onOpenChange={onMoreOpenChange}
                  triggerIcon={<MoreHorizOutlined fontSize="inherit" />}
                  align="end"
                  onChange={(id) => {
                    onMoreOpenChange(false);
                    if (id === "snooze") onSnooze();
                    else onOpenInPane?.();
                  }}
                  options={[
                    {
                      id: "snooze",
                      title: "Snooze 10 min",
                      detail: "Leaves the banner, still counted in Answer",
                      icon: <SnoozeOutlined fontSize="inherit" />,
                      key: "Z",
                    },
                    ...(onOpenInPane
                      ? [
                          {
                            id: "pane" as const,
                            title: "Open in new pane",
                            detail: "Split and answer beside this conversation",
                            icon: <VerticalSplitOutlined fontSize="inherit" />,
                            key: "P",
                          },
                        ]
                      : []),
                  ]}
                />
              )}
            </Box>
          </Box>
          {peek ? (
            <Box data-desktop-attention-peek="" sx={{ minWidth: 0 }}>
              <ConversationApprovalDock
                framing="peek"
                request={request}
                position={position}
                total={total}
                takenId={takenId}
                focused={false}
                courseOpen={courseOpen}
                onAnswer={onAnswer}
                onSendCourse={onSendCourse}
                onCancelCourse={onCancelCourse}
              />
            </Box>
          ) : null}
        </Box>
      </KeyScope>
    </KeyClaim>
  );
}

/** A quiet keycap hint row used by the story board. */
export function AttentionKeyHint({ keys, label }: { keys: string; label: string }): React.JSX.Element {
  return (
    <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6) }}>
      <Keycap keys={keys} size="xs" />
      <Text role="caption" tone="secondary">
        {label}
      </Text>
    </Box>
  );
}
