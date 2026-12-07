import { createPortal } from "react-dom";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Menu,
  Divider,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Typography,
} from "@mui/material";
import {
  MoreHoriz,
  RawOn,
  ExtensionOutlined,
  HistoryOutlined,
  ManageSearch,
  OpenInNew,
  SaveAlt,
  Send,
} from "@mui/icons-material";
import { COMPOSER_COMMANDS } from "../composerCommands";
import { useComposerSourceMode } from "../composerSourceMode";
import { EditorPluginToolbar } from "../editorPlugins/EditorPluginToolbar";
import { openEditorExtensions } from "../editorExtensions/host";
import { uiSize } from "../ui";
import { guardToolbarClick, PromptChip } from "./prompt/PromptChip";
import {
  type DesktopCommand,
  useDesktopCommandActions,
  useOptionalDesktopCommands,
} from "./commands/DesktopCommandProvider";
import { DesktopShortcut } from "./commands/DesktopKeycap";
import { formatChord } from "./commands/formatChord";
import {
  DESKTOP_DOCUMENT_KEYS,
  DESKTOP_COMPOSER_FORMAT_CHORDS,
  DESKTOP_SHORTCUTS,
  DESKTOP_WORKSPACE_KEYS,
  desktopLeaderSequence,
  desktopWorkspaceSequence,
} from "./commands/workspaceShortcuts";
import { desktopCompositionActive } from "./commands/keyIntent";

const DOCUMENT = DESKTOP_DOCUMENT_KEYS;

interface Props {
  fallback: ReactNode;
  toolbar: readonly string[];
  status: string;
  readableWidth: boolean;
  writable: boolean;
  historyLoading: boolean;
  onFormat: (id: string) => void;
  onSave: () => void;
  onAttach: () => void;
  onCopy: () => void;
  onUseInSession?: (() => void) | undefined;
  onHistory: () => void;
  onExport: () => void;
  onReadableWidth: () => void;
  /** Move the cursor to the title (Vim Normal when Vim is on). */
  onTitle: () => void;
}

export default function DesktopDraftToolbar(props: Props): ReactNode {
  return useOptionalDesktopCommands() ? <ConnectedToolbar {...props} /> : props.fallback;
}

