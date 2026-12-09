import { usePinnedDocRoute } from "../pinnedDocs/navigation";
import { usePinnedDocLibrary, usePinnedDocLibraryReady } from "../pinnedDocs/library";
import { liveSidebarDocs, pinnedDocId, pinnedDocKey } from "../pinnedDocs/model";
import type { SessionPinnedDoc } from "../api/pinnedDocsApi";
import { DescriptionOutlined } from "@mui/icons-material";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { DesktopTabItem } from "../desktop/DesktopTabStrip";
import { desktopRecentItems, recordDesktopVisit, useDesktopVisits } from "../desktop/sessionVisits";
import { sessionsRailGroups } from "../desktop/sessionsRailGroups";
import {
  pruneDesktopTabs,
  updateDesktopTabs,
  useDesktopTabs,
  withDesktopTab,
} from "../desktop/workspaceTabs";
import type { useDraftRoute } from "../documents/navigation";
import type { useDraftLibrary } from "../documents/store";
import type { SessionMeta } from "../protocol";
import { ProviderIcon } from "../ProviderIcon";
import { NO_COLLAPSED_FOLDERS } from "../SessionList";
import { resolveActiveSession } from "../sessionSelection";
import { SessionRailStatus } from "../SessionRowTitle";
import { buildSessionTree, displayedSessionOrder } from "../sessionTree";
import { useAppRailFolderSlice } from "./useAppChromeStore";
import { liveDrafts } from "../trashModel";

function buildDesktopTabItems(
  surface: "desktop" | "touch",
  tabs: ReturnType<typeof useDesktopTabs>["tabs"],
  draftEntries: ReturnType<typeof useDraftLibrary>["entries"],
  sessionsForView: SessionMeta[],
  docs: readonly SessionPinnedDoc[],
  currentKey: string | null,
): DesktopTabItem[] {
  if (surface !== "desktop") return [];
  return tabs.flatMap((tab): DesktopTabItem[] => {
    const docId = pinnedDocId(tab.key);
    if (docId) {
      const doc = docs.find((entry) => entry.id === docId);
      return doc || tab.key === currentKey ? [{ ...tab, kind: "pinned_doc", title: doc?.title ?? "Pinned document", leading: <DescriptionOutlined data-desktop-tab-icon /> }] : [];
    }
    if (tab.key.startsWith("draft:")) {
      const id = tab.key.slice(6);
      const draft = draftEntries.find(
        (entry) => entry.kind === "document" && !entry.deleted && entry.id === id,
      );
      if (!draft) return [];
      return [
        {
          ...tab,
          kind: "draft",
          title: draft.title || "Untitled draft",
          leading: <DescriptionOutlined data-desktop-tab-icon />,
        },
      ];
    }
    const session = sessionsForView.find((candidate) => candidate.id === tab.key);
    if (!session) return [];
    return [
      {
        ...tab,
        kind: "session",
        title: session.title.startsWith(`${session.provider} · `)
          ? session.title.slice(session.provider.length + 3)
          : session.title,
        leading: (
          <>
            <SessionRailStatus session={session} />
            <ProviderIcon
              provider={session.provider}
              providerVersion={session.provider_version}
              providerDigest={session.provider_generation_digest}
              fontSize="small"
              data-desktop-tab-icon
            />
          </>
        ),
      },
    ];
  });
}

