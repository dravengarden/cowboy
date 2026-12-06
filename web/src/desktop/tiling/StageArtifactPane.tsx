import { Box, ButtonBase, Stack } from "@mui/material";
import { ArrowUpward, DescriptionOutlined, FolderOutlined, Refresh } from "@mui/icons-material";
import { Action, Notice, Text, uiSize, UI_WEIGHT, useUiTokens } from "../../ui";
import { Markdown } from "../../Markdown";
import { useStageArtifactController, useDraftDocument } from "./useStageSurfaces";
import { useDesktopStage } from "./stageContext";

function ArtifactFilePreview({
  controller,
}: {
  controller: ReturnType<typeof useStageArtifactController>;
}) {
  const file = controller.preview?.value;
  if (controller.preview?.error) return <Notice tone="error">{controller.preview.error}</Notice>;
  if (!file)
    return <Text tone="muted">{controller.file ? "Loading file…" : "Choose a file to read."}</Text>;
  return (
    <Stack gap={uiSize(6)}>
      <Text weight={UI_WEIGHT.strong}>{file.name}</Text>
      {file.truncated && (
        <Notice tone="warning" compact>
          Preview truncated.
        </Notice>
      )}
      {file.encoding === "utf8" ? (
        file.name.toLowerCase().endsWith(".md") ? (
          <Markdown text={file.text} frontmatter />
        ) : (
          <Box component="pre" sx={{ m: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {file.text}
          </Box>
        )
      ) : file.encoding === "base64" &&
        /^image\/(png|jpeg|gif|webp|avif)$/.test(file.mime_hint) &&
        !file.truncated ? (
        <Box
          component="img"
          alt={file.name}
          src={`data:${file.mime_hint};base64,${file.base64}`}
          sx={{ maxWidth: "100%", objectFit: "contain" }}
        />
      ) : (
        <Text tone="muted">Binary file · {file.size ?? "Unknown"} bytes</Text>
      )}
    </Stack>
  );
}

/** Read-only artifact directory using the Machine-confined production API.
 * The full annotation/document workbench can replace this surface in Wave 4. */
export function StageArtifactPane({ sessionId, root }: { sessionId: string; root: string }) {
  const controller = useStageArtifactController(sessionId, root);
  const tokens = useUiTokens();
  const entries = controller.tree?.value?.entries ?? [];
  return (
    <Stack
      data-desktop-region="cockpit.artifact"
      data-desktop-focus-default
      tabIndex={-1}
      sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}
    >
      <Stack
        direction="row"
        gap={uiSize(4)}
        alignItems="center"
        sx={{ p: 0.75, borderBottom: `1px solid ${tokens.border.subtle}` }}
      >
        <Action
          icon={<ArrowUpward />}
          disabled={!controller.directory}
          onClick={() =>
            controller.selectDirectory(controller.directory.split("/").slice(0, -1).join("/"))
          }
        >
          Parent
        </Action>
        <Text truncate>{controller.directory || "Workspace"}</Text>
        <Action icon={<Refresh />} onClick={controller.retry}>
          Refresh
        </Action>
      </Stack>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "row",
          overflow: "hidden",
          "@container (max-width: 380px)": { flexDirection: "column" },
        }}
      >
        <Stack
          sx={{
            width: "28%",
            minWidth: uiSize(100),
            borderRight: `1px solid ${tokens.border.subtle}`,
            overflow: "auto",
          }}
        >
          {controller.tree?.error && <Notice tone="error">{controller.tree.error}</Notice>}
          {!controller.tree && <Text tone="muted">Loading directory…</Text>}
          {entries.map((entry) => (
            <ButtonBase
              key={entry.path}
              data-desktop-item={entry.path}
              data-desktop-current={entry.path === controller.file ? "true" : undefined}
              onClick={() =>
                entry.kind === "dir"
                  ? controller.selectDirectory(entry.path)
                  : controller.selectFile(entry.path)
              }
              sx={{
                justifyContent: "start",
                py: uiSize(6),
                px: uiSize(7),
                gap: uiSize(5),
                minWidth: 0,
                bgcolor: entry.path === controller.file ? tokens.accent.softBg : undefined,
              }}
            >
              {entry.kind === "dir" ? (
                <FolderOutlined fontSize="small" />
              ) : (
                <DescriptionOutlined fontSize="small" />
              )}
              <Text truncate>{entry.name}</Text>
            </ButtonBase>
          ))}
          {controller.tree?.value?.truncated && <Text tone="muted">More files not shown.</Text>}
        </Stack>
        <Box
          data-cockpit-reader-scroll
          sx={{ flex: 1, minWidth: 0, overflow: "auto", p: uiSize(12) }}
        >
          <ArtifactFilePreview controller={controller} />
        </Box>
      </Box>
    </Stack>
  );
}

export function StageDraftReader({ id }: { id: string }) {
  const stage = useDesktopStage();
  const snapshot = useDraftDocument(id);
  return (
    <Box
      data-desktop-region="cockpit.doc"
      data-desktop-focus-default
      data-cockpit-reader-scroll
      tabIndex={-1}
      sx={{ flex: 1, minHeight: 0, overflow: "auto", p: uiSize(12) }}
    >
      {snapshot.document ? (
        <>
          <Action onClick={() => stage.nav.pick(`draft:${id}`)}>Open Draft editor</Action>
          <Markdown text={snapshot.document.body} />
        </>
      ) : (
        <Text tone="muted">{snapshot.error ?? "Opening Draft…"}</Text>
      )}
    </Box>
  );
}