function useDraftToolbarCommands(
  props: Props,
  moreRef: React.RefObject<HTMLButtonElement | null>,
  setMoreAnchor: (el: HTMLElement | null) => void,
): { execute: (id: string) => void } {
  const state = useRef({ props });
  state.current = { props };
  const commands = useMemo<DesktopCommand[]>(() => {
    const action = (
      id: string,
      title: string,
      run: (p: Props) => void,
      key?: string,
      writable = false,
    ): DesktopCommand => ({
      id,
      title,
      group: "Draft document",
      allowInEditor: true,
      contexts: ["prompt"],
      regions: ["prompt.composer"],
      ...(key ? { sequence: desktopLeaderSequence(key) } : {}),
      when: () =>
        !desktopCompositionActive() &&
        (!writable || state.current.props.writable) &&
        (id !== "document.history" || !state.current.props.historyLoading),
      disabledReason: "Finish composition or resolve this draft’s save error first",
      run: () => run(state.current.props),
    });
    const documentAction = (
      id: string,
      title: string,
      run: (p: Props) => void,
      key?: string,
    ): DesktopCommand => {
      const { contexts: _contexts, regions: _regions, ...command } = action(id, title, run);
      return {
        ...command,
        ...(key ? { sequence: desktopLeaderSequence(key) } : {}),
        surface: "document",
        contextual: true,
        leaderAnywhere: true,
      };
    };
    return [
      {
        ...action("document.save", "Save draft on this device", (p) => p.onSave(), undefined, true),
        shortcut: DESKTOP_SHORTCUTS.saveDraft,
        consumeWhenDisabled: true,
      },
      {
        ...action("document.useInSession", "Use draft in Session…", (p) => p.onUseInSession?.()),
        shortcut: "Mod+Enter",
        when: () => !desktopCompositionActive() && Boolean(state.current.props.onUseInSession),
        disabledReason: "Choose a destination session first",
      },
      action("composer.more", "More draft formatting", () => setMoreAnchor(moreRef.current), "M"),
      action(
        "composer.attach",
        "Attach file to draft",
        (p) => p.onAttach(),
        DESKTOP_WORKSPACE_KEYS.composerAttach,
        true,
      ),
      documentAction("document.title", "Go to title", (p) => p.onTitle(), DOCUMENT.title),
      documentAction(
        "document.copyToSession",
        "Copy draft to Session drafts",
        (p) => p.onCopy(),
        DOCUMENT.copy,
      ),
      documentAction(
        "document.history",
        "Draft recovery history",
        (p) => p.onHistory(),
        DOCUMENT.history,
      ),
      documentAction(
        "document.export",
        "Export draft as Markdown",
        (p) => p.onExport(),
        DOCUMENT.export,
      ),
      documentAction(
        "document.readableWidth",
        "Toggle draft readable width",
        (p) => p.onReadableWidth(),
        DOCUMENT.readableWidth,
      ),
      action(
        "composer.toggleSourceMode",
        "Toggle Source mode",
        (p) => p.onFormat("sourceMode"),
        DESKTOP_WORKSPACE_KEYS.toggleSourceMode,
      ),
      ...COMPOSER_COMMANDS.filter(
        (c) => !["slash", "mention", "attach", "sourceMode"].includes(c.id),
      ).map((c) => ({
        ...action(`composer.format.${c.id}`, c.label, (p) => p.onFormat(c.id), undefined, true),
        ...formatChord(c.id),
      })),
    ];
  }, [moreRef, setMoreAnchor]);
  const { register, execute } = useDesktopCommandActions();
  useEffect(() => {
    const remove = commands.map(register);
    return () => remove.forEach((fn) => fn());
  }, [commands, register]);
  return { execute };
}

function DraftDocumentMenuItems({
  props,
  close,
  execute,
}: {
  props: Props;
  close: () => void;
  execute: (id: string) => void;
}): React.JSX.Element {
  return (
    <>
      {props.onUseInSession && (
        <MenuItem
          onClick={() => {
            close();
            props.onUseInSession?.();
          }}
        >
          <ListItemIcon>
            <Send fontSize="small" />
          </ListItemIcon>
          <ListItemText>Use in Session…</ListItemText>
          <DesktopShortcut shortcut="Mod+Enter" compact quiet availability="inactive" />
        </MenuItem>
      )}
      <MenuItem
        onClick={() => {
          close();
          props.onCopy();
        }}
      >
        <ListItemIcon>
          <OpenInNew fontSize="small" />
        </ListItemIcon>
        <ListItemText>Copy to Session</ListItemText>
        <DesktopShortcut
          shortcut={desktopWorkspaceSequence(DOCUMENT.copy)}
          compact
          quiet
          availability="inactive"
        />
      </MenuItem>
      <MenuItem
        disabled={props.historyLoading}
        onClick={() => {
          close();
          props.onHistory();
        }}
      >
        <ListItemIcon>
          <HistoryOutlined fontSize="small" />
        </ListItemIcon>
        <ListItemText>Recovery history</ListItemText>
        <DesktopShortcut
          shortcut={desktopWorkspaceSequence(DOCUMENT.history)}
          compact
          quiet
          availability="inactive"
        />
      </MenuItem>
      <MenuItem
        onClick={() => {
          close();
          props.onExport();
        }}
      >
        <ListItemIcon>
          <SaveAlt fontSize="small" />
        </ListItemIcon>
        <ListItemText>Export Markdown</ListItemText>
        <DesktopShortcut
          shortcut={desktopWorkspaceSequence(DOCUMENT.export)}
          compact
          quiet
          availability="inactive"
        />
      </MenuItem>
      <MenuItem
        aria-checked={props.readableWidth}
        role="menuitemcheckbox"
        onClick={() => {
          close();
          props.onReadableWidth();
        }}
      >
        <ListItemText>Readable width</ListItemText>
      </MenuItem>
      <MenuItem
        onClick={() => {
          close();
          openEditorExtensions();
        }}
      >
        <ListItemIcon>
          <ExtensionOutlined fontSize="small" />
        </ListItemIcon>
        <ListItemText>Editor extensions</ListItemText>
      </MenuItem>
      <MenuItem
        onClick={() => {
          close();
          execute("commandPalette.open");
        }}
      >
        <ListItemIcon>
          <ManageSearch fontSize="small" />
        </ListItemIcon>
        <ListItemText>Command Palette</ListItemText>
        <DesktopShortcut
          shortcut={DESKTOP_SHORTCUTS.commands}
          compact
          quiet
          availability="inactive"
        />
      </MenuItem>
      <Divider />
    </>
  );
}

