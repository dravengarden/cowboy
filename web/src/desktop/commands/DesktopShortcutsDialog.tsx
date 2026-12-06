import { Box, Typography } from "@mui/material";
import { useMemo, useRef, useState } from "react";
import { ModalLayer, Overlay } from "../../ui";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { useDesktopCommands } from "./DesktopCommandProvider";
import {
  CODE_REVIEW,
  CONVERSATION,
  DIRECT_ACTIONS,
  DISCOVERY,
  filterShortcutRows,
  NAVIGATION,
  type ShortcutRow,
} from "./shortcutCatalog";
import {
  handleShortcutsDialogKeyDown,
  KeySequence,
  ShortcutSection,
  ShortcutsFilterBar,
} from "./ShortcutCatalogViews";

export { KeySequence, ShortcutSection, ShortcutsFilterBar, type ShortcutRow };

export function DesktopShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): React.JSX.Element | null {
  if (!open) return null;
  return <DesktopShortcutsDialogContent onClose={onClose} />;
}


function DesktopShortcutsDialogContent({
  onClose,
}: {
  onClose: () => void;
}): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  const registry = useDesktopCommands();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pendingGo = useRef(0);
  const paneCommands = useMemo<ShortcutRow[]>(() =>
    registry.commands
      .filter((command) =>
        (command.contexts || command.regions) &&
        (!command.contexts || command.contexts.includes(workspace.focusedPane)) &&
        (!command.regions ||
          (!!workspace.focusedRegion && command.regions.includes(workspace.focusedRegion))) &&
        Boolean(command.shortcut || command.sequence?.length)
      )
      .map((command) => ({
        keys: [command.shortcut ?? command.sequence!.join(" → ")],
        title: command.title,
        ...(command.description ? { description: command.description } : {}),
      })), [registry.commands, workspace.focusedPane, workspace.focusedRegion]);

  const tokens = useMemo(
    () => query.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [query],
  );
  const sections = useMemo(() => {
    const all: { title: string; rows: ShortcutRow[]; active?: boolean }[] = [
      { title: "Workspace navigation", rows: NAVIGATION, active: true },
      { title: "Discovery and commands", rows: DISCOVERY },
      { title: "Direct actions", rows: DIRECT_ACTIONS },
      // Reference material stays readable from every focus; it lights
      // up while the reader owns the keys.
      {
        title: "Conversation reading",
        rows: CONVERSATION,
        active: workspace.focusedRegion === "conversation.transcript",
      },
      {
        title: "Code Review",
        rows: CODE_REVIEW,
        active: workspace.focusedRegion?.startsWith("review.") === true,
      },
      ...(paneCommands.length > 0
        ? [{
          title: `${workspace.focusedRegion ?? workspace.focusedPane} commands`,
          rows: paneCommands,
          active: true,
        }]
        : []),
    ];
    return all
      .map((section) => ({
        ...section,
        rows: filterShortcutRows(section.title, section.rows, tokens),
      }))
      .filter((section) => section.rows.length > 0);
  }, [paneCommands, tokens, workspace.focusedPane, workspace.focusedRegion]);

  return (
    <ModalLayer onDismiss={onClose} closeOnEscape>
      <Overlay intent="inspector" title="Keyboard shortcuts" subtitle={`Vim-first navigation · ${workspace.focusedRegion ?? workspace.focusedPane}`} onClose={onClose}
        shortcuts={[{ keys: "j/k", label: "Line" }, { keys: "Ctrl+D/U", label: "Half" }, { keys: "gg/G", label: "Top · Bottom" }, { keys: "/", label: "Search" }]}>
      <Box tabIndex={0} autoFocus onKeyDown={event => handleShortcutsDialogKeyDown(event, searchRef, bodyRef, pendingGo)} sx={{ overflow: "auto", minHeight: 0 }}>
      <Box ref={bodyRef} data-desktop-modal-keys="own">
      <ShortcutsFilterBar inputRef={searchRef} query={query} onChange={setQuery} />
      <Box
        sx={{
          p: 1.5,
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 1.25,
          "@media (max-width: 760px)": { gridTemplateColumns: "1fr" },
        }}
      >
        {sections.length === 0 && (
          <Typography
            color="text.secondary"
            sx={{ gridColumn: "1 / -1", px: 1.5, py: 3, textAlign: "center" }}
          >
            No shortcuts match “{query.trim()}”.
          </Typography>
        )}
        {sections.map((section) => (
          <ShortcutSection
            key={section.title}
            title={section.title}
            rows={section.rows}
            active={section.active === true}
          />
        ))}
      </Box>
      </Box>
      </Box>
      </Overlay>
    </ModalLayer>
  );
}

