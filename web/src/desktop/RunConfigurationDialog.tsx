import { ScrollEdges } from "@cowboy/app-shell";
import { type ReactNode, type RefObject, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Box, Button, Divider, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { Tune } from "@mui/icons-material";
import { ConfigRevertBack } from "../ConfigRevertBack";
import { Kbd, useConfirmEnter } from "../Kbd";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import type { ConfigOption, SessionMeta, Status } from "../protocol";
import {
  providerConfigOptionDisabled,
  type ProviderConfigOptionPresentation,
} from "../providerConfigOptions";
import {
  type RunConfigDraft,
  runConfigDraftChanges,
  runConfigPresets,
  runConfigDraftEdit,
  withRunConfigDraft,
} from "../runConfigPresets";
import { setSessionConfigOptions, useStoreSelector } from "../store";
import { SessionToolsSection } from "../AgentToolsPanel";
import { SessionContextSettings } from "../SessionContextSettings";
import { SessionPromptCacheCard } from "../SessionPromptCacheCard";
import { DESKTOP_INSET_RADIUS, DESKTOP_SURFACE_RADIUS, desktopItemFocusBoxShadow } from "./DesktopEmbeddedControl";
import { DesktopModal } from "./DesktopModal";
import type { SessionSettingsFocus } from "../sessionSettingsOpen";
import type { DesktopShortcutGroup } from "./DesktopShortcutBar";
import {
  ConfigOptionControl,
  RecommendedPresetControls,
  RunConfigPaneActiveContext,
} from "./RunConfigControls";
import { useRunConfigKeyboard } from "./runConfigNavigation";
import { currentOptionName, optionShortcut } from "./runConfigOptions";

// Run configuration (FOCUS.md "Run configuration"): the full-window
// workbench for how this agent runs, its tools and its context.

/** The short panes (Agent, then Tools) stack in the left column so their
 *  content, not empty pane bottoms, fills its height; Context takes the
 *  right column, where the session tree grows to the window. One column on
 *  a narrow window. Each pane scrolls on its own and the one holding the
 *  cursor is outlined. DOM order (Agent, Tools, Context) is pane order. */
const runConfigPanelSx = {
  flex: 1,
  minWidth: 0,
  minHeight: 0,
  display: "grid",
  gap: 1.25,
  p: 1.25,
  overflow: "auto",
  gridTemplateColumns: "minmax(0, 1fr)",
  gridTemplateAreas: '"agent" "tools" "context"',
  "@media (min-width: 980px)": {
    overflow: "hidden",
    gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
    gridTemplateRows: "max-content minmax(0, 1fr)",
    gridTemplateAreas: '"agent context" "tools context"',
    // Replace or fork open: the new agent's form and the session tree share
    // the Context pane, so it takes the larger share of the window.
    "&:has([data-context-workbench='split'])": {
      gridTemplateColumns: "minmax(0, 0.8fr) minmax(0, 1.6fr)",
    },
  },
} as const;

function RunConfigPane({
  pane,
  active,
  title,
  caption,
  footer,
  children,
}: {
  pane: "agent" | "context" | "tools";
  active: boolean;
  title: string;
  caption: string;
  /** Pinned under the pane's scrolling body. */
  footer?: React.ReactNode;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Box
      data-config-pane={pane}
      tabIndex={-1}
      sx={{
        gridArea: pane,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        border: 1,
        borderColor: "divider",
        borderRadius: `${DESKTOP_SURFACE_RADIUS}px`,
        bgcolor: (theme) => alpha(theme.palette.background.default, 0.32),
        outline: "none",
        transition: "border-color 120ms, box-shadow 120ms",
        "&:focus-within": {
          borderColor: (theme) => alpha(theme.palette.primary.main, 0.7),
          boxShadow: (theme) =>
            `0 0 0 1px ${alpha(theme.palette.primary.main, 0.28)}`,
        },
        "&:focus-within [data-config-pane-title]": { color: "primary.main" },
        // The field under the cursor: its whole row, not only the control.
        "& [data-config-row], & [data-settings-row]": {
          mx: -1,
          px: 1,
          borderRadius: `${DESKTOP_INSET_RADIUS}px`,
          transition: "background-color 120ms, box-shadow 120ms",
        },
        "& [data-config-row]": { py: 0.5 },
        "& [data-config-row][data-config-changed]": {
          bgcolor: (theme) => alpha(theme.palette.warning.main, 0.07),
        },
        "& [data-settings-row]": { py: 0.25, minHeight: 36 },
        "& [data-config-row]:has(:focus-visible), & [data-settings-row]:has(:focus-visible)":
          {
            bgcolor: (theme) => alpha(theme.palette.primary.main, 0.08),
            boxShadow: desktopItemFocusBoxShadow,
          },
      }}
    >
      <Stack
        direction="row"
        alignItems="baseline"
        spacing={1}
        sx={{
          px: 2,
          pt: 1.25,
          pb: 1,
          borderBottom: 1,
          borderColor: "divider",
          minWidth: 0,
        }}
      >
        <Typography
          data-config-pane-title
          variant="overline"
          fontWeight={800}
          color="text.secondary"
          sx={{ letterSpacing: 0.9, lineHeight: 1.4 }}
        >
          {title}
        </Typography>
        <Typography
          variant="caption"
          color="text.secondary"
          noWrap
          sx={{ flex: 1, minWidth: 0 }}
        >
          {caption}
        </Typography>
      </Stack>
      <Stack
        spacing={1}
        sx={{
          flex: 1,
          minHeight: 0,
          overflow: "auto",
          px: 2,
          py: 1.25,
          containerType: "inline-size",
          containerName: "run-config-pane",
        }}
      >
        <RunConfigPaneActiveContext.Provider value={active}>
          {children}
        </RunConfigPaneActiveContext.Provider>
      <ScrollEdges /></Stack>
      {footer}
    </Box>
  );
}

/** The Agent pane's pending edits: what Apply sends, and the way out. */
function RunConfigApplyBar({
  count,
  applying,
  discardArmed,
  error,
  onApply,
  onDiscard,
}: {
  count: number;
  applying: boolean;
  discardArmed: boolean;
  error: string;
  onApply: () => void;
  onDiscard: () => void;
}): React.JSX.Element {
  return (
    <Stack
      data-config-apply-bar
      direction="row"
      alignItems="center"
      spacing={1}
      sx={{
        px: 2,
        py: 1,
        borderTop: 1,
        borderColor: "divider",
        bgcolor: (theme) => alpha(theme.palette.warning.main, 0.08),
      }}
    >
      <Typography
        variant="caption"
        role="status"
        color={error || discardArmed ? "error.main" : "text.secondary"}
        sx={{ flex: 1, minWidth: 0, fontWeight: 650 }}
      >
        {error ||
          (discardArmed
            ? "Unsaved changes · Esc again discards them"
            : `${count} unsaved ${
              count === 1 ? "change" : "changes"
            } · the agent keeps its current settings until you apply`)}
      </Typography>
      {count > 0 && (
        <>
          <Button
            size="small"
            disabled={applying}
            onClick={onDiscard}
            sx={{ textTransform: "none" }}
          >
            Discard
          </Button>
          <Button
            size="small"
            variant="contained"
            disableElevation
            disabled={applying}
            onClick={onApply}
            data-leader-key="s"
            sx={{ textTransform: "none", gap: 0.75 }}
          >
            {applying ? "Applying…" : "Apply"}
            <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} availability="available" />
          </Button>
        </>
      )}
    </Stack>
  );
}

