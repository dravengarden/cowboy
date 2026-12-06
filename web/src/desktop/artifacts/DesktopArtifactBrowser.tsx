import { Box, Stack, ButtonBase, TextField, Menu, MenuItem } from "@mui/material";
import { FolderOutlined, DescriptionOutlined, MoreHoriz } from "@mui/icons-material";
import {
  Action,
  Keycap,
  KeyScope,
  DropdownCaret,
  Text,
  Notice,
  useUiTokens,
  uiSize,
} from "../../ui";
import { ArtifactViewer } from "./ArtifactViewers";
import { useArtifactPaneController } from "./useArtifactPaneController";

type Controller = ReturnType<typeof useArtifactPaneController>;

function ArtifactHeader({ c }: { c: Controller }) {
  return (
    <Stack
      direction="row"
      gap={uiSize(4)}
      alignItems="center"
      sx={{ p: uiSize(6), flexWrap: "wrap", borderBottom: 1, borderColor: "divider", minWidth: 0 }}
    >
      <Text truncate sx={{ flex: "1 1 60px", minWidth: 0 }}>
        {c.browser.directory || "Workspace"}
      </Text>
      <Action onClick={c.reveal} sx={{ maxWidth: "100%", minWidth: 0 }}>
        <Text truncate>{c.file?.name ?? "Files"}</Text>
        <DropdownCaret open={c.switcher} />
        <Keycap keys="␣F" />
      </Action>
      <Action disabled={!c.browser.directory} onClick={c.browser.parent}>
        Parent
      </Action>
      <Action onClick={c.browser.retry}>Refresh</Action>
      <ButtonBase
        ref={c.moreRef}
        aria-label="More artifact actions"
        onClick={(e) => c.setMore(e.currentTarget)}
      >
        <MoreHoriz />
        <Keycap keys="m" />
      </ButtonBase>
      <Menu anchorEl={c.more} open={Boolean(c.more)} onClose={() => c.setMore(null)}>
        <MenuItem
          onClick={() => {
            c.browser.target.copy(c.browser.path || c.browser.directory);
            c.setMore(null);
          }}
        >
          Copy path
        </MenuItem>
        <MenuItem
          onClick={() => {
            c.browser.retry();
            c.setMore(null);
          }}
        >
          Refresh
        </MenuItem>
      </Menu>
    </Stack>
  );
}

function ArtifactFiles({ c }: { c: Controller }) {
  const tokens = useUiTokens();
  return (
    <Stack
      ref={c.files}
      tabIndex={0}
      aria-label="Artifact files"
      sx={{
        width: "24%",
        minWidth: uiSize(220),
        maxWidth: uiSize(360),
        borderRight: 1,
        borderColor: "divider",
        overflow: "auto",
        "@container (max-width: 45rem)": {
          display: c.switcher ? "flex" : "none",
          position: "absolute",
          inset: "0 auto 0 0",
          zIndex: 2,
          width: "100%",
          maxWidth: "100%",
          minWidth: 0,
          bgcolor: tokens.surface.panel,
        },
      }}
    >
      <TextField
        size="small"
        placeholder="Filter files"
        value={c.filter}
        onChange={(e) => c.setFilter(e.target.value)}
      />
      {c.browser.tree?.error && <Notice tone="error">{c.browser.tree.error}</Notice>}
      {!c.browser.tree && <Text tone="muted">Loading directory…</Text>}
      {c.entries.map((entry) => (
        <ButtonBase
          key={entry.path}
          data-desktop-item={entry.path}
          data-desktop-current={entry.path === c.browser.path ? "true" : undefined}
          onClick={() => c.select(entry)}
          sx={{
            display: "flex",
            justifyContent: "start",
            gap: uiSize(6),
            px: 1,
            py: 0.75,
            minWidth: 0,
            flexShrink: 0,
            bgcolor: entry.path === c.browser.path ? tokens.accent.softBg : undefined,
          }}
        >
          {entry.kind === "dir" ? (
            <FolderOutlined fontSize="small" />
          ) : (
            <DescriptionOutlined fontSize="small" />
          )}
          <Text truncate>{entry.name}</Text>
          <Box sx={{ flex: 1 }} />
          <Text tone="muted">
            {c.browser.notes[entry.path]?.notes.length
              ? `${c.browser.notes[entry.path]?.notes.length} ✎`
              : entry.size === null
                ? ""
                : entry.size}
          </Text>
        </ButtonBase>
      ))}
      {c.browser.tree?.value?.truncated && (
        <Text tone="muted">
          More files not shown
          {c.browser.tree.value.total_count === null
            ? ""
            : ` · ${c.browser.tree.value.total_count} total`}
        </Text>
      )}
      {c.switcher && <Action onClick={c.closeFiles}>Close files</Action>}
    </Stack>
  );
}

