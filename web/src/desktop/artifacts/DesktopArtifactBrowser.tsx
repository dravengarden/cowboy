import { Box, Stack, ButtonBase, TextField, Menu, MenuItem } from "@mui/material";
import { FolderOutlined, DescriptionOutlined, MoreHoriz } from "@mui/icons-material";
import { useId, useLayoutEffect, useRef, useState } from "react";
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
import {
  InputPickerFooter,
  InputPickerSearchBar,
  inputPickerRowSx,
} from "../../ui/workbench/InputPickerChrome";
import { desktopImeOwnsKey, shortcutKey } from "../commands/imeShortcut";
import {
  consumeInputPickerKey,
  INPUT_PICKER_CLAIMS,
  inputPickerMotionDelta,
  inputPickerMotionKey,
} from "../commands/inputPickerNavigation";
import { Markdown } from "../../Markdown";
import { WorkspaceArtifactContent } from "./WorkspaceArtifactReader";
import { ReviewCommands } from "../docReview/useReviewCommands";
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
      {c.browser.activeSpec?.specId && (
        <Action
          pending={c.browser.pinPending}
          active={c.browser.activeSpec.specId === c.browser.index?.pinned_spec_id}
          onClick={() => {
            void c.browser.togglePin();
          }}
        >
          {c.browser.activeSpec.specId === c.browser.index?.pinned_spec_id
            ? "Unpin spec"
            : "Pin spec"}
        </Action>
      )}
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

