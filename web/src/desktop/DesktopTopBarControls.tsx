import type { SessionMeta } from "../protocol";
import { openAppSettings } from "../appSettings";
import { useShellActions, runShellAction } from "./tiling/useStageResilience";
import { useOptionalStage } from "./tiling/stageContext";
import { writableSession } from "./tiling/stageModel";
import { useDesktopCommandActions, type DesktopCommand } from "./commands/DesktopCommandProvider";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNativeAccountUsage } from "../nativeAccountUsage";
import { lowPriorityInterval } from "../network/bandwidth";
import type { Status } from "../protocol";
import { useProviderCatalog } from "../providerCatalog";
import {
  providerConfigOptionOrder,
  providerConfigOptionPresentations,
  providerConfigOptions,
} from "../providerConfigOptions";
import { ProviderUpdateDialog } from "../ProviderUpdateDialog";
import { sessionProviderUpdate } from "../providerUpdateOffer";
import { SessionReloadDialog } from "../SessionReloadDialog";
import { pendingSessionSettings, requestNewFrom } from "../sessionSettingsOpen";
import { loadUsageSnapshot, useDesktopTopBarStore } from "./useDesktopStoreControllers";
import { useSubscriptionAccounts } from "../subscriptionAccounts";
import { registeredUsageAccounts, sameSessionQuotaInputs } from "../usageAccounts";
import { relativeUpdateTime, usageRefreshing } from "../usageLimits";
import { refreshAllUsage } from "../usageRefresh";
import { modalHandlerShouldSkip } from "./commands/modalGuard";
import { workspaceCommandKey } from "./commands/workspaceCommandKey";
import {
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderSequence,
} from "./commands/workspaceShortcuts";
import { LegacyDesktopTopBarStrip } from "./DesktopTopBarSessionActions";
import { DesktopUsageModal } from "./DesktopTopBarUsage";
import { RunConfigurationDialog } from "./RunConfigurationDialog";
import { useSessionSettingsRequests } from "./useSessionSettingsRequests";

export { usageColumns } from "./DesktopTopBarUsage";

/** Same cadence as the session quota notice (ProviderQuotaStatus). */
const USAGE_POLL_MS = 60_000;

/** The Cockpit owns a single Settings workbench, including usage. Keep the
 * standalone dialog for callers of the legacy, non-headless top bar. */
export function openDesktopUsage(headless: boolean, openLegacy: () => void): void {
  if (headless) openAppSettings({ tab: "info" });
  else openLegacy();
}

