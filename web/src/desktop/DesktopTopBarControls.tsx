import type { SessionMeta } from "../protocol";
import { useShellActions, runShellAction } from "./tiling/useStageResilience";
import { useOptionalStage } from "./tiling/stageContext";
import { useDesktopCommandActions, type DesktopCommand } from "./commands/DesktopCommandProvider";
import { ExpandMore, Tune } from "@mui/icons-material";
import { Box, Button, ButtonBase, Stack, Tooltip, Typography } from "@mui/material";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_ABOUT_VALUES, useAboutPreferences } from "../aboutPreferences";
import { useNativeAccountUsage } from "../nativeAccountUsage";
import { lowPriorityInterval } from "../network/bandwidth";
import type { Status } from "../protocol";
import { useProviderCatalog } from "../providerCatalog";
import {
  providerConfigOptionOrder,
  providerConfigOptionPresentations,
  providerConfigOptions,
} from "../providerConfigOptions";
import { providerName } from "../providerPresentation";
import { ProviderUpdateDialog } from "../ProviderUpdateDialog";
import {
  providerUpdateScheduleText,
  providerUpdateWaitsForTurn,
  sessionProviderUpdate,
} from "../providerUpdateOffer";
import { SessionReloadDialog } from "../SessionReloadDialog";
import { pendingSessionSettings, requestNewFrom } from "../sessionSettingsOpen";
import { loadUsageSnapshot, useDesktopTopBarStore } from "./useDesktopStoreControllers";
import { useSubscriptionAccounts } from "../subscriptionAccounts";
import { desktopSize } from "../surface/desktopSize";
import { SkeletonBlock } from "../ui/primitives/Loading";
import { registeredUsageAccounts, sameSessionQuotaInputs } from "../usageAccounts";
import { relativeUpdateTime, usageRefreshing } from "../usageLimits";
import { refreshAllUsage } from "../usageRefresh";
import { LeaderKeycap } from "./commands/DesktopKeycap";
import { modalHandlerShouldSkip } from "./commands/modalGuard";
import { workspaceCommandKey } from "./commands/workspaceCommandKey";
import {
  DESKTOP_WORKSPACE_KEYS,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderSequence,
} from "./commands/workspaceShortcuts";
import {
  DESKTOP_INSET_RADIUS,
  DESKTOP_TOPBAR_CONTROL_GAP,
  DESKTOP_TOPBAR_CONTROL_GAP_PX,
  DESKTOP_TOPBAR_CONTROL_SIZE,
  desktopEmbeddedControlSx,
} from "./DesktopEmbeddedControl";
import { desktopEmbeddedControlIconSx } from "./DesktopEmbeddedIcon";
import { DesktopTopBarAlerts, DesktopTopBarSessionActions } from "./DesktopTopBarSessionActions";
import {
  DesktopUsageModal,
  topBarWidgetProviders,
  UsageProviderSummary,
  usageSegmentWidth,
} from "./DesktopTopBarUsage";
import { RunConfigurationDialog } from "./RunConfigurationDialog";
import { compactOptionName } from "./runConfigOptions";
import {
  ACTION_ICON_WIDTH_PX,
  type TopBarDensity,
  topBarDensity,
  topBarWidth,
} from "./topBarDensity";
import { useSessionSettingsRequests } from "./useSessionSettingsRequests";

export { usageColumns } from "./DesktopTopBarUsage";


// App.tsx renders only the Top Bar region keycap after this strip.
const TOPBAR_TRAILING_WIDTH_PX = 36;

/** Run configuration budget in 100%-scale px: its floor in the density math,
 *  and the most it may claim from slack before truncating. */
const CONFIG_MIN_WIDTH_PX = 190;
const CONFIG_MAX_WIDTH_PX = 560;

/** The word rides with the keycap at full density and steps aside when the
 *  toolbar is tight. The action keeps its icon, its visible letter, its
 *  tooltip and its Command Palette entry, so nothing becomes unreachable —
 *  unlike the horizontal scroll this replaces, which pushed Clear off-screen. */

/** Same cadence as the session quota notice (ProviderQuotaStatus). */
const USAGE_POLL_MS = 60_000;