const applyingSessions = new Set<string>();
const applyingListeners = new Set<() => void>();
function setSessionApplying(sessionId: string, active: boolean): void {
  if (applyingSessions.has(sessionId) === active) return;
  if (active) applyingSessions.add(sessionId);
  else applyingSessions.delete(sessionId);
  for (const listener of applyingListeners) listener();
}
function subscribeApplying(listener: () => void): () => void {
  applyingListeners.add(listener);
  return () => applyingListeners.delete(listener);
}
function useSessionApplying(sessionId: string): boolean {
  return useSyncExternalStore(
    subscribeApplying,
    () => applyingSessions.has(sessionId),
    () => false,
  );
}

/** The Agent pane's draft: what it shows, what Apply sends, and the
 *  close that warns before it discards. */
function useRunConfigDraft(
  sessionId: string,
  options: readonly ConfigOption[],
  configOpen: boolean,
  onClose: () => void,
  panelRef: React.RefObject<HTMLDivElement | null>,
) {
  // Agent options are edited as a draft and sent together on Apply: stepping
  // through choices must not switch the live agent (and its context or
  // cache) once per key. Tools and linked sessions keep their own saves.
  const [configDraft, setConfigDraft] = useState<RunConfigDraft>({});
  const [discardArmed, setDiscardArmed] = useState(false);
  const applying = useSessionApplying(sessionId);
  const [applyError, setApplyError] = useState("");
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const draftOptions = useMemo(
    () => withRunConfigDraft(options, configDraft),
    [options, configDraft],
  );
  const draftChanges = useMemo(
    () => runConfigDraftChanges(options, configDraft),
    [options, configDraft],
  );
  const unsaved = draftChanges.length > 0;
  useEffect(() => {
    if (configOpen) return;
    setConfigDraft({});
    setDiscardArmed(false);
    setApplyError("");
  }, [configOpen, sessionId]);
  const editConfig = useCallback(
    (id: string, value: string | boolean): void => {
      setConfigDraft((draft) => runConfigDraftEdit(draft, options, id, value));
      setDiscardArmed(false);
      setApplyError("");
    },
    [options],
  );
  const discardConfig = useCallback((): void => {
    setConfigDraft({});
    setDiscardArmed(false);
    setApplyError("");
  }, []);
  const applyConfig = async (): Promise<void> => {
    if (applyingSessions.has(sessionId) || !unsaved) return;
    setSessionApplying(sessionId, true);
    setApplyError("");
    try {
      await setSessionConfigOptions(sessionId, draftChanges);
      if (mountedRef.current) {
        setConfigDraft({});
        setDiscardArmed(false);
      }
    } catch (cause) {
      if (mountedRef.current) {
        setApplyError(
          cause instanceof Error ? cause.message : "Could not apply changes",
        );
      }
    } finally {
      setSessionApplying(sessionId, false);
    }
  };
  // Closing never drops edits silently: the first Esc warns, the second
  // discards them.
  const closeConfig = (): void => {
    if (unsaved && !discardArmed) {
      setDiscardArmed(true);
      return;
    }
    onClose();
  };
  useConfirmEnter(configOpen && unsaved, () => void applyConfig(), {
    suppressBareEnter: false,
    // Replace or fork submits its own form.
    ignoreWithin: "[data-new-session-editor]",
    owner: panelRef,
  });
  const savedNames = new Map(
    draftChanges.map(({ configId }) => {
      const saved = options.find((option) => option.id === configId);
      return [configId, saved ? currentOptionName(saved) : ""] as const;
    }),
  );
  return {
    draftOptions,
    draftChanges,
    unsaved,
    discardArmed,
    applying,
    applyError,
    editConfig,
    discardConfig,
    applyConfig,
    closeConfig,
    savedNames,
  };
}

