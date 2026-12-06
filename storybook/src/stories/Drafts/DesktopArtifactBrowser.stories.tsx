// Artifact browser board (docs/design/artifact-browser.md, requirement L75):
// the Lasso work item `work-items/active/cardea-v3/` opened as a directory.
// The cockpit's Plan · Lasso tab mounts the same component
// (`PlanArtifactSurface`).

import React, { useRef, useState } from "react";
import { Box } from "@mui/material";
import { Notice, UI_RADIUS, uiSize, useUiTokens } from "@cowboy/web/ui";
import preview from "../../../.storybook/preview";
import { DesktopArtifactBrowser } from "./DesktopArtifactBrowser";
import {
  CARDEA_ARTIFACT,
  INITIAL_EVIDENCE_NOTES,
  OUTBOX_LOG_LIVE_LINES,
  type ArtifactNote,
} from "./artifactBrowserFixtures";
import { INITIAL_PLAN_ANNOTATIONS } from "./cockpitFixtures";

const INITIAL_NOTES: readonly ArtifactNote[] = [
  ...INITIAL_PLAN_ANNOTATIONS.map((a) => ({ ...a, file: "decision.md" })),
  ...INITIAL_EVIDENCE_NOTES,
];

const EMPTY_ARTIFACT = {
  ...CARDEA_ARTIFACT,
  files: CARDEA_ARTIFACT.files.filter((f) => f.kind === "metadata"),
};

const LIVE = {
  path: "evidence/outbox-410.log",
  lines: OUTBOX_LOG_LIVE_LINES,
  intervalMs: 2200,
} as const;

function ArtifactBrowserHarness({
  width,
  height,
  initialPath,
  live = false,
  empty = false,
}: {
  width: number;
  height: number;
  initialPath?: string | undefined;
  live?: boolean | undefined;
  /** Metadata only: the empty-artifact state (artifact-browser.md §5). */
  empty?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [notes, setNotes] = useState<readonly ArtifactNote[]>(INITIAL_NOTES);
  const [toast, setToast] = useState<string | null>(null);
  const ids = useRef(0);
  return (
    <Box
      sx={{
        p: uiSize(16),
        bgcolor: tokens.surface.canvas,
        minHeight: "100vh",
        boxSizing: "border-box",
      }}
    >
      <Box
        data-ui-harness-pane=""
        sx={{
          width: `${String(width)}px`,
          maxWidth: "100%",
          height: `${String(height)}px`,
          display: "flex",
          flexDirection: "column",
          border: `1px solid ${tokens.border.subtle}`,
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          overflow: "hidden",
          bgcolor: tokens.surface.panel,
        }}
      >
        <DesktopArtifactBrowser
          artifact={empty ? EMPTY_ARTIFACT : CARDEA_ARTIFACT}
          notes={empty ? [] : notes}
          initialPath={initialPath}
          autoFocus
          liveWrite={live ? LIVE : undefined}
          targetLabel="Main"
          newId={() => {
            ids.current += 1;
            return `story-note-${String(ids.current)}`;
          }}
          onAddNote={(n) => setNotes((prev) => [...prev, n])}
          onResolveNote={(id) =>
            setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, status: "resolved" } : n)))
          }
          onRemoveNote={(id) => setNotes((prev) => prev.filter((n) => n.id !== id))}
          onStageText={(text) =>
            setToast(`Staged into Main's Prompt:\n${text.split("\n")[0] ?? ""} …`)
          }
          onCopyText={(text) => {
            void navigator.clipboard?.writeText(text).catch(() => undefined);
          }}
          onNotify={setToast}
          onApprove={() => setToast(`Approved decision.md @ ${CARDEA_ARTIFACT.revision}`)}
        />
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

const meta = preview.meta({
  title: "Drafts/Desktop Artifact Browser",
  component: ArtifactBrowserHarness,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
  argTypes: {
    width: { control: { type: "range", min: 420, max: 1600, step: 10 } },
    height: { control: { type: "range", min: 400, max: 1000, step: 10 } },
    initialPath: {
      control: "select",
      options: CARDEA_ARTIFACT.files.map((f) => f.path),
    },
  },
});

/** Wide pane: Files column beside the viewer; notes from three files in one bar. */
export const Overview = meta.story({
  args: { width: 1240, height: 760 },
});

/** ≈600px pane: the Files column folds into the header file switcher (▾ ␣F). */
export const Narrow = meta.story({
  args: { width: 600, height: 720 },
});

/** The agent appends to `outbox-410.log` while it is open: ● on the row, the viewer follows. */
export const LiveWrite = meta.story({
  name: "Live write",
  args: { width: 1240, height: 760, initialPath: "evidence/outbox-410.log", live: true },
});

/** Metadata only: the metadata card plus "No document yet". */
export const Empty = meta.story({
  args: { width: 1240, height: 600, empty: true },
});