export function useAppDesktopTabsAndVisits(args: {
  surface: "desktop" | "touch";
  sessions: SessionMeta[];
  trashedSessions: SessionMeta[];
  sessionsLoaded: boolean;
  activeId: string | null;
  pendingCreatedSession: SessionMeta | null;
  sessionsCollapsed: boolean;
  draftRoute: ReturnType<typeof useDraftRoute>;
  draftLibrary: ReturnType<typeof useDraftLibrary>;
}) {
  const {
    surface,
    sessions,
    trashedSessions,
    sessionsLoaded,
    activeId,
    pendingCreatedSession,
    sessionsCollapsed,
    draftRoute,
    draftLibrary,
  } = args;
  const sessionsForView =
    pendingCreatedSession && !sessions.some((session) => session.id === pendingCreatedSession.id)
      ? [pendingCreatedSession, ...sessions]
      : sessions;
  // The collapsed Sessions rail shows the folder structure (fully expanded,
  // independent of this device's folds).
  const { railFolders, railTrashFolders, workspaceOrder } = useAppRailFolderSlice();
  const libraryDocs = usePinnedDocLibrary();
  const pinsLoaded = usePinnedDocLibraryReady();
  const docs = useMemo(() => liveSidebarDocs(libraryDocs, railTrashFolders), [libraryDocs, railTrashFolders]);
  const docRoute = usePinnedDocRoute();
  const standaloneDoc = surface === "desktop" ? docRoute : null;
  const tabDocs = useMemo(() => standaloneDoc ? libraryDocs.filter((doc) => docs.includes(doc) || doc.id === standaloneDoc) : docs, [docs, standaloneDoc, libraryDocs]);
  const collapsedRail = useMemo(() => {
    if (!sessionsCollapsed) return { groups: [] };
    const ordered = displayedSessionOrder(sessionsForView);
    const rows = buildSessionTree(
      ordered,
      railFolders,
      NO_COLLAPSED_FOLDERS,
      liveDrafts(draftLibrary.entries, railTrashFolders),
      workspaceOrder,
      undefined,
      docs,
    ).rows;
    return {
      groups: sessionsRailGroups(rows, standaloneDoc ? pinnedDocKey(standaloneDoc) : draftRoute.id ? `draft:${draftRoute.id}` : activeId),
    };
  }, [
    activeId,
    railFolders,
    railTrashFolders,
    sessionsCollapsed,
    sessionsForView,
    draftLibrary.entries,
    draftRoute.id,
    workspaceOrder, docs, standaloneDoc,
  ]);
  const active = draftRoute.active || standaloneDoc
    ? null
    : resolveActiveSession(sessions, activeId, pendingCreatedSession, trashedSessions);
  // Desktop jump list (`␣⇥` previous, `␣O` Recent): every opened Session or
  // Draft, newest first, kept per device.
  const workspaceItemKey = standaloneDoc ? pinnedDocKey(standaloneDoc) : draftRoute.id ? `draft:${draftRoute.id}` : (active?.id ?? null);
  useEffect(() => {
    if (surface === "desktop" && workspaceItemKey) recordDesktopVisit(workspaceItemKey);
  }, [surface, workspaceItemKey]);
  const desktopVisits = useDesktopVisits();
  const desktopRecent = useMemo(
    () =>
      surface === "desktop"
        ? desktopRecentItems(desktopVisits, workspaceItemKey, sessionsForView, draftLibrary.entries, undefined, docs)
        : [],
    [desktopVisits, draftLibrary.entries, sessionsForView, surface, workspaceItemKey, docs],
  );
  // Desktop tabs (desktop/workspaceTabs.ts): the item on screen always has
  // one, opened right of the tab it was reached from.
  const desktopTabState = useDesktopTabs();
  const tabOpenedFrom = useRef<string | null>(null);
  useEffect(() => {
    if (surface !== "desktop" || !workspaceItemKey) return;
    const from = tabOpenedFrom.current;
    tabOpenedFrom.current = workspaceItemKey;
    updateDesktopTabs((state) => withDesktopTab(state, workspaceItemKey, from));
  }, [surface, workspaceItemKey]);
  const workspaceItemExists = useCallback(
    (key: string): boolean =>
      pinnedDocId(key) ? !pinsLoaded || tabDocs.some((doc) => doc.id === pinnedDocId(key)) : key.startsWith("draft:")
        ? draftLibrary.entries.some(
            (entry) =>
              entry.id === key.slice("draft:".length) &&
              entry.kind === "document" &&
              !entry.deleted,
          )
        : sessionsForView.some((session) => session.id === key),
    [draftLibrary.entries, sessionsForView, tabDocs, pinsLoaded],
  );
  useEffect(() => {
    // Only a complete, current picture may drop a tab as deleted.
    if (surface !== "desktop" || !sessionsLoaded || !draftLibrary.loaded || draftLibrary.error)
      return;
    updateDesktopTabs((state) =>
      pruneDesktopTabs(state, (key) => key === workspaceItemKey || workspaceItemExists(key)),
    );
  }, [
    surface,
    sessionsLoaded,
    draftLibrary.loaded,
    draftLibrary.error,
    workspaceItemExists,
    workspaceItemKey,
  ]);
  const desktopTabItems = useMemo(
    (): DesktopTabItem[] =>
      buildDesktopTabItems(surface, desktopTabState.tabs, draftLibrary.entries, sessionsForView, tabDocs, workspaceItemKey),
    [desktopTabState.tabs, draftLibrary.entries, sessionsForView, surface, tabDocs, workspaceItemKey],
  );
  const desktopVisitKeys = useMemo(() => desktopVisits.map((visit) => visit.key), [desktopVisits]);
  // The boot overlay is showing a picture of the last screen; hand over as
  return {
    sessionsForView,
    collapsedRail,
    active,
    workspaceItemKey,
    desktopRecent,
    workspaceItemExists,
    desktopTabItems,
    desktopVisitKeys,
    tabOpenedFrom,
  };
}
