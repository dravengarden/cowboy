import { UnfoldLessRounded, UnfoldMoreRounded } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { isMac } from "../../platform";
import {
  Keycap,
  KeyClaim,
  KeyScope,
  LoadingMark,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiFocusControlChromeSx,
  uiFocusControlSx,
  uiFocusTransition,
  uiSize,
  useUiTokens,
} from "../../ui";
import type { DesktopApprovalDockChoice } from "../DesktopApprovalDockView";
import { courseFieldAction } from "./useApprovalCardController";

export function ApprovalChoiceButton({
  choice,
  index,
  path,
  available,
  busyId,
  compact,
  localLetters,
}: {
  choice: DesktopApprovalDockChoice;
  index: number;
  path: string | null;
  available: boolean;
  busyId: string | null;
  compact: boolean;
  localLetters: boolean;
}) {
  const tokens = useUiTokens();
  const primary = choice.primary && !choice.reject;
  const disabled = busyId !== null || choice.disabled === true;
  const localKey = index < 9 ? String(index + 1) : path?.slice(1);
  const shortcut = localLetters ? localKey : path ? `␣${path}` : null;
  return (
    <ButtonBase
      title={choice.label}
      data-desktop-approval-choice={String(index + 1)}
      data-desktop-approval-letter={path?.slice(1)}
      data-desktop-approval-kind={choice.kind}
      disabled={disabled}
      onClick={choice.run}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(6),
        flexShrink: compact ? 0 : 1,
        minWidth: 0,
        maxWidth: "100%",
        minHeight: uiSize(compact || localLetters ? 24 : 28),
        pl: uiSize(primary ? 10 : 8),
        pr: uiSize(4),
        py: uiSize(2),
        borderRadius: `${UI_RADIUS.control}px`,
        border: `1px solid ${primary ? tokens.accent.main : tokens.border.subtle}`,
        bgcolor: primary ? tokens.accent.main : tokens.surface.panel,
        color: primary
          ? tokens.accent.contrastText
          : choice.reject
            ? tokens.tones.error.fg
            : tokens.text.primary,
        fontSize: compact || localLetters ? UI_TYPE.sm : UI_TYPE.base,
        fontWeight: primary ? UI_WEIGHT.heading : UI_WEIGHT.medium,
        whiteSpace: compact ? "nowrap" : "normal",
        textAlign: "left",
        opacity: disabled && busyId !== choice.id ? 0.55 : 1,
        "&:hover": {
          bgcolor: primary
            ? tokens.accent.solidHover
            : choice.reject
              ? tokens.tones.error.bg
              : tokens.surface.hover,
        },
        ...uiFocusControlChromeSx(true, primary ? tokens.accent.main : tokens.surface.panel),
      }}
    >
      {busyId === choice.id ? (
        <LoadingMark size={11} label="Answer sent, waiting for the session" />
      ) : null}
      <Box component="span" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
        {choice.label}
      </Box>
      {shortcut ? (
        <Keycap
          keys={shortcut}
          size="xs"
          surface={primary ? "onSolid" : "default"}
          state={!disabled && available ? "available" : "inactive"}
        />
      ) : null}
    </ButtonBase>
  );
}

export function ApprovalUnfold({
  expanded,
  available,
  onToggle,
}: {
  expanded: boolean;
  available: boolean;
  onToggle: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      aria-label={expanded ? "Collapse request" : "Show full request"}
      aria-expanded={expanded}
      onClick={onToggle}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        flexShrink: 0,
        height: uiSize(24),
        px: uiSize(4),
        borderRadius: `${UI_RADIUS.control}px`,
        color: tokens.text.secondary,
        "&:hover": { bgcolor: tokens.surface.hover },
        ...uiFocusControlChromeSx(true),
      }}
    >
      {expanded ? (
        <UnfoldLessRounded sx={{ fontSize: uiSize(14), width: uiSize(14), height: uiSize(14) }} />
      ) : (
        <UnfoldMoreRounded sx={{ fontSize: uiSize(14), width: uiSize(14), height: uiSize(14) }} />
      )}
      <Keycap keys="␣AE" size="xs" state={available ? "available" : "inactive"} />
    </ButtonBase>
  );
}