function ArtifactFileRows({
  c,
  selectedPath,
  rowId,
  onFocus,
  onSelect,
}: {
  c: Controller;
  selectedPath: string | undefined;
  rowId: (index: number) => string;
  onFocus: (path: string) => void;
  onSelect: (entry: Controller["entries"][number]) => void;
}) {
  const tokens = useUiTokens();
  return (
    <>
      {c.browser.index?.diagnostic && (
        <Notice compact tone="neutral">
          {c.browser.index.diagnostic}
        </Notice>
      )}
      {c.browser.pinError && <Notice tone="warning">{c.browser.pinError}</Notice>}
      {c.browser.tree?.error && <Notice tone="error">{c.browser.tree.error}</Notice>}
      {!c.browser.tree && <Text tone="muted">Loading directory…</Text>}
      {c.entries.map((entry, index) => (
        <ButtonBase
          key={entry.path}
          id={rowId(index)}
          role="option"
          aria-selected={entry.path === selectedPath}
          data-artifact-file-option=""
          data-desktop-item={entry.path}
          data-desktop-current={entry.path === c.browser.path ? "true" : undefined}
          onFocus={() => onFocus(entry.path)}
          onClick={() => onSelect(entry)}
          sx={{
            ...inputPickerRowSx(tokens, entry.path === selectedPath),
            width: "100%",
            display: "flex",
            justifyContent: "start",
            gap: uiSize(6),
            px: 1,
            py: 0.75,
            minWidth: 0,
            flexShrink: 0,
          }}
        >
          {entry.kind === "dir" ? (
            <FolderOutlined fontSize="small" />
          ) : (
            <DescriptionOutlined fontSize="small" />
          )}
          <Stack sx={{ minWidth: 0, flex: 1 }}>
            <Text truncate sx={entry.missing ? { textDecoration: "line-through" } : undefined}>
              {entry.name}
            </Text>
            {entry.missing && <Text tone="muted">Orphaned notes</Text>}
            {entry.specGroup && (
              <Text tone="muted" truncate>
                {entry.specGroup}
                {entry.specState ? ` · ${entry.specState}` : ""} · {entry.pinnedDocId ? "Review tab" : entry.path}
              </Text>
            )}
          </Stack>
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
    </>
  );
}

function ArtifactFiles({ c }: { c: Controller }) {
  const tokens = useUiTokens();
  const id = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [cursorPath, setCursorPath] = useState<string | null>(null);
  const selected =
    c.entries.find((entry) => entry.path === cursorPath) ??
    (c.switcher && c.entries[0]?.pinnedDocId ? c.entries[0] : undefined) ??
    c.entries.find((entry) => entry.path === c.browser.path) ??
    c.entries[0];
  const cursor = selected ? c.entries.indexOf(selected) : 0;
  const rowId = (index: number) => `${id}-file-${index}`;
  useLayoutEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [selected?.path]);
  const select = (entry: (typeof c.entries)[number]) => {
    setCursorPath(null);
    c.select(entry);
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target;
    const fromSearch = target === searchRef.current;
    const fromOptions =
      fromSearch ||
      target === event.currentTarget ||
      (target instanceof Element && target.closest("[data-artifact-file-option]") !== null);
    const native = event.nativeEvent;
    if (desktopImeOwnsKey(native)) {
      event.stopPropagation();
      return;
    }
    const motion = inputPickerMotionKey(native);
    if (!motion && !fromOptions) return;
    const key = shortcutKey(native);
    const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    const action =
      motion ??
      (bare
        ? key === "ArrowDown" || (!fromSearch && key === "j")
          ? "j"
          : key === "ArrowUp" || (!fromSearch && key === "k")
            ? "k"
            : (fromSearch && key === "Enter") || (!fromSearch && key === "l")
              ? "l"
              : !fromSearch && key === "h"
                ? "h"
                : null
        : null);
    if (!action) return;
    consumeInputPickerKey(event);
    if (action === "h" || action === "l") {
      if (event.repeat) return;
      if (action === "l") {
        if (selected) select(selected);
      } else {
        if (c.filter) c.setFilter("");
        else c.browser.parent();
        setCursorPath(null);
      }
      return;
    }
    const list = listRef.current;
    const height =
      list?.querySelector<HTMLElement>("[data-artifact-file-option]")?.offsetHeight ?? 0;
    const halfPage = list && height ? Math.max(1, Math.floor(list.clientHeight / height / 2)) : 8;
    const delta = inputPickerMotionDelta(action, halfPage);
    const nextIndex = Math.max(0, Math.min(c.entries.length - 1, cursor + delta));
    const next = c.entries[nextIndex];
    if (next) {
      setCursorPath(next.path);
      if (!fromSearch) document.getElementById(rowId(nextIndex))?.focus({ preventScroll: true });
    }
  };
  return (
    <Stack
      ref={c.files}
      tabIndex={0}
      aria-label="Artifact files"
      data-desktop-claims={INPUT_PICKER_CLAIMS}
      onKeyDownCapture={onKeyDown}
      sx={{
        width: "24%",
        minWidth: uiSize(220),
        maxWidth: uiSize(360),
        borderRight: 1,
        borderColor: "divider",
        overflow: "hidden",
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
      <InputPickerSearchBar
        sx={{ m: uiSize(6) }}
        inputRef={searchRef}
        placeholder="Find specs or files"
        value={c.filter}
        onChange={(e) => {
          c.setFilter(e.target.value);
          setCursorPath(null);
        }}
        inputProps={{
          role: "combobox",
          "aria-label": "Find specs or files",
          "aria-expanded": true,
          "aria-controls": `${id}-files`,
          "aria-activedescendant": selected ? rowId(cursor) : undefined,
        }}
      />
      <Box
        ref={listRef}
        id={`${id}-files`}
        role="listbox"
        aria-label="Files"
        sx={{ flex: 1, minHeight: 0, overflow: "auto", px: uiSize(6) }}
      >
        <ArtifactFileRows
          c={c}
          selectedPath={selected?.path}
          rowId={rowId}
          onFocus={setCursorPath}
          onSelect={select}
        />
      </Box>
      <InputPickerFooter
        hints={[
          { keys: "⌃J/K", label: "Move" },
          { keys: "⌃D/U", label: "Half page" },
          { keys: "⌃H/L", label: c.filter ? "Clear/Open" : "Parent/Open" },
        ]}
      />
      {c.switcher && <Action onClick={c.closeFiles}>Close files</Action>}
    </Stack>
  );
}

function ArtifactPreview({ c, focused }: { c: Controller; focused: boolean }) {
  return (
    <Stack
      ref={c.viewer}
      tabIndex={c.markdown ? -1 : 0}
      aria-label="Artifact preview"
      sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}
    >
      {!c.preview ? (
        c.browser.preview?.error ? (
          <Stack gap={1} sx={{ p: 1, overflow: "auto" }}>
            <Notice tone="error">{c.browser.preview.error}</Notice>
            {(c.browser.notes[c.browser.path]?.notes ?? []).map((note) => (
              <Stack key={note.id} gap={0.5}>
                <Text tone="warning">Orphaned · {note.section}</Text>
                <Markdown text={note.comment} />
                <Box component="details">
                  <summary>Canonical quote</summary>
                  <Markdown text={note.quote} />
                </Box>
              </Stack>
            ))}
          </Stack>
        ) : (
          <Text tone="muted">{c.browser.path ? "Loading file…" : "Choose a file to read"}</Text>
        )
      ) : (
        <WorkspaceArtifactContent
          key={c.preview.file.path}
          preview={c.preview}
          sessionId={c.browser.sessionId}
          focused={focused}
          onRefresh={c.browser.retry}
          {...(c.pinFile ? { onPin: c.pinFile } : {})}
          onOpenPath={c.openPath}
          resolveRef={c.browser.resolveRef}
          copy={c.browser.target.copy}
          otherNotes={c.otherNotes}
          {...(c.browser.preview?.error ? { error: c.browser.preview.error } : {})}
        />
      )}
    </Stack>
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
              const key = shortcutKey(event.nativeEvent);
              if (key === null) return;
              if (
                key === "Escape" &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey
              ) {
                event.preventDefault();
                event.stopPropagation();
                c.setComment(null);
              } else if (
                (event.metaKey || event.ctrlKey) &&
                !event.altKey &&
                !event.shiftKey &&
                key === "Enter"
              ) {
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

function ArtifactBrowserSurface({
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
        <ReviewCommands enabled={focused} commands={c.commands} />
        <ArtifactHeader c={c} />
        <Stack direction="row" sx={{ flex: 1, minHeight: 0, position: "relative" }}>
          <ArtifactFiles c={c} />
          <ArtifactPreview c={c} focused={focused} />
        </Stack>
        {!c.markdown && <ArtifactNotesBar c={c} />}
      </Stack>
    </KeyScope>
  );
}

export function DesktopArtifactBrowser(props: Parameters<typeof ArtifactBrowserSurface>[0]) {
  return <ArtifactBrowserSurface key={JSON.stringify([props.sessionId, props.root])} {...props} />;
}
