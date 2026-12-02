import React, { Suspense, useEffect, useState } from "react";
import preview from "../../../.storybook/preview";
import { Box, useTheme } from "@mui/material";
import { initializeAppIcons } from "@cowboy/web/appIcons";
import { ProductAuthGate } from "@cowboy/web/auth/ProductAuthGate";
import { BootSkeleton } from "@cowboy/web/BootSkeleton";
import { DesktopApp } from "@cowboy/web/desktop/DesktopApp";
import { DocumentNotifications } from "@cowboy/web/documents/DocumentNotifications";
import { EditorExtensionsDialog } from "@cowboy/web/editorExtensions/EditorExtensionsDialog";
import { MobileApp } from "@cowboy/web/mobile/MobileApp";
import { SessionActionWaitDialog } from "@cowboy/web/SessionActionWaitDialog";
import {
  SurfaceScope,
  type SurfaceProfile,
} from "@cowboy/web/surface/SurfaceProfile";
import type { Mode as ThemeMode } from "@cowboy/web/theme";
import { UndoHistoryHost } from "@cowboy/web/UndoHistorySheet";
import { setActiveSessionId } from "@cowboy/web/controlPlane";
import { openSession, useStoreSelector } from "@cowboy/web/store";
import { requestPickSession } from "@cowboy/web/sessionPickRequest";
import { mockCowboyServer } from "../../runtime/mockCowboyServer";
import type { LiveScenarioId } from "../../runtime/mockCowboyFixtures";

initializeAppIcons();

const DESKTOP_PROFILE: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};

const MOBILE_PROFILE: SurfaceProfile = {
  kind: "mobile",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};

const TABLET_PROFILE: SurfaceProfile = {
  kind: "tablet",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};

function profileFor(surface: "desktop" | "mobile" | "tablet"): SurfaceProfile {
  if (surface === "desktop") return DESKTOP_PROFILE;
  if (surface === "tablet") return TABLET_PROFILE;
  return MOBILE_PROFILE;
}

function CowboyLiveAppHost({
  surface,
  scenario,
}: {
  surface: "desktop" | "mobile" | "tablet";
  scenario: LiveScenarioId;
}) {
  const muiTheme = useTheme();
  const [themeMode, setThemeMode] = useState<ThemeMode>(muiTheme.palette.mode);

  useEffect(() => {
    setThemeMode(muiTheme.palette.mode);
  }, [muiTheme.palette.mode]);

  // Sync scenario and persisted active session before initial mount so
  // DesktopApp & MobileApp land straight on the scenario's target session.
  const lastScenarioRef = React.useRef<LiveScenarioId | null>(null);
  if (lastScenarioRef.current !== scenario) {
    lastScenarioRef.current = scenario;
    mockCowboyServer.activateScenario(scenario);
    const activeId = mockCowboyServer.getInitialSessionId();
    setActiveSessionId(activeId || null);
    try {
      if (activeId) {
        globalThis.localStorage?.setItem("cowboy:active-session", activeId);
        globalThis.localStorage?.setItem("cowboy:mobile-product", "agent");
        globalThis.localStorage?.removeItem("cowboy.desktop.workView.v1");
        globalThis.localStorage?.setItem(
          "cowboy.desktop.tabs.v1",
          JSON.stringify({
            tabs: [
              { key: activeId, pinned: false, preview: false },
              ...(activeId !== "sess-live-review"
                ? [{ key: "sess-live-review", pinned: false, preview: false }]
                : []),
            ],
            closed: [],
          }),
        );
      } else {
        globalThis.localStorage?.removeItem("cowboy:active-session");
        globalThis.localStorage?.removeItem("cowboy.desktop.tabs.v1");
      }
    } catch {
      /* ignore storage errors */
    }
  }

  const sessionsLoaded = useStoreSelector((s) => s.sessionsLoaded);
  useEffect(() => {
    if (!sessionsLoaded) return undefined;
    const activeId = mockCowboyServer.getInitialSessionId();
    if (!activeId) return undefined;
    setActiveSessionId(activeId);
    openSession(activeId);
    requestPickSession(activeId);
    const timer = window.setTimeout(() => {
      setActiveSessionId(activeId);
      requestPickSession(activeId);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [scenario, sessionsLoaded]);

  const isDesktop = surface === "desktop";

  return (
    <SurfaceScope profile={profileFor(surface)}>
      <Box
        data-cowboy-live-app={surface}
        data-cowboy-live-scenario={scenario}
        sx={{
          height: "100dvh",
          width: "100%",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          bgcolor: "background.default",
          color: "text.primary",
        }}
      >
        <ProductAuthGate>
          <Suspense fallback={<BootSkeleton />}>
            {isDesktop ? (
              <DesktopApp themeMode={themeMode} onSetThemeMode={setThemeMode} />
            ) : (
              <MobileApp themeMode={themeMode} onSetThemeMode={setThemeMode} />
            )}
          </Suspense>
          <DocumentNotifications mobile={!isDesktop} />
          <UndoHistoryHost />
          <SessionActionWaitDialog />
          <EditorExtensionsDialog />
        </ProductAuthGate>
      </Box>
    </SurfaceScope>
  );
}

const meta = preview.meta({
  title: "App/Cowboy Live App",
  component: CowboyLiveAppHost,
  parameters: {
    layout: "fullscreen",
  },
});

export const DesktopLiveWorkspace = meta.story({
  name: "Desktop · Live Interactive App",
  args: { surface: "desktop", scenario: "workspace" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "desktop",
        appearance: "dark",
      },
    },
  },
});

export const DesktopPendingApproval = meta.story({
  name: "Desktop · Live Approval & Review",
  args: { surface: "desktop", scenario: "approval" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "desktop",
        appearance: "dark",
      },
    },
  },
});

export const DesktopEmptyWorkspace = meta.story({
  name: "Desktop · Fresh Empty Workspace",
  args: { surface: "desktop", scenario: "empty" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "desktop",
        appearance: "dark",
      },
    },
  },
});

export const MobileLiveWorkspace = meta.story({
  name: "iPhone · Live Interactive App",
  args: { surface: "mobile", scenario: "workspace" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone-18-pro",
        orientation: "portrait",
        appearance: "dark",
      },
    },
  },
});

export const MobilePendingApproval = meta.story({
  name: "iPhone · Live Approval & Review",
  args: { surface: "mobile", scenario: "approval" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone-18-pro",
        orientation: "portrait",
        appearance: "dark",
      },
    },
  },
});

export const TabletLiveWorkspace = meta.story({
  name: "iPad · Live Interactive App",
  args: { surface: "tablet", scenario: "workspace" },
  parameters: {
    appleDevice: {
      defaults: {
        device: "ipad-pro-13",
        orientation: "landscape",
        appearance: "dark",
      },
    },
  },
});