/** The footer: the panel's keymap, then Apply and the close it guards. */
function runConfigShortcutGroups({ presets, direct, unsaved, discardArmed }: {
  presets: number;
  direct: readonly string[];
  unsaved: boolean;
  discardArmed: boolean;
}): DesktopShortcutGroup[] {
  return [{
    label: "Navigate",
    slots: [
      { shortcut: "J/K", label: "Field" },
      { shortcut: "H/L", label: "Change" },
      { shortcut: "[/]", label: "Pane" },
      { shortcut: "gg/G", label: "First · Last" },
      ...(presets > 0
        ? [{
          shortcut: Array.from({ length: presets }, (_, i) => String(i + 1))
            .join("/"),
          label: "Preset",
        }]
        : []),
      ...(direct.length > 0
        ? [{ shortcut: direct.join("/"), label: "Direct" }]
        : []),
      { shortcut: ENTER_LABEL, label: "Open · Toggle" },
      { shortcut: "␣", label: "Labels" },
    ],
  }, {
    slots: [
      {
        shortcut: `${MOD_LABEL}${ENTER_LABEL}`,
        label: "Apply",
        availability: unsaved ? "available" : "inactive",
      },
      {
        shortcut: "Esc",
        label: unsaved ? (discardArmed ? "Discard" : "Close…") : "Close",
      },
    ],
  }];
}