function useCockpitTopBarCommands(
  sessionId: string,
  session: SessionMeta | undefined,
  onOpenUsage: () => void,
) {
  const shell = useShellActions();
  const stage = useOptionalStage();
  const shellRef = useRef({ shell, stage, onOpenUsage });
  shellRef.current = { shell, stage, onOpenUsage };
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
          document.querySelector("[data-desktop-topbar-action='config']:not(:disabled)") !== null,
        run: () => runShellAction(shellRef.current.shell, "␣TR", () =>
          document.querySelector<HTMLButtonElement>("[data-desktop-topbar-action='config']")?.click()),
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
        id: "topbar.usage",
        title: "Open Usage Limits",
        group: "Top Bar",
        shortcut: "U",
        // `␣TU` from anywhere; bare `U` while the bar owns focus.
        sequence: [DESKTOP_WORKSPACE_PREFIX, "T", "U"],
        regions: ["topbar.controls"],
        leaderAnywhere: true,
        run: () => runShellAction(shellRef.current.shell, "␣TU", () => shellRef.current.onOpenUsage()),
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
        run: () => runShellAction(shellRef.current.shell, "␣TA", () =>
          document.querySelector<HTMLButtonElement>("[data-desktop-topbar-action='reauth']")?.click()),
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
        when: () =>
          document.querySelector("[data-desktop-topbar-action='update']:not(:disabled)") !== null,
        run: () =>
          document
            .querySelector<HTMLButtonElement>("[data-desktop-topbar-action='update']")
            ?.click(),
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
          return document.querySelector("[data-desktop-topbar-action='reload']:not(:disabled)") !== null;
        },
        run: () => {
          const stage = shellRef.current.stage;
          if (stage) stage.reloadPane();
          else document.querySelector<HTMLButtonElement>("[data-desktop-topbar-action='reload']")?.click();
        },
      },
    ],
    [sessionId, session?.system, session !== undefined],
  );
  const { register } = useDesktopCommandActions();
  const cockpit = stage !== null;
  useEffect(() => {
    const releases = topbarCommands
      .filter((command) => !cockpit || (command.id !== "topbar.reload" && command.id !== "topbar.reauthenticate"))
      .map(register);
    return () => releases.forEach((release) => release());
  }, [topbarCommands, register, cockpit]);
}


