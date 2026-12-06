import React from "react";
import { Box, ButtonBase } from "@mui/material";
import { ForwardToInboxOutlined, GppMaybeOutlined } from "@mui/icons-material";
import {
  Keycap,
  LoadingMark,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";

/*
 * Conversation approval dock (FOCUS.md "Approvals"), drawn with the v4
 * primitives. It mirrors production `DesktopApprovalDockView`: docked under
 * the transcript at the pane's full width, outside the scroller (it never
 * scrolls away or moves while output streams), the subject in full monospace,
 * choices in the Provider's order and wording numbered `␣1`…`␣9`, the queue
 * counted in the header, and an answer shown as taken (choices disabled, the
 * chosen one spins) until the session confirms it.
 */

export interface DockChoice {
  readonly id: string;
  readonly label: string;
  readonly primary?: boolean | undefined;
  readonly reject?: boolean | undefined;
}

export interface DockRequest {
  readonly key: string;
  readonly kind: "permission" | "call";
  readonly title: string;
  /** Shell command or delegation request, shown in full and wrapped. */
  readonly subject: string;
  readonly choices: readonly DockChoice[];
}

/**
 * Provider wording for a tool permission. The wire fixture carries generic
 * options; production uses `permission_request.options` verbatim, so these
 * stand in for what each Provider actually sends.
 */
export function providerPermissionChoices(provider: string): DockChoice[] {
  switch (provider) {
    case "claude-code":
      return [
        { id: "allow_once", label: "Yes", primary: true },
        { id: "allow_always", label: "Yes, and don't ask again for this command" },
        { id: "reject_once", label: "No, tell Claude what to do differently", reject: true },
      ];
    case "codex":
      return [
        { id: "allow_once", label: "Approve once", primary: true },
        { id: "allow_always", label: "Approve for session" },
        { id: "reject_once", label: "Deny", reject: true },
      ];
    case "antigravity":
      return [
        { id: "allow_once", label: "Allow once", primary: true },
        { id: "allow_always", label: "Always allow in this conversation" },
        { id: "reject_once", label: "Deny", reject: true },
      ];
    default:
      return [
        { id: "allow_once", label: "Allow once", primary: true },
        { id: "reject_once", label: "Deny", reject: true },
      ];
  }
}

export function ConversationApprovalDock({
  request,
  position,
  total,
  takenId,
  focused,
  onAnswer,
}: {
  request: DockRequest;
  /** 1-based index of the shown request in the waiting queue. */
  position: number;
  total: number;
  takenId: string | null;
  /** Briefly highlighted when `A` in the Agents list brought it forward. */
  focused: boolean;
  onAnswer: (choiceId: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const tone = request.kind === "permission" ? tokens.tones.warning : tokens.tones.info;
  const busy = takenId !== null;
  return (
    <Box
      role="group"
      aria-label={request.title}
      data-desktop-approval-dock={request.kind}
      data-approval-request={request.key}
      data-approval-focused={focused ? "true" : undefined}
      sx={{
        flexShrink: 0,
        minWidth: 0,
        px: uiSize(12),
        py: uiSize(9),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(7),
        borderTop: `1px solid ${tone.border}`,
        bgcolor: tone.bg,
        boxShadow: focused ? `inset 0 0 0 1px ${tone.fg}` : "none",
        transition: "box-shadow 240ms ease",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), minWidth: 0, color: tone.fg }}>
        {request.kind === "permission" ? (
          <GppMaybeOutlined sx={{ fontSize: uiSize(14) }} />
        ) : (
          <ForwardToInboxOutlined sx={{ fontSize: uiSize(14) }} />
        )}
        <Box
          component="span"
          sx={{
            flex: 1,
            minWidth: 0,
            fontSize: UI_TYPE.md,
            fontWeight: 700,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {request.title}
        </Box>
        {total > 1 ? (
          <Box
            component="span"
            data-desktop-approval-waiting=""
            sx={{ flexShrink: 0, fontSize: UI_TYPE.sm, color: tokens.text.secondary }}
          >
            {`${String(position)} of ${String(total)} waiting`}
          </Box>
        ) : null}
      </Box>
      <Box
        component="pre"
        sx={{
          m: 0,
          p: uiSize(8),
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.md,
          lineHeight: 1.5,
          color: tokens.text.primary,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          maxHeight: "40vh",
          overflowY: "auto",
        }}
      >
        {request.subject}
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(6), minWidth: 0 }}>
        {request.choices.map((choice, index) => {
          const taken = takenId === choice.id;
          const fg = choice.reject
            ? tokens.tones.error.fg
            : choice.primary
              ? tokens.accent.contrastText
              : tokens.text.primary;
          return (
            <ButtonBase
              key={choice.id}
              data-desktop-approval-choice={String(index + 1)}
              disabled={busy}
              onClick={() => onAnswer(choice.id)}
              sx={{
                gap: uiSize(6),
                minHeight: uiSize(26),
                px: uiSize(9),
                py: uiSize(2),
                maxWidth: "100%",
                borderRadius: `${String(UI_RADIUS.control)}px`,
                border: `1px solid ${
                  choice.reject
                    ? tokens.tones.error.border
                    : choice.primary
                      ? tokens.accent.main
                      : tokens.border.strong
                }`,
                bgcolor: choice.primary ? tokens.accent.main : tokens.surface.elevated,
                color: fg,
                fontSize: UI_TYPE.md,
                fontWeight: choice.primary ? 650 : 520,
                textAlign: "left",
                opacity: busy && !taken ? 0.5 : 1,
              }}
            >
              {taken ? <LoadingMark size={11} label="Answer sent, waiting for the session" /> : null}
              <Box component="span" sx={{ minWidth: 0 }}>
                {choice.label}
              </Box>
              <Keycap
                keys={`␣${String(index + 1)}`}
                size="xs"
                surface={choice.primary ? "onSolid" : "default"}
                state={busy ? "inactive" : "available"}
              />
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
