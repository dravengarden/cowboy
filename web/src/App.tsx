import { ConnectionBanner, NativeReleaseUpdatePrompt } from "@cowboy/app-shell";
import { Box, Stack } from "@mui/material";
import type React from "react";
import { Suspense } from "react";
import { flushSync } from "react-dom";
import { AppDialogsHost } from "./app/AppDialogsHost";
import { AppMainPaneBody, AppMobileChromeBackdrop } from "./app/AppMainPaneBody";
import {
    AppDesktopSidebarChrome,
    AppMobileSessionsDrawer,
    AppSidebarHeader,
} from "./app/AppSidebarAndDrawer";
import { AppTopBar } from "./app/AppTopBar";
import {
    DesktopCommandHost,
    markDesktopUpdateSwapping,
} from "./app/AppWorkspacePrimitives";
import {
    createAppSplitterHandlers,
    useAppDesktopTabsAndVisits,
    useAppDialogAndSplitterState,
    useAppDraftAndLayout,
    useAppSessionEffects,
} from "./app/useAppWorkspaceState";
import { StoreSessionList } from "./appSessionChrome";
import { desktopShortcutCaps } from "./desktop/commands/DesktopKeycap";
import { desktopFocusRootSx } from "./desktop/desktopFocusPrimitives";
import { documentNotice } from "./documents/DocumentNotifications";
import { openAppSettings } from "./appSettings";
import { copyDraftToSession } from "./documents/transfer";
import { mobileComposerFocusMotion } from "./mobileComposerPrimitives";
import {
    mobileDrawerRailHitSx,
    mobilePeekRestLayerSx,
    mobilePresentationMovingRootSx,
} from "./mobilePresentationMotion";
import { PriorSendDecisionSheet } from "./PriorSendDecisionSheet";
import { CURRENT_ROW_FILL } from "./SessionList";
import { controlPlaneConnection } from "./controlPlane";
import { canApplyUpdateNow } from "./store";
import type { Mode as ThemeMode } from "./theme";
export { CreateDialog } from "./SessionList";