export const DesktopTopBarControls = memo(function DesktopTopBarControls({
  sessionId,
  status,
}: {
  sessionId: string;
  status: Status;
}): React.JSX.Element {
  const { rawOptions, session, snapshot, sessions, connected } = useDesktopTopBarStore(sessionId, sameSessionQuotaInputs);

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
  // How much width the toolbar actually has. Measured on the scroller App.tsx
  // owns, because that element is the viewport this strip must fit inside — the
  // strip's own box is `max-content` and would measure its wishes, not its
  // room. Density is derived during render (not stored in state) so a resize
  // repaints once; the ref only carries the previous tier so the hysteresis in
  // topBarDensity() can keep a boundary-width pane from flickering.
  const stripRef = useRef<HTMLDivElement>(null);
  const densityRef = useRef<TopBarDensity>("full");
  const [availableWidth, setAvailableWidth] = useState(0);
  useEffect(() => {
    const scroller = stripRef.current?.closest<HTMLElement>("[data-desktop-topbar-scroller]");
    if (!scroller || typeof ResizeObserver !== "function") return undefined;
    // The width budgets below are in 100%-scale pixels; controls grow with
    // the global font size, so measure the pane in the same unit.
    const measure = (): void => {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setAvailableWidth((scroller.clientWidth * 16) / rootPx);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return (): void => observer.disconnect();
  }, []);
  const reloadTarget = openSurface === "reload" ? (session ?? null) : null;
  const providerUpdate = sessionProviderUpdate(session);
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
  // This surface also owns Cowboy tools. Missing Provider options must never
  // disable the whole settings entry point.
  const configDisabled = session === undefined;
  const configSummary = options.map(compactOptionName).join(" · ");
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
    const timer = window.setInterval(() => setClock(Date.now()), 30_000);
    return (): void => window.clearInterval(timer);
  }, []);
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
  // The strip follows the About layout (Settings → Info → Customize layout).
  const layout = useAboutPreferences(connected);
  const layoutValues = layout.data?.preferences.values ?? DEFAULT_ABOUT_VALUES;
  const widgetProviders = topBarWidgetProviders(usageAccounts, layoutValues);
  const updatedAgo = relativeUpdateTime(snapshot?.refreshed_at_ms ?? 0, clock);
  const openUsage = useCallback((): void => setOpenSurface("usage"), []);
  useCockpitTopBarCommands(sessionId, session, openUsage);
  const cockpit = useOptionalStage();
  // In Desktop Cockpit v4, quota telemetry lives in the bottom status line
  // (`DesktopStageStatus` / `QuotaStrip`), keeping the top bar clear for content.
  const showTopBarUsage = cockpit === null;
  // Lower bound for the complete session-control strip. Provider summaries own
  // their intrinsic compact width, and run configuration / session actions keep
  // their full touch targets. Auto margin restores the spacious, trailing
  // desktop layout whenever the pane can afford it; once the pane is narrower
  // than this strip, the margin collapses and the parent toolbar scrolls instead
  // of compressing controls into one another.
  const usageMinWidth = !showTopBarUsage
    ? 0
    : snapshot === null
      ? 132
      : widgetProviders.reduce((width, { provider }) => width + usageSegmentWidth(provider), 0) +
        44;
  // Compact, Clear and Stop live in the Prompt's delivery row.
  const actionCount = 1 + Number(Boolean(providerUpdate));
  const sessionActionsMinWidth =
    90 + (providerUpdate ? 104 : 0) + actionCount * DESKTOP_TOPBAR_CONTROL_GAP_PX;
  // Same cluster with the words in tooltips. Both numbers feed the density
  // decision, so the strip knows what it would cost BEFORE it collapses.
  const compactActionsMinWidth =
    actionCount * (ACTION_ICON_WIDTH_PX + DESKTOP_TOPBAR_CONTROL_GAP_PX);
  const density = topBarDensity(
    availableWidth,
    {
      config: CONFIG_MIN_WIDTH_PX,
      usage: usageMinWidth,
      actions: sessionActionsMinWidth,
      compactActions: compactActionsMinWidth,
      trailing: TOPBAR_TRAILING_WIDTH_PX,
    },
    densityRef.current,
  );
  densityRef.current = density;
  // The run configuration's budget is a floor, not its size: leftover pane
  // width (in the same 100%-scale units) lets it show the whole summary.
  const configMaxWidth = Math.min(
    CONFIG_MAX_WIDTH_PX,
    CONFIG_MIN_WIDTH_PX +
      Math.max(
        0,
        availableWidth -
          topBarWidth(
            {
              config: CONFIG_MIN_WIDTH_PX,
              usage: usageMinWidth,
              actions: sessionActionsMinWidth,
              compactActions: compactActionsMinWidth,
              trailing: TOPBAR_TRAILING_WIDTH_PX,
            },
            density,
          ),
      ),
  );
  const controlsMinWidth =
    CONFIG_MIN_WIDTH_PX +
    usageMinWidth +
    (density === "full" ? sessionActionsMinWidth : compactActionsMinWidth) +
    2 * DESKTOP_TOPBAR_CONTROL_GAP_PX;
  const updateSchedule =
    providerUpdate && session
      ? providerUpdateScheduleText(providerUpdate, providerUpdateWaitsForTurn(session), clock)
      : null;
  const updateTooltip =
    providerUpdate && session
      ? `${providerName(
          session.provider,
          session.provider_version,
          session.provider_generation_digest,
        )} ${session.provider_version ?? ""} → ${providerUpdate.version}${
          updateSchedule ? ` · ${updateSchedule}` : ""
        }`
      : "";

  return (
    <Stack
      ref={stripRef}
      data-desktop-topbar-controls
      data-desktop-topbar-density={density}
      direction="row"
      alignItems="center"
      // Segments that hug their text leave part of the reserved minimum
      // unused; keep that slack on the title side, not inside the cluster.
      justifyContent="flex-end"
      spacing={DESKTOP_TOPBAR_CONTROL_GAP}
      sx={{
        flex: "0 0 auto",
        // Budgets are 100%-scale px, like availableWidth; scale them back.
        minWidth: desktopSize(controlsMinWidth),
        ml: "auto",
        overflow: "visible",
      }}
    >
      {options.length === 0 && !dead && (status === "starting" || status === "running") ? (
        <SkeletonBlock width={300} sx={{ height: DESKTOP_TOPBAR_CONTROL_SIZE, maxWidth: desktopSize(configMaxWidth) }} />
      ) : (
        <Tooltip title={configSummary || "Run configuration"}>
          <Button
            data-desktop-item="topbar-config"
            data-desktop-focus-default
            data-desktop-topbar-action="config"
            data-desktop-run-config
            size="small"
            color="inherit"
            variant="outlined"
            startIcon={
              <Tune
                sx={{
                  ...desktopEmbeddedControlIconSx(),
                  color: "text.secondary",
                }}
              />
            }
            endIcon={<ExpandMore fontSize="small" />}
            disabled={configDisabled}
            onClick={openConfig}
            sx={{
              ...desktopEmbeddedControlSx({
                open: configOpen,
              }),
              // Hug the full summary, growing into the pane's slack beyond
              // the strip's budget; truncate only past that.
              width: "auto",
              maxWidth: desktopSize(configMaxWidth),
              flexShrink: 0,
              height: DESKTOP_TOPBAR_CONTROL_SIZE,
              px: 1.15,
              justifyContent: "flex-start",
              textTransform: "none",
              minWidth: desktopSize(170),
              color: "text.primary",
              "& .MuiButton-startIcon": { mr: 0.8 },
              "& .MuiButton-endIcon": { ml: "auto" },
            }}
          >
            <Typography
              variant="caption"
              fontWeight={650}
              noWrap
              sx={{ flex: 1, minWidth: 0, textAlign: "left" }}
            >
              {configSummary || "Run configuration"}
            </Typography>
            <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, ml: 0.75 }}>
              <LeaderKeycap
                leaderKey="TR"
                scopeAvailable={!configDisabled}
                {...(configOpen ? { availability: "active" as const } : {})}
              />
            </Box>
          </Button>
        </Tooltip>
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

      {showTopBarUsage && (snapshot === null || widgetProviders.length > 0) && (
        <ButtonBase
          data-desktop-item="topbar-usage"
          data-desktop-topbar-action="usage"
          data-desktop-quota
          onClick={openUsage}
          sx={{
            ...desktopEmbeddedControlSx({
              open: usageOpen,
            }),
            height: DESKTOP_TOPBAR_CONTROL_SIZE,
            px: 0.75,
            gap: 0.65,
            flexShrink: 0,
          }}
        >
          {widgetProviders.length > 0 ? (
            <Stack
              direction="row"
              alignItems="stretch"
              sx={{
                borderRadius: `${DESKTOP_INSET_RADIUS}px`,
                bgcolor: "action.hover",
                overflow: "hidden",
              }}
            >
              {widgetProviders.map(({ account, provider }, index) => (
                <UsageProviderSummary
                  key={account.id}
                  account={account}
                  provider={provider}
                  refreshing={account.native?.refreshing ?? false}
                  first={index === 0}
                  now={clock}
                />
              ))}
            </Stack>
          ) : (
            <Typography variant="caption" color="text.secondary">
              Loading usage…
            </Typography>
          )}
          <Box component="span" sx={{ display: "inline-flex", flexShrink: 0 }}>
            <LeaderKeycap
              leaderKey="TU"
              {...(usageOpen ? { availability: "active" as const } : {})}
            />
          </Box>
        </ButtonBase>
      )}

      {usageOpen && (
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

      <DesktopTopBarAlerts />

      <DesktopTopBarSessionActions
        sessionId={sessionId}
        session={session}
        providerUpdate={providerUpdate}
        updateTooltip={updateTooltip}
        updateOpen={updateTarget !== null}
        reloadOpen={reloadTarget !== null}
        showReload={cockpit === null}
        density={density}
        onOpenUpdate={(): void => setOpenSurface("update")}
        onOpenReload={(): void => {
          if (session) setOpenSurface("reload");
        }}
      />

      {reloadTarget !== null && (
        <SessionReloadDialog session={reloadTarget} onClose={(): void => setOpenSurface(null)} />
      )}
      {updateTarget !== null && (
        <ProviderUpdateDialog session={updateTarget} onClose={closeSurface} />
      )}
    </Stack>
  );
});
