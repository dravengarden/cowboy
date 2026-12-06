import { CacheImpactMark } from "../ui/workbench/CacheImpact";
import { Divider, Stack, Typography } from "@mui/material";
import { useRef, useState } from "react";
import { SessionToolsSection } from "../AgentToolsPanel";
import { ConfigRevertBack } from "../ConfigRevertBack";

import type { ConfigOption, SessionMeta, Status } from "../protocol";
import { type ProviderConfigOptionPresentation } from "../providerConfigOptions";
import { runConfigPresets } from "../runConfigPresets";
import { SessionContextSettings } from "../SessionContextSettings";
import { SessionPromptCacheCard } from "../SessionPromptCacheCard";
import type { SessionSettingsFocus } from "../sessionSettingsOpen";
import { useDesktopSessionById } from "./useDesktopStoreControllers";
import { useRunConfigKeyboard } from "./runConfigNavigation";
import { useRunConfigDraft } from "./runConfig/useRunConfigDraft";
import { DesktopDelegatedQuestions, useDesktopDelegatedQuestionCount } from "./attention";
import { SessionAccountDetails } from "../SessionAccountDetails";
import { RunConfigCacheConfirm } from "./runConfig/RunConfigCacheConfirm";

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
  active,
}: {
  sessionId: string;
  liveSession: SessionMeta | undefined;
  initialFocus: SessionSettingsFocus;
  onNavigateToDefaults: () => void;
  active: boolean;
}): React.JSX.Element {
  return (
    <>
      <div data-desktop-keys="own" data-run-config-questions>
        <DesktopDelegatedQuestions sessionId={sessionId} active={active} />
      </div>
      {initialFocus === "cache" && (
        <>
          <SessionPromptCacheCard
            sessionId={sessionId}
            onNavigateToDefaults={onNavigateToDefaults}
          />
          {liveSession && <Divider sx={{ my: 1.5 }} />}
        </>
      )}
      {liveSession && (
        <>
          {" "}
          <Stack direction="row" alignItems="center" spacing={0.5}>
            <Typography variant="caption">Linked context and agent placement</Typography>
            <CacheImpactMark />
          </Stack>
          <SessionContextSettings session={liveSession} inlineLinks />
        </>
      )}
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
  const liveSession = useDesktopSessionById(sessionId) ?? session;
  const questions = useDesktopDelegatedQuestionCount(sessionId);
  const [startFocus] = useState<SessionSettingsFocus | "questions">(
    questions > 0 && initialFocus === "agent" ? "questions" : initialFocus,
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const [activePane, setActivePane] = useState<"agent" | "tools" | "context">(
    startFocus === "new_from" || startFocus === "cache" || startFocus === "questions"
      ? "context"
      : "agent",
  );
  useRunConfigKeyboard(
    true,
    panelRef,
    startFocus === "questions" ? "questions" : runConfigStart(startFocus),
  );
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
    confirming,
    setConfirming,
    changes,
    cache,
    requestApply,
    fork,
  } = useRunConfigDraft(
    sessionId,
    options,
    true,
    onClose,
    panelRef,
    liveSession,
    optionPresentations,
  );
  return (
    <>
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
        onApply={requestApply}
        onDiscard={discardConfig}
        agentHeader={
          <>
            {" "}
            {liveSession && <SessionAccountDetails session={liveSession} />}{" "}
            {!unsaved && <ConfigRevertBack sessionId={sessionId} options={options} />}{" "}
          </>
        }
        toolsContent={
          <>
            <Stack direction="row" alignItems="center" spacing={0.5}>
              <Typography variant="caption">Session tools</Typography>
              <CacheImpactMark />
            </Stack>
            <SessionToolsSection sessionId={sessionId} heading={false} />
          </>
        }
        contextContent={
          <RunConfigContextBody
            sessionId={sessionId}
            liveSession={liveSession}
            initialFocus={initialFocus}
            active={activePane === "context"}
            onNavigateToDefaults={closeConfig}
          />
        }
      />
      {confirming && (
        <RunConfigCacheConfirm
          changes={changes}
          cache={cache}
          sessionLabel={liveSession?.title || sessionId}
          onApply={() => void applyConfig()}
          onCancel={() => setConfirming(false)}
          onFork={fork.available ? fork.run : undefined}
        />
      )}
    </>
  );
}