export function App({
    themeMode,
    onSetThemeMode,
    surface,
    onMobileDrawerOpenChange,
}: {
    themeMode: ThemeMode;
    onSetThemeMode: (m: ThemeMode) => void;
    surface: "desktop" | "touch";
    onMobileDrawerOpenChange?: (open: boolean) => void;
}): React.JSX.Element {
    const layout = useAppDraftAndLayout({ surface, onMobileDrawerOpenChange });
    const ui = useAppDialogAndSplitterState({
        surface,
        mobile: layout.mobile,
        sessionsCollapsed: layout.sessionsCollapsed,
        desktopWorkspace: layout.desktopWorkspace,
        setDrawerOpen: layout.setDrawerOpen,
        drawerOpenRef: layout.drawerOpenRef,
        onMobileDrawerOpenChange,
        settleMobileDrawerRef: layout.settleMobileDrawerRef,
        settingsControllerRef: layout.settingsControllerRef,
    });
    const nav = useAppDesktopTabsAndVisits({
        surface,
        sessions: layout.sessions,
        trashedSessions: layout.trashedSessions,
        sessionsLoaded: layout.sessionsLoaded,
        activeId: layout.activeId,
        pendingCreatedSession: layout.pendingCreatedSession,
        sessionsCollapsed: layout.sessionsCollapsed,
        draftRoute: layout.draftRoute,
        draftLibrary: layout.draftLibrary,
    });
    const sessionFx = useAppSessionEffects({
        surface,
        themeMode,
        mobile: layout.mobile,
        sessions: layout.sessions,
        trashedSessions: layout.trashedSessions,
        sessionsLoaded: layout.sessionsLoaded,
        sessionsSource: layout.sessionsSource,
        active: nav.active,
        pendingCreatedSession: layout.pendingCreatedSession,
        setPendingCreatedSession: layout.setPendingCreatedSession,
        draftRoute: layout.draftRoute,
        draftBeforeLeave: layout.draftBeforeLeave,
        restoredFocusRef: layout.restoredFocusRef,
        goneCheckedRef: layout.goneCheckedRef,
        drawerOpenRef: layout.drawerOpenRef,
        onMobileDrawerOpenChange,
        settleMobileDrawerRef: layout.settleMobileDrawerRef,
        setDrawerOpen: layout.setDrawerOpen,
        setActiveId: layout.setActiveId,
        setExploreComposeIntent: ui.setExploreComposeIntent,
    });
    const { startResize, startColResize } = createAppSplitterHandlers({
        desktopWorkspace: layout.desktopWorkspace,
        sessionsCollapsed: layout.sessionsCollapsed,
        widthRef: ui.widthRef,
        colWidthRef: ui.colWidthRef,
        promptRatioRef: ui.promptRatioRef,
        setResizing: ui.setResizing,
        setSidebarWidth: ui.setSidebarWidth,
        setSessionsCollapseIntent: ui.setSessionsCollapseIntent,
        setColResizing: ui.setColResizing,
        setColWidth: ui.setColWidth,
        setPromptRatio: ui.setPromptRatio,
        setWorkCollapseIntent: ui.setWorkCollapseIntent,
    });

    const { mobile, drawerOpen, sessionsLoaded } = layout;
    const { setPendingRename } = ui;

    const list = (
        <StoreSessionList
            pendingCreatedSession={layout.pendingCreatedSession}
            drafts={layout.draftLibrary.entries}
            onDraftAction={(action) => flushSync(() => layout.setDraftAction(action))}
            onDraftCopy={(id, session) => {
                void (async () => {
                    if (layout.draftRoute.id === id) await layout.draftBeforeLeave.current();
                    await copyDraftToSession(id, session.id, session.title);
                })().catch((error: Error) => documentNotice(error.message));
            }}
            activeId={layout.draftRoute.id ? `draft:${layout.draftRoute.id}` : nav.active?.id ?? null}
            onPick={sessionFx.pick}
            onNew={layout.openNewSession}
            onNewInFolder={(folder): void => {
                ui.newSessionFolderRef.current = folder;
                layout.openNewSession();
            }}
            allowNewSession
            desktopHeaderActions={surface === "desktop" && !layout.sessionsInDrawer && !layout.sessionsCollapsed
                ? ui.sessionsHeaderActions
                : null}
            onClose={layout.mobile
                ? (): void => layout.settleMobileDrawerRef.current?.(false)
                : undefined}
            onOpenSettings={mobile
                ? (): void => openAppSettings({ section: "agent" })
                : undefined}
            onOpenAbout={layout.mobile
                ? (): void => openAppSettings({ tab: "info" })
                : undefined}
            onRequestDelete={ui.requestDelete}
            onRequestInfo={(s): void => ui.setPendingInfo(s)}
            onRequestReload={(s): void => ui.setPendingReload(s)}
            onRequestRename={(s): void => {
                flushSync(() => setPendingRename(s));
            }}
            loaded={sessionsLoaded}
            desktop={surface === "desktop"}
            mobileDrawer={layout.mobile}
            mobileDrawerOpen={layout.mobile && layout.drawerOpen}
            phone={layout.phone}
        />
    );

    const sidebarHeader = (
        <AppSidebarHeader
            surface={surface}
            sessionsCollapsed={layout.sessionsCollapsed}
            active={nav.active}
            desktopWorkspace={layout.desktopWorkspace}
            openSettings={ui.openSettings}
            setSessionsHeaderActions={ui.setSessionsHeaderActions}
        />
    );

    return (
        <Box
            data-desktop-workspace-root={surface === "desktop" ? "true" : undefined}
            sx={{
                display: "flex",
                flexDirection: "column",
                height: "100%",
                minHeight: 0,
                width: "100%",
                overflow: "hidden",
                "&:has([data-detent-sheet='true']) [data-detent-sheet-chrome='true']": {
                    opacity: 0,
                    pointerEvents: "none",
                },
                ...(surface === "desktop" && {
                    borderTop: 1,
                    borderColor: "divider",
                    ...desktopFocusRootSx(CURRENT_ROW_FILL),
                }),
            }}
        >
            <PriorSendDecisionSheet />
            {surface === "desktop" && (
                <>
                    <ConnectionBanner
                        store={controlPlaneConnection}
                        automatic={layout.clientUpdateSettings.mode === "automatic"}
                        countdownSecs={layout.clientUpdateSettings.countdownSecs}
                        kinds={["update"]}
                        canApplyUpdate={canApplyUpdateNow}
                        beforeReload={markDesktopUpdateSwapping}
                        shortcut={desktopShortcutCaps("Mod+R").join(" ")}
                    />
                    <NativeReleaseUpdatePrompt
                        appId="top.thundersparrow.cowboy"
                        manifestUrl="/native-release.json"
                    />
                </>
            )}
            <Box
                ref={layout.mobileShellRef}
                data-mobile-drawer-presented={mobile && drawerOpen ? "true" : undefined}
                sx={{
                    display: "flex",
                    flex: 1,
                    minHeight: 0,
                    width: "100%",
                    position: "relative",
                    overflow: layout.mobile ? "hidden" : "clip",
                    ...mobilePeekRestLayerSx,
                    ...mobilePresentationMovingRootSx("data-mobile-drawer-moving"),
                    ...mobileDrawerRailHitSx,
                }}
            >
                {surface === "desktop" && (
                    <Suspense fallback={null}>
                        <DesktopCommandHost
                            onNewSession={layout.openNewSession}
                            onOpenSettings={(): void => ui.openSettings("settings")}
                            recent={nav.desktopRecent}
                            onOpenRecent={sessionFx.pick}
                            onRenameSession={
                                nav.active && !layout.draftRoute.id
                                    ? (): void => ui.setPendingRename(nav.active)
                                    : undefined
                            }
                            draftOpen={!!layout.draftRoute.id}
                        />
                    </Suspense>
                )}
                <AppMobileSessionsDrawer
                    mobile={layout.mobile}
                    navbarAtBottom={layout.navbarAtBottom}
                    sessionsInDrawer={layout.sessionsInDrawer}
                    drawerOpen={layout.drawerOpen}
                    setDrawerOpen={layout.setDrawerOpen}
                    mobileDrawerRef={layout.mobileDrawerRef}
                    mobileDrawerMaskRef={layout.mobileDrawerMaskRef}
                    list={list}
                />
                <AppDesktopSidebarChrome
                    sessionsInDrawer={layout.sessionsInDrawer}
                    sessionsCollapsed={layout.sessionsCollapsed}
                    collapsedRail={nav.collapsedRail}
                    draftRouteId={layout.draftRoute.id}
                    active={nav.active}
                    pick={sessionFx.pick}
                    openNewSession={layout.openNewSession}
                    openSettings={ui.openSettings}
                    sidebarWidth={ui.sidebarWidth}
                    sessionsCollapseIntent={ui.sessionsCollapseIntent}
                    resizing={ui.resizing}
                    desktopWorkspace={layout.desktopWorkspace}
                    startResize={startResize}
                    sidebarHeader={sidebarHeader}
                    list={list}
                />
                <Stack
                    ref={layout.columnRef}
                    data-mobile-session-surface={mobile ? "true" : undefined}
                    sx={{
                        flex: 1,
                        height: mobile ? "100%" : undefined,
                        minWidth: 0,
                        position: "relative",
                        overflow: "hidden",
                        zIndex: mobile ? 1 : undefined,
                        bgcolor: mobile ? "transparent" : "background.default",
                        // The sliding children own hits. This wrapper stays
                        // full-width; leaving it clickable would swallow
                        // Sessions-row taps through the revealed rail.
                        pointerEvents: mobile ? "none" : undefined,
                        pb: "var(--kb-inset, 0px)",
                        "&:has([data-mobile-focus-composer='true'][data-mobile-keyboard-open='true']:focus-within) [data-mobile-session-nav='true'], &:has([data-answer-keyboard='true']) [data-mobile-session-nav='true']": {
                            minHeight: 0,
                            maxHeight: 0,
                            opacity: 0,
                            transform: "translateY(10px)",
                            pointerEvents: "none",
                            overflow: "hidden",
                            paddingTop: 0,
                            paddingBottom: 0,
                            transition: `max-height ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}, min-height ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}, opacity 90ms ease, transform ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}, padding ${mobileComposerFocusMotion.duration} ${mobileComposerFocusMotion.easing}`,
                        },
                        "&:has([data-mobile-focus-composer='true'][data-mobile-keyboard-open='true']:focus-within) [data-mobile-composer-shell-material='true'], &:has([data-answer-keyboard='true']) [data-mobile-composer-shell-material='true']": {
                            opacity: "0 !important",
                        },
                    }}
                >
                    <Box
                        ref={layout.mobile ? layout.mobileLayerRef : undefined}
                        sx={
                            layout.mobile
                                ? {
                                    flex: 1,
                                    minHeight: 0,
                                    width: "100%",
                                    display: "flex",
                                    flexDirection: "column",
                                    position: "relative",
                                    isolation: "isolate",
                                    bgcolor: "transparent",
                                    pointerEvents: "none",
                                    backfaceVisibility: "hidden",
                                    transformOrigin: "left center",
                                }
                                : { display: "contents" }
                        }
                    >
                        <AppMobileChromeBackdrop
                            mobile={layout.mobile}
                            splitActive={ui.splitActive}
                            navbarAtBottom={layout.navbarAtBottom}
                            draftRouteId={layout.draftRoute.id}
                            drawerOpen={layout.drawerOpen}
                            floatingPanelHeight={layout.floatingPanelHeight}
                            transcriptScrollable={layout.transcriptScrollable}
                            theme={layout.theme}
                            mobileDrawerDimRef={layout.mobileDrawerDimRef}
                            mobileFrostFollowRef={layout.mobileFrostFollowRef}
                            mobileStatusChromeFollowRef={layout.mobileStatusChromeFollowRef}
                            closeSessionsPeek={layout.closeSessionsPeek}
                            settleMobileDrawerRef={layout.settleMobileDrawerRef}
                        />
                        <AppTopBar
                            surface={surface}
                            mobile={layout.mobile}
                            splitActive={ui.splitActive}
                            navbarAtBottom={layout.navbarAtBottom}
                            sessionsInDrawer={layout.sessionsInDrawer}
                            sessionsCollapsed={layout.sessionsCollapsed}
                            drawerOpen={layout.drawerOpen}
                            setDrawerOpen={layout.setDrawerOpen}
                            settleMobileDrawerRef={layout.settleMobileDrawerRef}
                            attachAppBar={layout.attachAppBar}
                            active={nav.active}
                            draftRoute={layout.draftRoute}
                            draftLibrary={layout.draftLibrary}
                            setDraftAction={layout.setDraftAction}
                            sessions={layout.sessions}
                            workspaceItemExists={nav.workspaceItemExists}
                            setPendingRename={ui.setPendingRename}
                            workspaceItemKey={nav.workspaceItemKey}
                            desktopTabItems={nav.desktopTabItems}
                            desktopVisitKeys={nav.desktopVisitKeys}
                            tabOpenedFrom={nav.tabOpenedFrom}
                            pick={sessionFx.pick}
                            exploreState={sessionFx.exploreState}
                            changeTranscriptProjection={sessionFx.changeTranscriptProjection}
                            openCodeTap={ui.openCodeTap}
                        />
                        <AppMainPaneBody
                            mobile={layout.mobile}
                            splitActive={ui.splitActive}
                            navbarAtBottom={layout.navbarAtBottom}
                            sessionsLoaded={layout.sessionsLoaded}
                            sessionsCollapsed={layout.sessionsCollapsed}
                            active={nav.active}
                            draftRouteId={layout.draftRoute.id}
                            draftBeforeLeave={layout.draftBeforeLeave}
                            setDraftAction={layout.setDraftAction}
                            settleMobileDrawerRef={layout.settleMobileDrawerRef}
                            mobilePageRef={layout.mobilePageRef}
                            attachComposer={layout.attachComposer}
                            transcriptScrollable={layout.transcriptScrollable}
                            setTranscriptScrollable={layout.setTranscriptScrollable}
                            exploreState={sessionFx.exploreState}
                            changeTranscriptProjection={sessionFx.changeTranscriptProjection}
                            exploreComposeIntent={ui.exploreComposeIntent}
                            setExploreComposeIntent={ui.setExploreComposeIntent}
                            colWidth={ui.colWidth}
                            colResizing={ui.colResizing}
                            startColResize={startColResize}
                            workCollapseIntent={ui.workCollapseIntent}
                            promptRatio={ui.promptRatio}
                            openNewSession={layout.openNewSession}
                            openSettings={ui.openSettings}
                        />
                    </Box>
                </Stack>
            </Box>
            <AppDialogsHost
                mobile={layout.mobile}
                navbarAtBottom={layout.navbarAtBottom}
                themeMode={themeMode}
                onSetThemeMode={onSetThemeMode}
                draftAction={layout.draftAction}
                setDraftAction={layout.setDraftAction}
                draftBeforeLeave={layout.draftBeforeLeave}
                draftRouteId={layout.draftRoute.id}
                dialogOpen={layout.dialogOpen}
                setDialogOpen={layout.setDialogOpen}
                newSessionFolderRef={ui.newSessionFolderRef}
                setPendingCreatedSession={layout.setPendingCreatedSession}
                setActiveId={layout.setActiveId}
                drawerOpenRef={layout.drawerOpenRef}
                onMobileDrawerOpenChange={onMobileDrawerOpenChange}
                settleMobileDrawerRef={layout.settleMobileDrawerRef}
                setDrawerOpen={layout.setDrawerOpen}
                pick={sessionFx.pick}
                pendingDelete={ui.pendingDelete}
                setPendingDelete={ui.setPendingDelete}
                pendingRename={ui.pendingRename}
                setPendingRename={ui.setPendingRename}
                pendingReload={ui.pendingReload}
                setPendingReload={ui.setPendingReload}
                pendingInfo={ui.pendingInfo}
                setPendingInfo={ui.setPendingInfo}
                settingsControllerRef={layout.settingsControllerRef}
                activeSession={nav.active}
                errorOpen={layout.errorOpen}
                lastError={layout.lastError}
                setShownErrorSeq={layout.setShownErrorSeq}
                providerAuthShortcut={layout.providerAuthShortcut}
                openSettings={ui.openSettings}
            />
        </Box>
    );
}