export function ApprovalEvidence({ subject, shell = true }: { subject: string; shell?: boolean }) {
  const tokens = useUiTokens();
  return (
    <Box
      data-desktop-approval-subject=""
      sx={{
        display: "flex",
        alignItems: "flex-start",
        gap: uiSize(8),
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.inset}px`,
        p: uiSize(8),
        minWidth: 0,
        fontFamily: shell ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.md,
        color: tokens.text.primary,
      }}
    >
      {shell ? (
        <Box component="span" aria-hidden sx={{ color: tokens.text.muted }}>
          $
        </Box>
      ) : null}
      <Box
        component="pre"
        sx={{
          m: 0,
          flex: 1,
          minWidth: 0,
          maxHeight: "min(30vh, 260px)",
          overflow: "auto",
          whiteSpace: shell ? "pre" : "pre-wrap",
          overflowWrap: shell ? "normal" : "anywhere",
          userSelect: "text",
          font: "inherit",
          lineHeight: 1.5,
        }}
      >
        {subject}
      </Box>
    </Box>
  );
}

export function ChangeCourseField({
  busy,
  onSend,
  onBack,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onBack: () => void;
}) {
  const tokens = useUiTokens();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = () => {
    if (!busy && text.trim()) onSend(text.trim());
  };
  useEffect(() => ref.current?.focus(), []);
  return (
    <KeyClaim keys={["Esc"]} active={focused}>
      <KeyScope focused={focused}>
        <Box
          data-approval-course=""
          data-desktop-keys="own"
          data-desktop-claims="Esc Enter"
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
          onKeyDown={(event) => {
            const action = courseFieldAction(event.nativeEvent);
            if (!action) return;
            if (action === "send" && event.target !== ref.current) return;
            event.preventDefault();
            event.stopPropagation();
            if (action === "back" && !busy) onBack();
            if (action === "send") submit();
          }}
          sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}
        >
          <Text role="caption" tone="secondary">
            Decline this request and tell the agent what to do instead.
          </Text>
          <Box
            component="textarea"
            ref={ref}
            aria-label="Change course"
            placeholder="What should the agent do instead?"
            data-desktop-vim="off"
            disabled={busy}
            value={text}
            onChange={(event) => setText(event.target.value)}
            sx={{
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.md,
              lineHeight: 1.5,
              minHeight: uiSize(48),
              resize: "vertical",
              p: uiSize(8),
              color: tokens.text.primary,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${UI_RADIUS.inset}px`,
              outline: "none",
              transition: uiFocusTransition("background-color"),
              "&:focus": { borderColor: "transparent", ...uiFocusControlSx() },
            }}
          />
          <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6) }}>
            <ButtonBase disabled={busy} onClick={onBack} sx={courseButtonSx(tokens, false)}>
              Back{" "}
              <Keycap keys="Esc" size="xs" state={focused && !busy ? "available" : "inactive"} />
            </ButtonBase>
            <ButtonBase
              disabled={busy || !text.trim()}
              onClick={submit}
              sx={courseButtonSx(tokens, true)}
            >
              {busy ? <LoadingMark size={11} label="Declining" /> : null}
              Decline and send
              <Keycap
                keys={isMac ? "⌘↵" : "Ctrl+↵"}
                size="xs"
                surface="onSolid"
                state={focused && !busy && text.trim() ? "available" : "inactive"}
              />
            </ButtonBase>
          </Box>
        </Box>
      </KeyScope>
    </KeyClaim>
  );
}

function courseButtonSx(tokens: ReturnType<typeof useUiTokens>, primary: boolean) {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: uiSize(6),
    minHeight: uiSize(28),
    px: uiSize(8),
    borderRadius: `${UI_RADIUS.control}px`,
    bgcolor: primary ? tokens.accent.main : tokens.surface.panel,
    color: primary ? tokens.accent.contrastText : tokens.text.primary,
    fontWeight: UI_WEIGHT.medium,
    fontSize: UI_TYPE.md,
    "&:hover": { bgcolor: primary ? tokens.accent.solidHover : tokens.surface.hover },
    ...uiFocusControlChromeSx(true, primary ? tokens.accent.main : tokens.surface.panel),
    "&.Mui-disabled": { opacity: 0.5 },
  };
}

export function ApprovalMetadata({
  mark,
  detail,
  where,
  waiting,
  riskLabel,
}: {
  mark?: ReactNode;
  detail: string | null;
  where?: string | undefined;
  waiting?: string | null | undefined;
  riskLabel: string;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        columnGap: uiSize(6),
        rowGap: uiSize(2),
        flexWrap: "wrap",
        minWidth: 0,
        color: tokens.text.secondary,
        fontSize: UI_TYPE.sm,
      }}
    >
      {mark ? <Box sx={{ display: "inline-flex", flexShrink: 0 }}>{mark}</Box> : null}
      {detail ? <span>{detail}</span> : null}
      {where ? <span>{where}</span> : null}
      <span>{riskLabel}</span>
      {waiting ? (
        <Box component="span" data-desktop-approval-waiting="" sx={{ color: tokens.text.muted }}>
          {waiting}
        </Box>
      ) : null}
    </Box>
  );
}
