import {
  AddRounded,
  CodeOutlined,
  DescriptionOutlined,
  FolderOutlined,
  GroupsOutlined,
} from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import { useLayoutEffect, useRef, useState } from "react";
import {
  ChromeAction,
  ChoiceMenu,
  TabStrip,
  Text,
  UI_ICON,
  type ChoiceMenuOption,
  type TabStripItem,
  uiSize,
  useUiTokens,
} from "../../ui";
import { ProviderIcon } from "../../ProviderIcon";
import { GitForkIcon } from "../../GitForkIcon";
import { useBranchRelationCount } from "../../lineage/useLineageBranchStore";
import type { SessionMeta } from "../../protocol";
import { DesktopReaderProjectionToggle } from "../reader/DesktopConversationReader";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import type { PaneSlot, WorkPaneTab } from "../stage/tilingStore";
import {
  AGENT_TAB_PREFIX,
  MAIN_TAB,
  PINNED_AGENT_PREFIX,
  activeTab,
  agentTab,
  childKeyOf,
  mainTab,
  sessionAvailable,
  sessionTab,
} from "./stageModel";
import { useDesktopStage } from "./stageContext";
import { useAgentsGroup } from "./agentsContext";
import { DesktopAgentsGroup } from "./DesktopAgentsGroup";
import { PaneHeaderBadge, PaneHeaderChrome } from "./PaneHeaderChrome";

function labelForTab(
  tab: WorkPaneTab,
  stage: ReturnType<typeof useDesktopStage>,
  agents: ReturnType<typeof useAgentsGroup>,
): string {
  const child = childKeyOf(tab);
  const agent = child && agents.all.find((row) => row.key === child);
  if (agent) return agent.title;
  const surface = tab.surface;
  switch (surface.kind) {
    case "session":
      return stage.sessions.get(surface.sessionId)?.title ?? "Session";
    case "review":
      return "Code";
    case "plan":
      return "Plan";
    case "tasks":
      return "Tasks";
    case "call":
      return "Call";
    case "draft":
      return stage.drafts.find((draft) => draft.id === surface.itemId)?.title ?? "Draft";
    case "artifact":
      return "Artifacts";
    case "doc":
      return surface.itemId.startsWith("message:") ? "Reply" : surface.itemId;
    case "browser":
      return "Browser";
  }
}

function tabIcon(kind: WorkPaneTab["surface"]["kind"]) {
  if (kind === "review") return <CodeOutlined />;
  if (kind === "artifact") return <FolderOutlined />;
  if (kind === "tasks" || kind === "call") return <GroupsOutlined />;
  return <DescriptionOutlined />;
}

function WorkTabPicker({ pane }: { pane: PaneSlot }) {
  const stage = useDesktopStage();
  const agents = useAgentsGroup();
  const root = stage.root;
  if (!root) return null;
  const tabs: WorkPaneTab[] = [
    mainTab(root.id),
    { id: "plan", surface: { kind: "plan", itemId: "plan", sessionId: root.id } },
    { id: "review", surface: { kind: "review", itemId: "code", sessionId: root.id } },
    { id: "artifacts", surface: { kind: "artifact", itemId: "workspace", sessionId: root.id } },
    { id: "tasks:all", surface: { kind: "tasks", itemId: "all", sessionId: root.id } },
    ...agents.rows.map((agent) => agentTab(stage.state, agent.key, agent.surface)),
    ...[...stage.sessions.values()]
      .filter(
        (session) =>
          sessionAvailable(session) &&
          session.id !== root.id &&
          !agents.rows.some((agent) => agent.sessionId === session.id),
      )
      .map((session) => sessionTab(session.id, root.id)),
    ...stage.drafts
      .filter((draft) => draft.kind === "document" && !draft.deleted)
      .map(
        (draft): WorkPaneTab => ({
          id: `draft:${draft.id}`,
          surface: { kind: "draft", sessionId: root.id, itemId: draft.id },
        }),
      ),
  ];
  const options: ChoiceMenuOption<string>[] = tabs.map((tab) => ({
    id: tab.id,
    title: tab.id === MAIN_TAB ? "Main" : labelForTab(tab, stage, agents),
    icon: tabIcon(tab.surface.kind),
  }));
  return (
    <ChoiceMenu
      label="New work tab"
      chord="␣WN"
      triggerIcon={<AddRounded />}
      align="end"
      open={stage.newTabPane === pane.id}
      onOpenChange={(open) => {
        stage.focusPane(pane.id);
        stage.setNewTabPane(open ? pane.id : null);
      }}
      options={options}
      onChange={(id) => {
        const tab = tabs.find((candidate) => candidate.id === id);
        if (tab) stage.showTab(pane.id, tab);
        stage.setNewTabPane(null);
      }}
    />
  );
}