function useCockpitTopBarCommands(
  sessionId: string,
  session: SessionMeta | undefined,
  controls: {
    headless: boolean;
    onOpenConfig: () => void;
    onOpenUsage: () => void;
    onOpenUpdate: () => void;
    onOpenReload: () => void;
  },
) {
  const shell = useShellActions();
  const stage = useOptionalStage();
  const shellRef = useRef({ shell, stage, session, controls });
  shellRef.current = { shell, stage, session, controls };
  const topbarCommands = useMemo<DesktopCommand[]>(
    () => [
      {
        id: "topbar.runConfiguration",
        title: "Open Run Configuration",
        group: "Top Bar",
        shortcut: "R",
        // `␣TR` from anywhere; bare `R` while the bar owns focus.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "R"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        when: () =>
          shellRef.current.controls.headless
            ? shellRef.current.session !== undefined
            : document.querySelector("[data-desktop-topbar-action='config']:not(:disabled)") !==
              null,
        run: () =>
          runShellAction(shellRef.current.shell, "␣TR", () =>
            shellRef.current.controls.onOpenConfig(),
          ),
      },
      {
        id: "session.replaceOrFork",
        title: "Replace or Fork Session",
        description: "Switch this session to another agent or fork a new branch",
        group: "Session",
        sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsReplaceOrFork),
        surface: "session",
        when: () => session !== undefined && !session.system,
        run: () => requestNewFrom(sessionId),
      },
      {
        // TF is the session-level shortcut, independent of Prompt focus.
        // The lineage dialog and Sessions menu expose the same operation.
        id: "topbar.replaceOrFork",
        title: "Fork session",
        description: "Open Replace or Fork for the current session",
        group: "Conversation",
        sequence: desktopLeaderSequence("TF"),
        surface: "session",
        leaderAnywhere: true,
        when: () => writableSession(shellRef.current.session),
        run: () => requestNewFrom(sessionId),
      },
      {
        id: "topbar.usage",
        title: "Open Usage Limits",
        group: "Top Bar",
        shortcut: "U",
        // `␣TU` from anywhere; bare `U` while the bar owns focus.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "U"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        run: () =>
          runShellAction(shellRef.current.shell, "␣TU", () =>
            shellRef.current.controls.onOpenUsage(),
          ),
      },
      {
        id: "topbar.reauthenticate",
        title: "Verify Product Session",
        group: "Top Bar",
        shortcut: "A",
        // `␣TA` from anywhere; bare `A` while the bar owns focus.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "A"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        when: () =>
          document.querySelector("[data-desktop-topbar-action='reauth']:not(:disabled)") !== null,
        run: () =>
          runShellAction(shellRef.current.shell, "␣TA", () =>
            document
              .querySelector<HTMLButtonElement>("[data-desktop-topbar-action='reauth']")
              ?.click(),
          ),
      },
      {
        id: "topbar.providerUpdate",
        title: "Update Provider",
        group: "Top Bar",
        shortcut: "N",
        // `␣TN` (new release) from anywhere; bare `N` while the bar owns focus.
        // Not `P`: the bar sits inside the conversation context, where `P` is
        // the Page Index. Present only while a newer compatible release is
        // installed for this session.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "N"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        when: () => sessionProviderUpdate(shellRef.current.session) !== null,
        run: () => shellRef.current.controls.onOpenUpdate(),
      },
      {
        id: "topbar.reload",
        title: "Reload Session Runtime",
        group: "Top Bar",
        shortcut: "L",
        // `␣TL` from anywhere; bare `L` while the bar owns focus.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "L"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        when: () => {
          const stage = shellRef.current.stage;
          if (stage) {
            const sid = stage.focusedTab?.surface.sessionId;
            return !!sid && stage.sessions.has(sid) && !stage.sessions.get(sid)?.system;
          }
          return shellRef.current.controls.headless
            ? shellRef.current.session !== undefined
            : document.querySelector("[data-desktop-topbar-action='reload']:not(:disabled)") !==
                null;
        },
        run: () => {
          const stage = shellRef.current.stage;
          if (stage) stage.reloadPane();
          else shellRef.current.controls.onOpenReload();
        },
      },
    ],
    [sessionId, session?.system, session !== undefined],
  );
  const { register } = useDesktopCommandActions();
  const cockpit = stage !== null;
  useEffect(() => {
    const releases = topbarCommands
      .filter(
        (command) =>
          !cockpit || (command.id !== "topbar.reload" && command.id !== "topbar.reauthenticate"),
      )
      .map(register);
    return () => releases.forEach((release) => release());
  }, [topbarCommands, register, cockpit]);
}