export function RunConfigurationDialog({
  open,
  onClose,
  sessionId,
  session,
  status,
  dead,
  options,
  optionPresentations,
  initialFocus = "agent",
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  session: SessionMeta | undefined;
  status: Status;
  dead: boolean;
  options: readonly ConfigOption[];
  optionPresentations: ReadonlyMap<string, ProviderConfigOptionPresentation>;
  /** Replace or fork opens on its form in the Context pane. */
  initialFocus?: SessionSettingsFocus;
}): React.JSX.Element | null {
  if (!open) return null;
  return (
    <RunConfigurationDialogContent
      onClose={onClose}
      sessionId={sessionId}
      session={session}
      status={status}
      dead={dead}
      options={options}
      optionPresentations={optionPresentations}
      initialFocus={initialFocus}
    />
  );
}

function RunConfigContextBody({
  sessionId,
  liveSession,
  initialFocus,
  onNavigateToDefaults,
}: {
  sessionId: string;
  liveSession: SessionMeta | undefined;
  initialFocus: SessionSettingsFocus;
  onNavigateToDefaults: () => void;
}): React.JSX.Element {
  return (
    <>
      {initialFocus === "cache" && (
        <>
          <SessionPromptCacheCard
            sessionId={sessionId}
            onNavigateToDefaults={onNavigateToDefaults}
          />
          {liveSession && <Divider sx={{ my: 1.5 }} />}
        </>
      )}
      {liveSession && <SessionContextSettings session={liveSession} inlineLinks />}
      {initialFocus !== "cache" && (
        <>
          {liveSession && <Divider sx={{ my: 1.5 }} />}
          <SessionPromptCacheCard
            sessionId={sessionId}
            onNavigateToDefaults={onNavigateToDefaults}
          />
        </>
      )}
    </>
  );
}

function runConfigStart(focus: SessionSettingsFocus): "first" | "new_from" | "cache" {
  if (focus === "new_from" || focus === "cache") return focus;
  return "first";
}

function RunConfigurationDialogContent({
  onClose,
  sessionId,
  session,
  status,
  dead,
  options,
  optionPresentations,
  initialFocus,
}: {
  onClose: () => void;
  sessionId: string;
  session: SessionMeta | undefined;
  status: Status;
  dead: boolean;
  options: readonly ConfigOption[];
  optionPresentations: ReadonlyMap<string, ProviderConfigOptionPresentation>;
  initialFocus: SessionSettingsFocus;
}): React.JSX.Element {
  const liveSession = useStoreSelector((snapshot) => snapshot.sessionsById.get(sessionId)) ?? session;
  const panelRef = useRef<HTMLDivElement>(null);
  const [activePane, setActivePane] = useState<"agent" | "tools" | "context">(
    initialFocus === "new_from" || initialFocus === "cache" ? "context" : "agent",
  );
  useRunConfigKeyboard(true, panelRef, runConfigStart(initialFocus));
  const recommendedPresets = runConfigPresets(
    liveSession?.provider,
    options,
    liveSession?.provider_version,
    liveSession?.provider_generation_digest,
  );
  const {
    draftOptions,
    draftChanges,
    unsaved,
    discardArmed,
    applying,
    applyError,
    editConfig,
    discardConfig,
    applyConfig,
    closeConfig,
    savedNames,
  } = useRunConfigDraft(sessionId, options, true, onClose, panelRef);
  return (
    <RunConfigurationDialogView
      open
      onClose={closeConfig}
      dead={dead}
      status={status}
      options={options}
      draftOptions={draftOptions}
      optionPresentations={optionPresentations}
      savedNames={savedNames}
      recommendedPresets={recommendedPresets}
      unsaved={unsaved}
      draftChangesCount={draftChanges.length}
      discardArmed={discardArmed}
      applying={applying}
      applyError={applyError}
      activePane={activePane}
      onActivePaneChange={setActivePane}
      panelRef={panelRef}
      onEditConfig={editConfig}
      onApply={(): void => void applyConfig()}
      onDiscard={discardConfig}
      agentHeader={!unsaved ? <ConfigRevertBack sessionId={sessionId} options={options} /> : undefined}
      toolsContent={<SessionToolsSection sessionId={sessionId} heading={false} />}
      contextContent={
        <RunConfigContextBody
          sessionId={sessionId}
          liveSession={liveSession}
          initialFocus={initialFocus}
          onNavigateToDefaults={closeConfig}
        />
      }
    />
  );
}