function ArtifactPreview({ c }: { c: Controller }) {
  const file = c.file;
  return (
    <Box
      ref={c.viewer}
      data-cockpit-reader-scroll
      tabIndex={0}
      aria-label="Artifact preview"
      sx={{ flex: 1, minWidth: 0, overflow: "auto", p: 1 }}
    >
      {c.browser.preview?.error ? (
        <Notice tone="error">{c.browser.preview.error}</Notice>
      ) : !file ? (
        <Text tone="muted">{c.browser.path ? "Loading file…" : "Choose a file to read"}</Text>
      ) : (
        <>
          {file.truncated && <Notice tone="warning">Preview truncated</Notice>}
          <ArtifactViewer key={file.path} file={file} />
        </>
      )}
    </Box>
  );
}

function ArtifactNotesBar({ c }: { c: Controller }) {
  return (
    <>
      {c.comment !== null && (
        <Stack direction="row" gap={1} sx={{ p: 1 }}>
          <TextField
            autoFocus
            fullWidth
            label="Note"
            value={c.comment}
            onChange={(e) => c.setComment(e.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") {
                event.stopPropagation();
                c.setComment(null);
              } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                c.addNote();
              }
            }}
          />
          <Action onClick={c.addNote}>Add note</Action>
          <Action onClick={() => c.setComment(null)}>Cancel</Action>
        </Stack>
      )}
      <Stack
        direction="row"
        alignItems="center"
        flexWrap="wrap"
        gap={1}
        sx={{ p: 1, borderTop: 1, borderColor: "divider" }}
      >
        <Action disabled={!c.file} onClick={() => c.setComment("")}>
          Comment <Keycap keys="c" />
        </Action>
        <Text tone="muted">
          {Object.values(c.browser.notes).reduce((sum, n) => sum + n.notes.length, 0)} pending notes
        </Text>
        <Box sx={{ flex: 1 }} />
        <Action disabled={!c.compiled} onClick={c.copy}>
          Copy <Keycap keys="␣Y" />
        </Action>
        <Action disabled={!c.compiled || !c.browser.target.target} onClick={c.stage}>
          Stage <Keycap keys="⌘↵" />
        </Action>
      </Stack>
    </>
  );
}

export function DesktopArtifactBrowser({
  sessionId,
  root,
  focused = true,
}: {
  sessionId: string;
  root: string;
  focused?: boolean;
}) {
  const c = useArtifactPaneController(sessionId, root, focused);
  return (
    <KeyScope focused={c.inScope}>
      <Stack
        data-artifact-browser
        data-desktop-region="cockpit.artifact"
        data-desktop-keys="own"
        data-desktop-claims="[ ] Tab"
        data-desktop-focus-default
        tabIndex={0}
        sx={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflow: "hidden",
          containerType: "inline-size",
        }}
        onKeyDown={c.onKeyDown}
      >
        <ArtifactHeader c={c} />
        <Stack direction="row" sx={{ flex: 1, minHeight: 0, position: "relative" }}>
          <ArtifactFiles c={c} />
          <ArtifactPreview c={c} />
        </Stack>
        <ArtifactNotesBar c={c} />
      </Stack>
    </KeyScope>
  );
}