function useWorkStripWidth(scale: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = element.clientWidth / scale;
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [scale]);
  return { ref, width };
}

function SessionReaderChrome({
  pane,
  session,
  compact,
  onOpenBranches,
}: {
  pane: PaneSlot;
  session: SessionMeta;
  compact: boolean;
  onOpenBranches: (sessionId: string) => void;
}) {
  const stage = useDesktopStage();
  const workspace = useDesktopWorkspace();
  const relationCount = useBranchRelationCount(session.id);
  const focused = stage.state.focusedPaneId === pane.id;
  return (
    <>
      <DesktopReaderProjectionToggle
        sessionId={session.id}
        compact={compact}
        inScope={focused && workspace.focusedRegion === "conversation.transcript"}
      />
      {relationCount > 0 && (
        <Box
          data-desktop-branch-switcher
          sx={{ display: "inline-flex", flexShrink: 0 }}
          onClick={(event) => {
            if (event.target === event.currentTarget) onOpenBranches(session.id);
          }}
        >
          <ChromeAction
            label="Branches & lineage"
            text={compact ? undefined : "Branches"}
            icon={<GitForkIcon />}
            shortcut="␣SB"
            inScope={focused}
            onClick={() => onOpenBranches(session.id)}
          />
        </Box>
      )}
    </>
  );
}

function MainWorkTab({
  pane,
  root,
  active,
}: {
  pane: PaneSlot;
  root: SessionMeta;
  active: boolean;
}) {
  const stage = useDesktopStage();
  const tokens = useUiTokens();
  const mark = (
    <ProviderIcon
      provider={root.provider}
      providerVersion={root.provider_version}
      providerDigest={root.provider_generation_digest}
      fontSize="inherit"
    />
  );
  if (root.system)
    return (
      <Stack
        direction="row"
        alignItems="center"
        gap={uiSize(5)}
        sx={{ flex: 1, minWidth: 0, fontSize: UI_ICON.sm }}
      >
        {mark}
        <Text role="caption" truncate>
          {root.title}
        </Text>
      </Stack>
    );
  return (
    <Box
      sx={{
        flexShrink: 0,
        // Main participates in the T2 tab surface, not a second action rail.
        "& [data-ui-chrome-action]": {
          bgcolor: active ? tokens.accent.softBg : "transparent",
          borderColor: active ? tokens.accent.softBorder : "transparent",
          boxShadow: active ? tokens.shadow.control : "none",
          "&:hover": {
            bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
            borderColor: active ? tokens.accent.softBorder : "transparent",
          },
        },
      }}
    >
      <ChromeAction
        label={`Main conversation · ${root.title}`}
        icon={mark}
        shortcut="␣C"
        active={active}
        inScope={stage.state.focusedPaneId === pane.id}
        onClick={() => stage.showTab(pane.id, mainTab(root.id))}
      />
    </Box>
  );
}

function OpenWorkTabs({ pane, tabs }: { pane: PaneSlot; tabs: readonly WorkPaneTab[] }) {
  const stage = useDesktopStage();
  const agents = useAgentsGroup();
  const current = activeTab(stage.state, pane.id);
  const items: TabStripItem[] = tabs.map((tab) => ({
    id: tab.id,
    label: labelForTab(tab, stage, agents),
    icon: tabIcon(tab.surface.kind),
    closable: true,
    pinned: tab.id.startsWith(PINNED_AGENT_PREFIX),
  }));
  if (!items.length) return null;
  return (
    <TabStrip
      level="t2"
      items={items}
      activeId={current?.id ?? ""}
      onSelect={(id) => {
        const tab = tabs.find((candidate) => candidate.id === id);
        if (tab) stage.showTab(pane.id, tab);
      }}
      onClose={(id) => {
        if (id.startsWith(PINNED_AGENT_PREFIX)) {
          const row = agents.all.find(
            (agent) => agent.key === id.slice(PINNED_AGENT_PREFIX.length),
          );
          if (row) {
            agents.togglePin(pane.id, row);
            return;
          }
        }
        stage.closeTab(pane.id, id);
      }}
    />
  );
}