export const DesktopTopBarControls = memo(function DesktopTopBarControls({
  sessionId,
  status,
  headless = false,
}: {
  sessionId: string;
  status: Status;
  headless?: boolean;
}): React.JSX.Element {
  const { rawOptions, session, snapshot, sessions, connected } = useDesktopTopBarStore(
    sessionId,
    sameSessionQuotaInputs,
  );

  const [openSurface, setOpenSurface] = useState<"config" | "usage" | "update" | "reload" | null>(
    null,
  );
  const configOpen = openSurface === "config";
  const { configFocus, openConfig } = useSessionSettingsRequests(sessionId, setOpenSurface);
  const usageOpen = openSurface === "usage";
  const [usagePanel, setUsagePanel] = useState<"usage" | "logs">("usage");
  const usagePanelRef = useRef<HTMLDivElement>(null);
  // The Controller owns usage and its refresh progress; every device reads
  // the same pushed snapshot, so a refresh started anywhere shows here.
  const accounts = useSubscriptionAccounts();
  const native = useNativeAccountUsage(accounts.data?.registry.revision);
  const refreshing =
    usageRefreshing(snapshot) || native.accounts.some((account) => account.refreshing);
  const [clock, setClock] = useState(() => Date.now());
  const reloadTarget = openSurface === "reload" ? (session ?? null) : null;
  const updateTarget = openSurface === "update" ? (session ?? null) : null;
  const dead = status === "exited" || status === "crashed" || status === "interrupted";
  // A session switch closes this session's surfaces, except settings that
  // were requested for the session being opened (Sessions `,`, Continue in
  // new agent). This runs after the listener effect above, so it must honor
  // that request itself or it would close what the request just opened.
  useEffect(() => setOpenSurface(pendingSessionSettings(sessionId) ? "config" : null), [sessionId]);
  const closeSurface = useCallback(() => setOpenSurface(null), []);
  const optionPresentations = useMemo(
    () =>
      providerConfigOptionPresentations(
        session?.provider,
        session?.provider_version,
        session?.provider_generation_digest,
      ),
    [session?.provider, session?.provider_generation_digest, session?.provider_version],
  );
  const options = useMemo(() => {
    return providerConfigOptions(session?.provider, rawOptions).sort((left, right) => {
      const leftIndex = providerConfigOptionOrder(left, optionPresentations.get(left.id));
      const rightIndex = providerConfigOptionOrder(right, optionPresentations.get(right.id));
      if (leftIndex === rightIndex) {
        return left.name.localeCompare(right.name);
      }
      return leftIndex - rightIndex;
    });
  }, [optionPresentations, rawOptions, session?.provider]);
  const loadUsage = useCallback(async (manual: boolean): Promise<void> => {
    await (manual ? refreshAllUsage() : loadUsageSnapshot());
  }, []);
  useEffect(() => {
    void loadUsage(false).catch(() => undefined);
  }, []);
  // Refreshes and their results arrive as Controller broadcasts. This slow
  // read only covers session-derived usage and frames missed while hidden; it
  // reads the collector's cache, which schedules its own due refreshes.
  useEffect(() => {
    const controller = new AbortController();
    const poll = (): void => {
      if (document.visibilityState === "hidden") return;
      void loadUsageSnapshot(controller.signal).catch(() => undefined);
    };
    const stop = lowPriorityInterval(poll, USAGE_POLL_MS);
    document.addEventListener("visibilitychange", poll);
    return (): void => {
      controller.abort();
      stop();
      document.removeEventListener("visibilitychange", poll);
    };
  }, []);
  useEffect(() => {
    if (headless && !usageOpen) return;
    setClock(Date.now());
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return (): void => window.clearInterval(timer);
  }, [headless, usageOpen]);
  useEffect(() => {
    if (!usageOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (modalHandlerShouldSkip(event, usagePanelRef.current)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = workspaceCommandKey(event).toLowerCase();
      if (key === "h" || key === "l") {
        event.preventDefault();
        event.stopPropagation();
        setUsagePanel(key === "h" ? "usage" : "logs");
        return;
      }
      if (key === "j" || key === "k") {
        const panel = usagePanelRef.current;
        if (!panel) return;
        const controls = [
          ...panel.querySelectorAll<HTMLElement>(
            "button:not(:disabled), [role='button']:not([aria-disabled='true'])",
          ),
        ].filter((control) => control.offsetParent !== null);
        if (controls.length === 0) return;
        const activeIndex =
          document.activeElement instanceof HTMLElement
            ? controls.indexOf(document.activeElement)
            : -1;
        const nextIndex =
          activeIndex < 0
            ? key === "j"
              ? 0
              : controls.length - 1
            : Math.min(controls.length - 1, Math.max(0, activeIndex + (key === "j" ? 1 : -1)));
        event.preventDefault();
        event.stopPropagation();
        controls[nextIndex]?.focus();
        return;
      }
      if (key === "u") {
        event.preventDefault();
        event.stopPropagation();
        setUsagePanel("usage");
      } else if (key === "r" && usagePanel === "usage" && !refreshing) {
        event.preventDefault();
        event.stopPropagation();
        void loadUsage(true);
      } else if (key === "s" && usagePanel === "usage") {
        const scheduleButton = document.querySelector<HTMLButtonElement>(
          "[data-desktop-usage-schedule]",
        );
        if (!scheduleButton) return;
        event.preventDefault();
        event.stopPropagation();
        scheduleButton.click();
      }
    };
    globalThis.addEventListener("keydown", onKeyDown, true);
    return (): void => globalThis.removeEventListener("keydown", onKeyDown, true);
  }, [loadUsage, refreshing, usageOpen, usagePanel]);
  // Widget shape, window, label and card order come from the Plugin host
  // usage maps, which the Catalog applies independently of /api/usage. A
  // snapshot that wins that race projected to no widget and, keyed on the
  // snapshot alone, stayed hidden until the next snapshot (never, without a
  // manual refresh). Recompute on every Catalog observation as well.
  const { catalog } = useProviderCatalog();
  const usageAccounts = useMemo(
    () => registeredUsageAccounts(snapshot, accounts.data, sessions, native.accounts),
    [catalog, snapshot, accounts.data, sessions, native.accounts],
  );
  const updatedAgo = relativeUpdateTime(snapshot?.refreshed_at_ms ?? 0, clock);
  const openUsage = useCallback(
    () => openDesktopUsage(headless, () => setOpenSurface("usage")),
    [headless],
  );
  const openUpdate = () => setOpenSurface("update");
  const openReload = () => {
    if (session) setOpenSurface("reload");
  };
  useCockpitTopBarCommands(sessionId, session, {
    headless,
    onOpenConfig: openConfig,
    onOpenUsage: openUsage,
    onOpenUpdate: openUpdate,
    onOpenReload: openReload,
  });
  const cockpit = useOptionalStage();
  return (
    <>
      {!headless && (
        <LegacyDesktopTopBarStrip
          sessionId={sessionId}
          session={session}
          status={status}
          dead={dead}
          options={options}
          connected={connected}
          clock={clock}
          usageAccounts={usageAccounts}
          hasSnapshot={snapshot !== null}
          showTopBarUsage={cockpit === null}
          configOpen={configOpen}
          usageOpen={usageOpen}
          updateOpen={updateTarget !== null}
          reloadOpen={reloadTarget !== null}
          openConfig={openConfig}
          openUsage={openUsage}
          openUpdate={openUpdate}
          openReload={openReload}
        />
      )}
      <RunConfigurationDialog
        open={configOpen}
        onClose={closeSurface}
        sessionId={sessionId}
        session={session}
        status={status}
        dead={dead}
        initialFocus={configFocus}
        options={options}
        optionPresentations={optionPresentations}
      />

      {!headless && usageOpen && (
        <DesktopUsageModal
          updatedAgo={updatedAgo}
          usagePanelRef={usagePanelRef}
          usagePanel={usagePanel}
          setUsagePanel={setUsagePanel}
          refreshing={refreshing}
          loadUsage={loadUsage}
          usageAccounts={usageAccounts}
          hasSnapshot={snapshot !== null}
          accountsData={accounts.data}
          onRefreshNative={(accountId) => native.refresh(accountId)}
          onClose={(): void => setOpenSurface(null)}
        />
      )}

      {reloadTarget !== null && (
        <SessionReloadDialog session={reloadTarget} onClose={(): void => setOpenSurface(null)} />
      )}
      {updateTarget !== null && (
        <ProviderUpdateDialog session={updateTarget} onClose={closeSurface} />
      )}
    </>
  );
});
