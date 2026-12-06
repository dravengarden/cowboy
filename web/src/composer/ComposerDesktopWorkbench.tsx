import { cssTint, tokenVar } from "../ui/themes/variables";
import { Box } from "@mui/material";
import type React from "react";
import { lazy, Suspense } from "react";
import type { Attachment } from "../attachments";
import type { ScheduleTarget, useComposerSurfaces } from "../composerSurfaces";
import { DelegatedInputsStrip } from "../delegation/DelegatedInputsStrip";
import { DESKTOP_FOCUS_PLAN_SHORTCUT } from "../desktop/commands/workspaceShortcuts";
import { haptic } from "../haptic";
import type { useNetworkActionState } from "../NetworkActionFeedback";
import { AttachmentPreviews, DesktopRegionShortcut } from "../PendingPanel";
import { PlanDock } from "../PlanDock";
import { dismissPromptSuggestion } from "../promptSuggestions";
import type { AvailableCommand, PlanEntry, Status } from "../protocol";
import type { QueuedMessage } from "../store";
import type { SessionContext } from "../sessionContext";
import { SessionContextCue, SessionHandedOffDock } from "../SessionContextCue";
import { setVimMode } from "../vimModeStore";
import type { useComposerFileDrop } from "./composerFileDrop";
import { type ComposerEditorHandle, PlatformComposerEditor } from "./PlatformComposerEditor";

const DesktopPromptWorkbench = lazy(async () => {
  const module = await import("../desktop/DesktopPromptWorkbench");
  return { default: module.DesktopPromptWorkbench };
});

export interface ComposerDesktopWorkbenchProps {
  sessionId: string;
  desktop: boolean;
  column: boolean;
  status: Status;
  paused: boolean;
  busy: boolean;
  starting: boolean;
  preparing: boolean;
  dead: boolean;
  serverConnected: boolean;
  currentTurnAvailable: boolean;
  wrapUpAvailable: boolean;
  currentContextReady: boolean;
  supportsCurrentTurn: boolean;
  queue: QueuedMessage[];
  draftList: QueuedMessage[];
  nextAgentContext: SessionContext | undefined;
  availableCommands: AvailableCommand[];
  handedOff: boolean;
  showPlan: boolean;
  plan: { key: string; entries: PlanEntry[] } | null;
  dismissPlan: () => void;
  deliveryAnchor: HTMLElement | null;
  scheduleTarget: ScheduleTarget | null;
  setScheduleTarget: (target: ScheduleTarget | null) => void;
  editorRef: React.RefObject<ComposerEditorHandle | null>;
  editorAreaRef: React.RefObject<HTMLDivElement | null>;
  queueBtnRef: React.RefObject<HTMLButtonElement | null>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  otherSessions: readonly unknown[];
  surfaces: ReturnType<typeof useComposerSurfaces>;
  sendable: boolean;
  forceable: boolean;
  submitFeedback: ReturnType<typeof useNetworkActionState>;
  attachments: Attachment[];
  compactTrayAttachments: Attachment[];
  removeAttachment: (id: string) => void;
  saveDraft: () => void;
  jumpToFront: () => void;
  openDeliveryPicker: () => boolean;
  requestDelivery: (onSucceeded?: () => void) => void;
  text: string;
  setText: (next: string) => void;
  initialDraftText: React.MutableRefObject<string>;
  autoFocus: boolean;
  vim: boolean;
  addFiles: (files: File[], options?: { preserveFocus?: boolean }) => void;
  fileDrop: ReturnType<typeof useComposerFileDrop>;
  offeredPrompt: string | null;
  messagePlaceholder: string;
}

function buildDesktopNewPromptProps(props: ComposerDesktopWorkbenchProps) {
  const {
    sendable,
    dead,
    queue,
    forceable,
    currentTurnAvailable,
    submitFeedback,
    busy,
    nextAgentContext,
    starting,
    paused,
    serverConnected,
    attachments,
    fileInputRef,
    saveDraft,
    setScheduleTarget,
    jumpToFront,
    openDeliveryPicker,
    requestDelivery,
    editorRef,
    text,
  } = props;
  return {
    sendable,
    canInsert: !dead,
    canJumpFront: queue.length > 0,
    canForce: forceable,
    canCurrentTurn: currentTurnAvailable,
    pending: submitFeedback.pending,
    progress: submitFeedback.progress,
    sendLabel:
      busy || queue.length > 0
        ? ("Send…" as const)
        : nextAgentContext
          ? ("Send & switch" as const)
          : starting || paused || !serverConnected
            ? ("Enqueue" as const)
            : ("Send" as const),
    sendDescription: !serverConnected
      ? "Queue until Cowboy is reachable"
      : busy || queue.length > 0
        ? "Choose delivery timing and queue position"
        : nextAgentContext
          ? "Send message and switch to the selected agent"
          : paused
            ? "Queue until the paused queue is resumed"
            : starting
              ? "Run after the current work finishes"
              : dead
                ? "Send to resume this session"
                : "Send message",
    unavailableReason: attachments.some((attachment) => attachment.pending)
      ? "Wait for attachments to finish preparing"
      : "Write a message or attach a file first",
    onAttach: (): void => fileInputRef.current?.click(),
    onSaveDraft: saveDraft,
    onSchedule: (): void => setScheduleTarget({ id: undefined, initial: null }),
    onJumpFront: jumpToFront,
    onForce: (): void => {
      openDeliveryPicker();
    },
    onCurrentTurn: (): void => {
      openDeliveryPicker();
    },
    onSubmit: (): void => {
      requestDelivery();
    },
    getText: (): string => editorRef.current?.getValue() ?? text,
  };
}