/** One 32px bar owns work tabs, the selected reader's controls, and window
 * actions. The built-in T2 allocator folds artifact tabs before clipping,
 * and tight split panes fold secondary window controls as a whole. */
export function DesktopWorkTabStrip({
  pane,
  onOpenBranches,
}: {
  pane: PaneSlot;
  onOpenBranches: (sessionId: string) => void;
}) {
  const stage = useDesktopStage();
  const tokens = useUiTokens();
  const { ref, width } = useWorkStripWidth(stage.geometry.scale);
  const current = activeTab(stage.state, pane.id);
  const tabs = pane.tabs.filter(
    (tab) => tab.id !== MAIN_TAB && !tab.id.startsWith(AGENT_TAB_PREFIX),
  );
  const pinned = stage.state.slots.flatMap((slot) =>
    slot.tabs.filter((tab) => tab.id.startsWith(PINNED_AGENT_PREFIX)),
  );
  const unique = [...new Map([...tabs, ...pinned].map((tab) => [tab.id, tab])).values()];
  const tabFloor = unique.length > 1 ? 194 : unique.length ? 132 : 0;
  const compact = width - tabFloor < 520;
  const fold = width - tabFloor < 475 ? "all" : width - tabFloor < 640 ? "secondary" : "none";
  const root = stage.root;
  if (!root) return null;
  const surface = current?.surface;
  const reader = surface?.kind === "session" ? stage.sessions.get(surface.sessionId) : undefined;
  return (
    <Stack
      ref={ref}
      data-desktop-pane-header
      data-cockpit-pane-header={pane.id}
      data-cockpit-work-tabs={pane.id}
      direction="row"
      alignItems="center"
      gap={uiSize(compact ? 2 : 4)}
      sx={{
        flexShrink: 0,
        height: uiSize(32),
        boxSizing: "border-box",
        minWidth: 0,
        px: uiSize(compact ? 3 : 6),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        overflowX: "auto",
        overflowY: "hidden",
        scrollbarWidth: "none",
        // Preserve the selected tab's readable floor and +N menu. At the
        // smallest split widths the one row itself can still be scrolled.
        "& [data-ui-tab-strip='t2']": { minWidth: uiSize(tabFloor) },
        ...(compact && {
          // Tight panes keep entire glyph/keycap pairs; reclaim padding
          // before falling back to the horizontal rail.
          "& [data-ui-chrome-action], & [data-ui-choice-menu]": {
            pl: uiSize(3),
            pr: uiSize(2),
            gap: uiSize(2),
            // These controls are already wider than their pointer target.
            // Keep vertical hit slop without stealing the neighboring chip.
            "&::after": { left: 0, right: 0 },
          },
        }),
      }}
    >
      <PaneHeaderBadge pane={pane} />
      <MainWorkTab pane={pane} root={root} active={current?.id === MAIN_TAB} />
      {!root.system && (
        <>
          <DesktopAgentsGroup paneId={pane.id} compact={compact} />
          <OpenWorkTabs pane={pane} tabs={unique} />
        </>
      )}
      <Stack
        direction="row"
        alignItems="center"
        gap={uiSize(compact ? 2 : 4)}
        sx={{ ml: "auto", flexShrink: 0 }}
      >
        {reader && (
          <SessionReaderChrome
            pane={pane}
            session={reader}
            compact={compact}
            onOpenBranches={onOpenBranches}
          />
        )}
        {!root.system && (
          <>
            <WorkTabPicker pane={pane} />
            <PaneHeaderChrome pane={pane} fold={fold} />
          </>
        )}
      </Stack>
    </Stack>
  );
}
