import { desktopCommandShortcut } from "./workspaceShortcuts";
import { Box, Typography, Unstable_TrapFocus as FocusTrap } from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { ModalLayer, Overlay } from "../../ui";
import { uiSize } from "../../ui/tokens/designTokens";
import type { ModalCockpitFocus } from "../../ui/workbench/Overlay";
import { SegmentedTabs } from "../../SegmentedTabs";
import { ModalPane } from "../modalCockpitViews";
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

function ShortcutListPane({
  sections,
  query,
  searchRef,
  bodyRef,
  pendingGo,
}: {
  sections: readonly { title: string; rows: ShortcutRow[]; active?: boolean | undefined }[];
  query: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  pendingGo: React.RefObject<number>;
}) {
  return (
    <ModalPane
      pane="list"
      label="Shortcuts"
      order={2}
      entry="[data-shortcut-catalog-cursor]"
      routeMotions="h j k l"
      onKeyDown={(event) => handleShortcutsDialogKeyDown(event, searchRef, bodyRef, pendingGo)}
      sx={{ flex: 1, overflowY: "auto" }}
    >
      <Box
        ref={bodyRef}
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
    </ModalPane>
  );
}

function shortcutStatusHints(focus: ModalCockpitFocus, query: string) {
  if (focus.pane === "search")
    return [
      { keys: "⌃J/K", label: "Move list" },
      ...(query ? [{ keys: "Esc", label: "Clear filter" }] : []),
    ];
  if (focus.pane === "categories")
    return [
      { keys: "h/l", label: "Category" },
      { keys: "↵", label: "Select" },
    ];
  return [
    { keys: "j/k", label: "Line" },
    { keys: "⌃D/U", label: "Half" },
    { keys: "gg/G", label: "Top · Bottom" },
    { keys: "/", label: "Search" },
  ];
}

function DesktopShortcutsDialogContent({ onClose }: { onClose: () => void }): React.JSX.Element {
  const workspace = useDesktopWorkspace();
  const registry = useDesktopCommands();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const pendingGo = useRef(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => bodyRef.current?.parentElement?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  const paneCommands = useMemo<ShortcutRow[]>(
    () =>
      registry.commands
        .filter(
          (command) =>
            (command.contexts || command.regions) &&
            (!command.contexts || command.contexts.includes(workspace.focusedPane)) &&
            (!command.regions ||
              (!!workspace.focusedRegion && command.regions.includes(workspace.focusedRegion))) &&
            Boolean(command.shortcut || command.sequence?.length || command.vimSequence?.length),
        )
        .map((command) => ({
          keys: [desktopCommandShortcut(command)!],
          title: command.title,
          ...(command.description ? { description: command.description } : {}),
        })),
    [registry.commands, workspace.focusedPane, workspace.focusedRegion],
  );

  const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const all = useMemo(
    () => [
      { title: "Workspace navigation", rows: NAVIGATION, active: true },
      { title: "Discovery and commands", rows: DISCOVERY },
      { title: "Direct actions", rows: DIRECT_ACTIONS },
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
        ? [
            {
              title: `${workspace.focusedRegion ?? workspace.focusedPane} commands`,
              rows: paneCommands,
              active: true,
            },
          ]
        : []),
    ],
    [paneCommands, workspace.focusedPane, workspace.focusedRegion],
  );
  const activeCategory = all.some((section) => section.title === category) ? category : "All";
  const sections = all
    .filter((section) => activeCategory === "All" || section.title === activeCategory)
    .map((section) => ({
      ...section,
      rows: filterShortcutRows(section.title, section.rows, terms),
    }))
    .filter((section) => section.rows.length > 0);
  const count = sections.reduce((total, section) => total + section.rows.length, 0);

  return (
    <ModalLayer onDismiss={onClose} closeOnEscape>
      <FocusTrap open>
        <Box tabIndex={-1} sx={{ minHeight: 0, maxWidth: "100%", outline: "none" }}>
          <Overlay
            intent="inspector"
            title="Keyboard shortcuts"
            subtitle={`Vim-first navigation · ${workspace.focusedRegion ?? workspace.focusedPane}`}
            onClose={onClose}
            bodyPadding={false}
            statusDetail={`${activeCategory} · ${count} shortcuts`}
            shortcuts={(focus) => shortcutStatusHints(focus, query)}
          >
            <Box
              data-desktop-modal-keys="own"
              sx={{
                display: "flex",
                flexDirection: "column",
                flex: 1,
                minHeight: 0,
                p: uiSize(8),
                gap: uiSize(6),
              }}
            >
              <ModalPane
                pane="search"
                label="Filter"
                order={0}
                entry="input"
                entryMode="input"
                routeMotions="h l"
                data-modal-escape-claim={query ? "" : undefined}
                sx={{
                  flexShrink: 0,
                  pb: uiSize(6),
                  "& [data-input-picker-footer]": { display: "none" },
                }}
              >
                <ShortcutsFilterBar inputRef={searchRef} query={query} onChange={setQuery} />
              </ModalPane>
              <ModalPane
                pane="categories"
                label="Categories"
                order={1}
                entry="[aria-selected='true']"
                sx={{ flexShrink: 0, p: uiSize(4), overflowX: "auto" }}
              >
                <SegmentedTabs
                  value={activeCategory}
                  onChange={setCategory}
                  aria-label="Shortcut category"
                  vimKeys
                  options={["All", ...all.map((section) => section.title)].map((title) => ({
                    value: title,
                    label: title,
                  }))}
                />
              </ModalPane>
              <ShortcutListPane
                sections={sections}
                query={query}
                searchRef={searchRef}
                bodyRef={bodyRef}
                pendingGo={pendingGo}
              />
            </Box>
          </Overlay>
        </Box>
      </FocusTrap>
    </ModalLayer>
  );
}