function DesktopWorkbenchCanvas(props: ComposerDesktopWorkbenchProps): React.JSX.Element {
  const {
    fileDrop,
    compactTrayAttachments,
    removeAttachment,
    desktop,
    column,
    editorAreaRef,
    editorRef,
    autoFocus,
    initialDraftText,
    setText,
    sendable,
    queueBtnRef,
    fileInputRef,
    openDeliveryPicker,
    sessionId,
    availableCommands,
    preparing,
    messagePlaceholder,
    vim,
    addFiles,
    offeredPrompt,
  } = props;
  return (
    <Box
      {...fileDrop.handlers}
      sx={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {compactTrayAttachments.length > 0 && (
        <AttachmentPreviews attachments={compactTrayAttachments} onRemove={removeAttachment} />
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e): void => {
          addFiles(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {fileDrop.active && (
        <Box
          data-composer-file-drop="true"
          aria-hidden
          sx={{
            position: "absolute",
            inset: 0,
            zIndex: 5,
            display: "grid",
            placeItems: "center",
            border: 2,
            borderStyle: "dashed",
            borderColor: "primary.main",
            bgcolor: cssTint(tokenVar("accent.solid"), 0.08),
            color: "primary.main",
            typography: "body2",
            fontWeight: 600,
            pointerEvents: "none",
          }}
        >
          Drop files to attach
        </Box>
      )}
      <Box
        ref={editorAreaRef}
        sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}
      >
        <PlatformComposerEditor
          ref={editorRef}
          autoFocus={autoFocus}
          value={initialDraftText.current}
          onChange={setText}
          borderless
          fill={desktop && column}
          flushRightScrollbar={desktop && column}
          endInset={0}
          holdToForce={false}
          onForceHold={(): void => {
            if (!sendable || queueBtnRef.current === null) return;
            haptic();
            openDeliveryPicker();
          }}
          sessionId={sessionId}
          commands={(): AvailableCommand[] => availableCommands}
          placeholder={
            preparing ? "You can start typing while this session prepares…" : messagePlaceholder
          }
          vim={vim}
          onVimMode={setVimMode}
          onPasteFiles={(files): void => addFiles(files, { preserveFocus: true })}
          promptSuggestion={offeredPrompt}
          onPromptSuggestionDismiss={(): void => dismissPromptSuggestion(sessionId)}
        />
      </Box>
    </Box>
  );
}

export function ComposerDesktopWorkbench(props: ComposerDesktopWorkbenchProps): React.JSX.Element {
  const {
    sessionId,
    desktop,
    status,
    paused,
    serverConnected,
    currentTurnAvailable,
    wrapUpAvailable,
    currentContextReady,
    supportsCurrentTurn,
    queue,
    draftList,
    nextAgentContext,
    availableCommands,
    handedOff,
    showPlan,
    plan,
    dismissPlan,
    deliveryAnchor,
    scheduleTarget,
    setScheduleTarget,
    editorRef,
    queueBtnRef,
    otherSessions,
    surfaces,
  } = props;
  return (
    <>
      {desktop && (
        <Suspense fallback={<Box sx={{ flex: 1 }} />}>
          <DesktopPromptWorkbench
            sessionId={sessionId}
            planSlot={
              showPlan && plan ? (
                <Box
                  data-composer-stack-slot="plan"
                  data-desktop-region="prompt.plan"
                  tabIndex={-1}
                >
                  <PlanDock
                    entries={plan.entries}
                    onDismiss={dismissPlan}
                    desktop
                    shortcut={
                      <Suspense fallback={null}>
                        <DesktopRegionShortcut
                          shortcut={DESKTOP_FOCUS_PLAN_SHORTCUT}
                          title="Focus Plan"
                          singleKeycap={DESKTOP_FOCUS_PLAN_SHORTCUT}
                        />
                      </Suspense>
                    }
                  />
                </Box>
              ) : undefined
            }
            status={status}
            paused={paused}
            serverConnected={serverConnected}
            currentTurnAvailable={currentTurnAvailable}
            wrapUpAvailable={wrapUpAvailable}
            contextReady={currentContextReady}
            disallowSteer={!supportsCurrentTurn}
            queue={queue}
            drafts={draftList}
            nextAgentContext={nextAgentContext}
            commands={(): AvailableCommand[] => availableCommands}
            handedOff={handedOff}
            overlayOpen={deliveryAnchor !== null || scheduleTarget !== null}
            newPromptEditorRef={editorRef}
            sendButtonRef={queueBtnRef}
            onMoveDraft={
              otherSessions.length > 0
                ? (id: string): void => surfaces.open({ kind: "move", sourceId: id })
                : undefined
            }
            onScheduleDraft={(id: string): void =>
              setScheduleTarget({
                id,
                initial: draftList.find((d) => d.id === id)?.schedule ?? null,
              })
            }
            onOpenStop={(): void => surfaces.open({ kind: "stop" })}
            beforeCanvas={
              <>
                <DelegatedInputsStrip sessionId={sessionId} desktop />
                <SessionContextCue sessionId={sessionId} desktop={desktop} />
                {handedOff && <SessionHandedOffDock sessionId={sessionId} desktop={desktop} />}
              </>
            }
            newPrompt={buildDesktopNewPromptProps(props)}
            newPromptCanvas={<DesktopWorkbenchCanvas {...props} />}
          />
        </Suspense>
      )}
    </>
  );
}
