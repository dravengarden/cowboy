import { Divider } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SessionToolsSection } from "../AgentToolsPanel";
import { ConfigRevertBack } from "../ConfigRevertBack";
import { useConfirmEnter } from "../Kbd";
import type { ConfigOption, SessionMeta, Status } from "../protocol";
import { type ProviderConfigOptionPresentation } from "../providerConfigOptions";
import {
  type RunConfigDraft,
  runConfigDraftChanges,
  runConfigDraftEdit,
  runConfigPresets,
  withRunConfigDraft,
} from "../runConfigPresets";
import { SessionContextSettings } from "../SessionContextSettings";
import { SessionDelegationSection } from "../delegation/SessionDelegationSection";
import { SessionPromptCacheCard } from "../SessionPromptCacheCard";
import type { SessionSettingsFocus } from "../sessionSettingsOpen";
import { setSessionConfigOptions, useDesktopSessionById } from "./useDesktopStoreControllers";
import { useRunConfigKeyboard } from "./runConfigNavigation";
import { currentOptionName } from "./runConfigOptions";

// Run configuration (FOCUS.md "Run configuration"): the full-window
// workbench for how this agent runs, its tools and its context.

/** The short panes (Agent, then Tools) stack in the left column so their
 *  content, not empty pane bottoms, fills its height; Context takes the
 *  right column, where the session tree grows to the window. One column on
 *  a narrow window. Each pane scrolls on its own and the one holding the
 *  cursor is outlined. DOM order (Agent, Tools, Context) is pane order. */
import { RunConfigurationDialogView } from "./RunConfigurationDialogView";
export {
  RunConfigurationDialogView,
  type RunConfigurationDialogViewProps,
} from "./RunConfigurationDialogView";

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
        setApplyError(cause instanceof Error ? cause.message : "Could not apply changes");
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
    configDraft,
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
  const liveSession =
    useDesktopSessionById(sessionId) ?? session;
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
    configDraft,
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
      configDraft={configDraft}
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
      agentHeader={
        !unsaved ? <ConfigRevertBack sessionId={sessionId} options={options} /> : undefined
      }
      toolsContent={
        <>
          <SessionToolsSection sessionId={sessionId} heading={false} />
          <SessionDelegationSection sessionId={sessionId} options={options} divider />
        </>
      }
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