export interface RunConfigurationDialogViewProps {
  open: boolean;
  onClose: () => void;
  dead: boolean;
  status: Status;
  options: readonly ConfigOption[];
  draftOptions: readonly ConfigOption[];
  optionPresentations: ReadonlyMap<string, ProviderConfigOptionPresentation>;
  savedNames: ReadonlyMap<string, string>;
  recommendedPresets?: ReturnType<typeof runConfigPresets>;
  unsaved: boolean;
  draftChangesCount: number;
  discardArmed?: boolean;
  applying?: boolean;
  applyError?: string;
  activePane?: "agent" | "tools" | "context";
  onActivePaneChange?: (pane: "agent" | "tools" | "context") => void;
  panelRef?: RefObject<HTMLDivElement | null>;
  onEditConfig: (id: string, value: string | boolean) => void;
  onApply: () => void;
  onDiscard: () => void;
  agentHeader?: ReactNode;
  toolsContent: ReactNode;
  contextContent: ReactNode;
}

/** Pure 3-pane Desktop Run Configuration workbench (Agent · Tools · Context). */
export function RunConfigurationDialogView({
  open,
  onClose,
  dead,
  status,
  options,
  draftOptions,
  optionPresentations,
  savedNames,
  recommendedPresets = [],
  unsaved,
  draftChangesCount,
  discardArmed = false,
  applying = false,
  applyError = "",
  activePane: controlledPane,
  onActivePaneChange,
  panelRef,
  onEditConfig,
  onApply,
  onDiscard,
  agentHeader,
  toolsContent,
  contextContent,
}: RunConfigurationDialogViewProps): React.JSX.Element | null {
  const [internalPane, setInternalPane] = useState<"agent" | "tools" | "context">("agent");
  const activePane = controlledPane ?? internalPane;
  const setActivePane = onActivePaneChange ?? setInternalPane;
  const directConfigShortcuts = options.map(optionShortcut).filter(
    (shortcut): shortcut is string => shortcut !== undefined,
  );
  if (!open) return null;
  return (
    <DesktopModal
      open
      onClose={onClose}
      title="Run configuration"
      description={dead
        ? "Changes are saved for your next message once you apply them; the session stays asleep. Tools and linked sessions save as you change them."
        : "Agent changes wait for Apply; Back restores them until your next message. Tools and linked sessions save as you change them."}
      icon={<Tune sx={{ color: "primary.main" }} />}
      fill
      shortcutGroups={runConfigShortcutGroups({
        presets: recommendedPresets.length,
        direct: directConfigShortcuts,
        unsaved,
        discardArmed,
      })}
    >
      <Box
        ref={panelRef}
        data-desktop-shortcut-scope="exclusive"
        data-run-config-panel
        onFocusCapture={(event): void => {
          const pane = event.target instanceof Element
            ? event.target.closest<HTMLElement>("[data-config-pane]")?.dataset.configPane
            : undefined;
          if (pane === "agent" || pane === "tools" || pane === "context") {
            setActivePane(pane);
          }
        }}
        sx={runConfigPanelSx}
      >
        <RunConfigPane
          pane="agent"
          active={activePane === "agent"}
          title="Agent"
          caption="How this agent runs"
          footer={unsaved || applyError
            ? (
              <RunConfigApplyBar
                count={draftChangesCount}
                applying={applying}
                discardArmed={discardArmed}
                error={applyError}
                onApply={onApply}
                onDiscard={onDiscard}
              />
            )
            : undefined}
        >
          {agentHeader}
          {recommendedPresets.length > 0 && (
            <RecommendedPresetControls
              presets={recommendedPresets}
              options={draftOptions}
              onChange={onEditConfig}
            />
          )}
          {draftOptions.map((option) => (
            <ConfigOptionControl
              key={option.id}
              option={option}
              presentation={optionPresentations.get(option.id)}
              savedName={savedNames.get(option.id)}
              onChange={onEditConfig}
              disabled={applying || providerConfigOptionDisabled(
                status,
                optionPresentations.get(option.id),
              )}
            />
          ))}
        </RunConfigPane>
        <RunConfigPane
          pane="tools"
          active={activePane === "tools"}
          title="Tools"
          caption="What this agent may call and remember"
        >
          {toolsContent}
        </RunConfigPane>
        <RunConfigPane
          pane="context"
          active={activePane === "context"}
          title="Context"
          caption="Where the work goes, and what the next message reads"
        >
          {contextContent}
        </RunConfigPane>
        <ScrollEdges />
      </Box>
    </DesktopModal>
  );
}
