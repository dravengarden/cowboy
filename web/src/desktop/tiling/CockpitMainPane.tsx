import { Box, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { DraftEditor } from "../../documents/DraftEditor";
import { DesktopCockpitWorkspace } from "../DesktopWorkspace";
import { DesktopEmptyWorkspaceStage } from "../DesktopShellResilienceHost";
import { useDesktopStage } from "./stageContext";
import { useDesktopCommandActions } from "../commands/commandRegistryStore";
import { EmptyWorkspaceState } from "../../app/AppWorkspacePrimitives";
import { LoadingState } from "../../SessionList";
import type { AppMainPaneBodyProps } from "../../app/AppMainPaneBody";

export function AppCockpitMainPaneBody({
  sessionsLoaded,
  draftRouteId,
  draftBeforeLeave,
  setDraftAction,
  openNewSession,
  openSettings,
}: Pick<
  AppMainPaneBodyProps,
  | "sessionsLoaded"
  | "draftRouteId"
  | "draftBeforeLeave"
  | "setDraftAction"
  | "openNewSession"
  | "openSettings"
>) {
  const stage = useDesktopStage();
  const commands = useDesktopCommandActions();
  if (draftRouteId) {
    const draft = stage.drafts.find((entry) => entry.id === draftRouteId);
    return (
      <Box
        data-cockpit-standalone
        data-workspace-document={draftRouteId}
        sx={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        <DraftEditor
          key={draftRouteId}
          id={draftRouteId}
          beforeLeave={draftBeforeLeave}
          onCopyToSession={() => {
            if (draft) flushSync(() => setDraftAction({ draft, action: "copy" }));
          }}
          onUseInSession={() => {
            if (draft) flushSync(() => setDraftAction({ draft, action: "use-in-session" }));
          }}
        />
      </Box>
    );
  }
  if (stage.root) return <DesktopCockpitWorkspace />;
  if (sessionsLoaded && stage.sessions.size === 0)
    return (
      <DesktopEmptyWorkspaceStage
        newSession={openNewSession}
        settings={() => openSettings("settings")}
        commands={() => commands.execute("commandPalette.open", { anyScope: true })}
      />
    );
  return (
    <Stack alignItems="center" justifyContent="center" sx={{ flex: 1, minHeight: 0 }}>
      {sessionsLoaded ? <EmptyWorkspaceState onNewSession={openNewSession} /> : <LoadingState />}
    </Stack>
  );
}