function ConnectedToolbar(props: Props): React.JSX.Element {
  const sourceMode = useComposerSourceMode();
  const moreRef = useRef<HTMLButtonElement>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const { execute } = useDraftToolbarCommands(props, moreRef, setMoreAnchor);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHost(document.querySelector<HTMLElement>("[data-desktop-draft-header-actions]"));
  }, []);
  const chrome = (
    <Box
      data-desktop-draft-toolbar
      data-desktop-draft-header-toolbar
      onClickCapture={guardToolbarClick}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        flexWrap: "wrap",
        minWidth: 0,
        maxWidth: "100%",
        gap: uiSize(4),
        px: uiSize(3),
      }}
    >
      <PromptChip
        spec={{
          id: "source",
          label: sourceMode ? "Switch to live preview" : "Switch to Source mode",
          icon: <RawOn />,
          path: "UE",
          active: sourceMode,
          onClick: () => props.onFormat("sourceMode"),
        }}
      />
      <PromptChip
        ref={moreRef}
        spec={{
          id: "document-menu",
          dropdown: moreAnchor ? "open" : true,
          label: "Document menu",
          icon: <MoreHoriz />,
          path: "M",
          onClick: () => setMoreAnchor(moreRef.current),
        }}
      />
      <EditorPluginToolbar kind="document" disabled={!props.writable} />
      <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => setMoreAnchor(null)}>
        <MenuItem
          onClick={() => {
            setMoreAnchor(null);
            props.onTitle();
          }}
        >
          Title <DesktopShortcut shortcut="R" />
        </MenuItem>
        <DraftDocumentMenuItems props={props} close={() => setMoreAnchor(null)} execute={execute} />
        <MenuItem
          disabled={!props.writable}
          onClick={() => {
            setMoreAnchor(null);
            props.onSave();
          }}
        >
          Save
        </MenuItem>
        <MenuItem
          disabled={!props.writable}
          onClick={() => {
            setMoreAnchor(null);
            props.onAttach();
          }}
        >
          Attach
        </MenuItem>
        {COMPOSER_COMMANDS.filter(
          (c) => !["sourceMode", "attach", "mention", "slash"].includes(c.id),
        )
          .sort(
            (a, b) => Number(props.toolbar.includes(b.id)) - Number(props.toolbar.includes(a.id)),
          )
          .map((c) => {
            const shortcut = DESKTOP_COMPOSER_FORMAT_CHORDS[c.id];
            return (
              <MenuItem
                key={c.id}
                disabled={!props.writable}
                onClick={() => {
                  setMoreAnchor(null);
                  props.onFormat(c.id);
                }}
              >
                <ListItemText>{c.label}</ListItemText>
                {shortcut && (
                  <DesktopShortcut shortcut={shortcut} compact quiet availability="inactive" />
                )}
              </MenuItem>
            );
          })}
      </Menu>
    </Box>
  );
  return (
    <>
      {host ? createPortal(chrome, host) : chrome}
      <Typography
        role="status"
        variant="caption"
        color="text.secondary"
        sx={{ alignSelf: "flex-end", opacity: 0.7, px: 1 }}
      >
        {props.status}
      </Typography>
    </>
  );
}
