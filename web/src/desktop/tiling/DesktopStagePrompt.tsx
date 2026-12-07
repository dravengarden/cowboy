import { Box, Stack } from "@mui/material";
import { FullscreenOutlined, KeyboardDoubleArrowLeft, Refresh } from "@mui/icons-material";
import { ChromeAction, Notice, uiSize, useUiTokens } from "../../ui";
import { DesktopComposer } from "../DesktopComposer";
import { useDesktopCommandActions } from "../commands/DesktopCommandProvider";
import { DesktopPromptRunConfigStrip } from "../prompt/DesktopPromptRunConfigStrip";
import { guardToolbarClick } from "../prompt/PromptChip";
import { useDesktopStage } from "./stageContext";
import { DesktopPromptTargetMenu } from "./DesktopStageMenus";
import { DesktopHeldPromptRows } from "./DesktopHeldPromptRows";
import type { SessionMeta } from "../../protocol";

function PromptEditor({ session }: { session: SessionMeta }) {
  const stage = useDesktopStage();
  return (
    <DesktopComposer
      key={session.id}
      sessionId={session.id}
      status={session.status}
      targetStore={stage.prompt.store}
      variant="column"
    />
  );
}

export function DesktopStagePrompt() {
  const stage = useDesktopStage();
  const tokens = useUiTokens();
  const { execute } = useDesktopCommandActions();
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
          gap={uiSize(3)}
          onClickCapture={guardToolbarClick}
          sx={{
            flexShrink: 0,
            height: uiSize(32),
            px: uiSize(6),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            bgcolor: tokens.surface.subtle,
            minWidth: 0,
            overflowX: "auto",
            "& [data-ui-chrome-action='neutral']": {
              bgcolor: "transparent",
              borderColor: "transparent",
              "&:hover": { bgcolor: tokens.surface.hover, borderColor: "transparent" },
            },
          }}
        >
          <DesktopPromptTargetMenu />
          <Box sx={{ flex: 1, minWidth: 0 }} />
          <ChromeAction
            icon={<Refresh />}
            shortcut="␣TL"
            label="Reload focused session runtime"
            disabled={!stage.focusedTab?.surface.sessionId}
            onClick={() => execute("topbar.reload", { anyScope: true })}
          />
          <ChromeAction
            icon={<FullscreenOutlined />}
            shortcut="␣WZ"
            label="Zoom focused pane"
            onClick={() => execute("workspace.toggleZoom", { anyScope: true })}
          />
          <ChromeAction
            icon={<KeyboardDoubleArrowLeft />}
            shortcut="␣ZP"
            label="Fold Prompt"
            onClick={stage.togglePrompt}
          />
        </Stack>
        {target && <DesktopPromptRunConfigStrip session={target} />}
        {target ? (
          <Box
            data-cockpit-prompt-editor
            sx={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}
          >
            <DesktopHeldPromptRows key={`held:${target.id}`} sessionId={target.id} />
            <PromptEditor key={`editor:${target.id}`} session={target} />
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
