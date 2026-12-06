// Isolated harness for the Cockpit v4 reader surfaces (Code Review, the
// Conversation reader and its widgets) at a fixed pane width, so their
// keyboard flows can be exercised without the whole cockpit around them.
// The cockpit (`DesktopCockpitV4.stories.tsx`) mounts the same components.

import React, { useMemo, useState, useSyncExternalStore } from "react";
import { Box } from "@mui/material";
import { Notice, uiSize, useUiTokens } from "@cowboy/web/ui";
import type { ConversationEmptyKind } from "@cowboy/web/components";
import preview from "../../../.storybook/preview";
import { DesktopCodeReview } from "./DesktopCodeReview";
import { RealTranscriptFeed } from "./RealTranscriptFeed";
import { sessionModel } from "./desktopCockpitData";
import {
  createDesktopMock,
  reduceDesktopSettings,
  seedFromDesktopSettings,
} from "../../runtime/desktopMockModel";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { demoPreset } from "../../fixtures/providerFacts";

function Frame({
  width,
  height,
  toast,
  children,
}: {
  width: number;
  height: number;
  toast: string | null;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box sx={{ p: uiSize(16), bgcolor: tokens.surface.canvas, minHeight: "100vh", boxSizing: "border-box" }}>
      <Box
        data-ui-harness-pane=""
        sx={{
          width: `${String(width)}px`,
          maxWidth: "100%",
          height: `${String(height)}px`,
          display: "flex",
          flexDirection: "column",
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: "8px",
          overflow: "hidden",
          bgcolor: tokens.surface.panel,
        }}
      >
        <Box sx={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflowY: "auto" }}>
          {children}
        </Box>
      </Box>
      {toast ? (
        <Box sx={{ mt: uiSize(8), width: `${String(width)}px`, maxWidth: "100%" }}>
          <Notice tone="info" compact>
            {toast}
          </Notice>
        </Box>
      ) : null}
    </Box>
  );
}

function CodeReviewHarness({ width, height }: { width: number; height: number }): React.JSX.Element {
  const [toast, setToast] = useState<string | null>(null);
  return (
    <Frame width={width} height={height} toast={toast}>
      <DesktopCodeReview recipientLabel="Main" onStageCitation={() => undefined} onNotify={setToast} />
    </Frame>
  );
}

function ConversationHarness({
  width,
  height,
  state = "full",
  emptyKind = "ready",
}: {
  width: number;
  height: number;
  state?: "full" | "empty" | "loading" | undefined;
  emptyKind?: ConversationEmptyKind | undefined;
}): React.JSX.Element {
  const [toast, setToast] = useState<string | null>(null);
  const [mock] = useState(() =>
    createDesktopMock(
      seedFromDesktopSettings(
        reduceDesktopSettings(
          { scenario: "workspace", provider: "antigravity", preset: demoPreset("antigravity").id, transcript: "full", layout: "1", stage: "none" },
          {},
        ),
      ),
    ),
  );
  const revision = useSyncExternalStore(mock.subscribePreview, mock.previewVersion, mock.previewVersion);
  const snapshot = useMemo(() => mock.snapshotPreview(), [mock, revision]);
  const session = snapshot.sessions.find((s) => s.id === COCKPIT_IDS.main);
  const timeline = snapshot.timelines.get(COCKPIT_IDS.main) ?? [];
  return (
    <Frame width={width} height={height} toast={toast}>
      {session ? (
        <RealTranscriptFeed
          desktop
          activeCase={state}
          emptyKind={emptyKind}
          providerId={state === "full" ? "antigravity" : "claude-code"}
          isRunning={session.status === "busy"}
          desktopWire={state === "full" ? { session, timeline, model: sessionModel(snapshot, session) } : undefined}
          onContinue={(id, prompt) => mock.submitPreviewPrompt(id, prompt, false)}
          onNotify={setToast}
        />
      ) : null}
    </Frame>
  );
}

function ReaderSurfacesHarness({
  surface,
  width,
  height,
  emptyKind,
}: {
  surface: "review" | "conversation" | "empty" | "loading";
  width: number;
  height: number;
  emptyKind?: ConversationEmptyKind | undefined;
}): React.JSX.Element {
  return surface === "review" ? (
    <CodeReviewHarness width={width} height={height} />
  ) : (
    <ConversationHarness
      width={width}
      height={height}
      state={surface === "conversation" ? "full" : surface}
      emptyKind={emptyKind}
    />
  );
}

const meta = preview.meta({
  title: "Drafts/Desktop Cockpit v4 Reader Surfaces",
  component: ReaderSurfacesHarness,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
  argTypes: {
    surface: { control: "select", options: ["review", "conversation", "empty", "loading"] },
    emptyKind: { control: "select", options: ["ready", "preparing", "blocked", "cleared"] },
    width: { control: { type: "range", min: 420, max: 1600, step: 10 } },
    height: { control: { type: "range", min: 400, max: 1000, step: 10 } },
  },
});

export const CodeReview = meta.story({
  name: "Code Review (␣V)",
  args: { surface: "review", width: 880, height: 720 },
});

export const CodeReviewWide = meta.story({
  name: "Code Review · wide (Inspector beside)",
  args: { surface: "review", width: 1400, height: 780 },
});

export const CodeReviewNarrow = meta.story({
  name: "Code Review · narrow pane (430)",
  args: { surface: "review", width: 430, height: 720 },
});

export const ConversationReader = meta.story({
  name: "Conversation reader (follow, paging, yank, widgets)",
  args: { surface: "conversation", width: 880, height: 760 },
});

export const EmptyConversation = meta.story({
  name: "Empty conversation (Ready)",
  args: { surface: "empty", emptyKind: "ready", width: 880, height: 760 },
});

export const EmptyBlocked = meta.story({
  name: "Empty conversation (Blocked)",
  args: { surface: "empty", emptyKind: "blocked", width: 600, height: 760 },
});

export const RestoringSkeleton = meta.story({
  name: "Restoring skeleton & scrollback rows",
  args: { surface: "loading", width: 880, height: 760 },
});
