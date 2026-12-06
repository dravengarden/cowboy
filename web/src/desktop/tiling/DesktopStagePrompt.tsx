import { Box, Stack } from "@mui/material";
import { KeyboardDoubleArrowLeft } from "@mui/icons-material";
import { ChromeAction, Notice, Text, uiSize, useUiTokens } from "../../ui";
import { DesktopComposer } from "../DesktopComposer";
import { DesktopConnectionNotice } from "../DesktopConnectionNotice";
import { DesktopRegionShortcut } from "../DesktopRegionShortcut";
import { DESKTOP_FOCUS_PROMPT_SHORTCUT } from "../commands/workspaceShortcuts";
import { useDesktopStage } from "./stageContext";
import { DesktopPromptTargetMenu } from "./DesktopStageMenus";
import { DesktopHeldPromptRows } from "./DesktopHeldPromptRows";
import { useRestorePromptCaret } from "./usePromptBinding";
import type { SessionMeta } from "../../protocol";

function PromptEditor({ session }: { session: SessionMeta }) {
  const stage = useDesktopStage();
  useRestorePromptCaret(stage.prompt.store, session.id);
  return (
    <DesktopComposer
      key={session.id}
      sessionId={session.id}
      status={session.status}
      variant="column"
    />
  );
}

export function DesktopStagePrompt() {
  const stage = useDesktopStage();
  const tokens = useUiTokens();
  const target = stage.prompt.bound ? stage.sessions.get(stage.prompt.bound.sessionId) : undefined;
  const show = stage.geometry.promptW > 0;
  // Keep the keyed editor mounted during Zoom/Zen/Fold. A visibility change
  // never discards a draft, queue edit, Vim state or attachment encoding.
  if (!stage.hasPrompt) return null;
  return (
    <>
      <Box
        component="section"
        aria-label={target ? `Prompt for ${target.title}` : "Prompt target unavailable"}
        data-desktop-pane="prompt"
        data-cockpit-prompt-session={target?.id}
        data-desktop-pane-collapsed={show ? undefined : "true"}
        tabIndex={-1}
        hidden={!show}
        sx={{
          display: show ? "flex" : "none",
          flexDirection: "column",
          width: stage.geometry.promptW,
          minWidth: 0,
          minHeight: 0,
          flexShrink: 0,
          bgcolor: tokens.surface.canvas,
          overflow: "hidden",
        }}
      >
        <Stack
          data-desktop-pane-header
          direction="row"
          alignItems="center"
          gap={uiSize(5)}
          sx={{
            flexShrink: 0,
            height: uiSize(36),
            px: uiSize(6),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            bgcolor: tokens.surface.subtle,
            minWidth: 0,
            overflowX: "auto",
          }}
        >
          <Box
            component="span"
            data-desktop-pane-dot
            sx={{
              width: uiSize(6),
              height: uiSize(6),
              borderRadius: "50%",
              bgcolor: tokens.accent.main,
            }}
          />
          <Text role="overline" sx={{ whiteSpace: "nowrap" }}>
            Prompt
          </Text>
          <DesktopPromptTargetMenu />
          <Box sx={{ flex: 1, minWidth: 0 }} />
          <DesktopRegionShortcut
            shortcut={DESKTOP_FOCUS_PROMPT_SHORTCUT}
            title="Focus Prompt"
            singleKeycap={DESKTOP_FOCUS_PROMPT_SHORTCUT}
          />
          <ChromeAction
            icon={<KeyboardDoubleArrowLeft />}
            shortcut="␣ZP"
            label="Fold Prompt"
            onClick={stage.togglePrompt}
          />
        </Stack>
        {target ? (
          <Box
            data-cockpit-prompt-editor
            sx={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}
          >
            <Box sx={{ px: uiSize(7), flexShrink: 0, minWidth: 0 }}>
              <DesktopConnectionNotice />
            </Box>
            <DesktopHeldPromptRows key={target.id} sessionId={target.id} />
            <PromptEditor key={target.id} session={target} />
          </Box>
        ) : (
          <Notice tone="warning" title="Prompt target unavailable">
            {stage.prompt.state.pinned
              ? "Unlock the target or choose another session. Nothing will be sent to a substitute."
              : "Select a writable session pane."}
          </Notice>
        )}
      </Box>
    </>
  );
}
