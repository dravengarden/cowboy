import { Box, Stack } from "@mui/material";
import { DesktopDocReview } from "../docReview";
import { Action, Notice, Text } from "../../ui";
import { ArtifactViewer } from "./ArtifactViewers";
import { artifactRevision } from "./artifactModel";
import { resolveSpecReference } from "./specArtifactModel";
import type { ArtifactPreviewSnapshot } from "./specArtifactModel";
import { useWorkspaceArtifactReader } from "./useArtifactRead";

export function WorkspaceArtifactContent({
  preview,
  sessionId,
  focused,
  error,
  onRefresh,
  onPin,
  onOpenPath,
  resolveRef,
  copy,
  otherNotes,
}: {
  preview: ArtifactPreviewSnapshot;
  sessionId: string;
  focused: boolean;
  error?: string;
  onRefresh: () => void;
  onPin?: () => void;
  onOpenPath?: (path: string) => void;
  resolveRef?: (ref: string) => string | undefined;
  copy?: (text: string) => void;
  otherNotes?: string;
}) {
  const { file, spec, closedIn } = preview;
  if (file.encoding === "utf8" && /\.md$/i.test(file.name))
    return (
      <DesktopDocReview
        kind="workspace_file"
        docPath={file.path}
        sessionId={sessionId}
        text={file.text}
        revision={spec?.digest ?? (closedIn ? `closed:${closedIn}` : artifactRevision(file))}
        truncated={file.truncated}
        focused={focused}
        onRefresh={onRefresh}
        {...(onPin ? { onPin } : {})}
        {...(spec ? { spec } : {})}
        {...(closedIn ? { closedIn } : {})}
        {...(error ? { error } : {})}
        {...(onOpenPath ? { onOpenPath } : {})}
        {...(otherNotes ? { otherArtifactNotes: otherNotes } : {})}
      />
    );
  return (
    <Box data-cockpit-reader-scroll sx={{ flex: 1, minHeight: 0, overflow: "auto", p: 1 }}>
      {error && <Notice tone="warning">{error}</Notice>}
      {file.truncated && <Notice tone="warning">Preview truncated</Notice>}
      <ArtifactViewer
        key={file.path}
        file={file}
        focused={focused}
        {...(spec ? { snapshot: spec } : {})}
        {...(closedIn ? { closedIn } : {})}
        {...(onOpenPath ? { openPath: onOpenPath } : {})}
        {...(resolveRef ? { resolveRef } : {})}
        {...(copy ? { copy } : {})}
      />
    </Box>
  );
}

/** Standalone Doc panes use the same snapshot/poll/refresh contract instead
 * of the previous one-shot artifact read. */
export function WorkspaceArtifactReader({
  sessionId,
  path,
  focused,
  onOpenPath,
  onPin,
  copy,
}: {
  sessionId: string;
  path: string;
  focused: boolean;
  onOpenPath: (path: string) => void;
  onPin?: () => void;
  copy?: (text: string) => void;
}) {
  const { index, read, retry } = useWorkspaceArtifactReader(sessionId, path);
  if (!read?.value)
    return read?.error ? (
      <Notice tone="error" action={<Action onClick={retry}>Retry</Action>}>
        {read.error}
      </Notice>
    ) : (
      <Text tone="muted">Loading document…</Text>
    );
  return (
    <Stack
      sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}
      {...(!/\.md$/i.test(read.value.file.name)
        ? {
            "data-desktop-region": "cockpit.artifact",
            "data-desktop-keys": "own",
            "data-desktop-focus-default": true,
            tabIndex: 0,
          }
        : {})}
    >
      <WorkspaceArtifactContent
        preview={read.value}
        sessionId={sessionId}
        focused={focused}
        onRefresh={retry}
        {...(onPin ? { onPin } : {})}
        onOpenPath={onOpenPath}
        resolveRef={(ref) => resolveSpecReference(index, ref)}
        {...(read.error ? { error: read.error } : {})}
        {...(copy ? { copy } : {})}
      />
    </Stack>
  );
}
