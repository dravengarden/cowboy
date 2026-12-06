import {
  AddRounded,
  CodeOutlined,
  DescriptionOutlined,
  FolderOutlined,
  GroupsOutlined,
} from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import {
  ChromeAction,
  ChoiceMenu,
  TabStrip,
  type ChoiceMenuOption,
  type TabStripItem,
  uiSize,
  useUiTokens,
} from "../../ui";
import { ProviderIcon } from "../../ProviderIcon";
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

/** The local T2 working set, with one Agents aggregate instead of a tab for
 * every background worker. Only an explicit pin promotes a child to a tab. */
export function DesktopWorkTabStrip({ pane }: { pane: PaneSlot }) {
  const stage = useDesktopStage();
  const agents = useAgentsGroup();
  const tokens = useUiTokens();
  const current = activeTab(stage.state, pane.id);
  const tabs = pane.tabs.filter(
    (tab) => tab.id !== MAIN_TAB && !tab.id.startsWith(AGENT_TAB_PREFIX),
  );
  const pinned = stage.state.slots.flatMap((slot) =>
    slot.tabs.filter((tab) => tab.id.startsWith(PINNED_AGENT_PREFIX)),
  );
  const unique = [...new Map([...tabs, ...pinned].map((tab) => [tab.id, tab])).values()];
  const items: TabStripItem[] = unique.map((tab) => ({
    id: tab.id,
    label: labelForTab(tab, stage, agents),
    icon: tabIcon(tab.surface.kind),
    closable: true,
    pinned: tab.id.startsWith(PINNED_AGENT_PREFIX),
  }));
  const root = stage.root;
  if (!root) return null;
  return (
    <Stack
      data-cockpit-work-tabs={pane.id}
      direction="row"
      alignItems="center"
      gap={uiSize(4)}
      sx={{
        flexShrink: 0,
        minHeight: uiSize(34),
        minWidth: 0,
        px: uiSize(6),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        overflowX: "auto",
        overflowY: "hidden",
        // Reserve the adaptive strip's active-tab floor plus its +N menu.
        // If the entire work-tab row is tighter, scroll that row rather
        // than clipping a tab's title or its close button inside the strip.
        "& [data-ui-tab-strip='t2']": {
          minWidth: items.length > 1 ? uiSize(194) : items.length ? uiSize(132) : 0,
        },
      }}
    >
      <ChromeAction
        label="Main conversation"
        text="Main"
        icon={
          <ProviderIcon
            provider={root.provider}
            providerVersion={root.provider_version}
            providerDigest={root.provider_generation_digest}
            fontSize="inherit"
          />
        }
        shortcut="␣C"
        active={current?.id === MAIN_TAB}
        inScope={stage.state.focusedPaneId === pane.id}
        onClick={() => stage.showTab(pane.id, mainTab(root.id))}
      />
      <DesktopAgentsGroup paneId={pane.id} />
      {items.length > 0 && (
        <TabStrip
          level="t2"
          items={items}
          activeId={current?.id ?? ""}
          onSelect={(id) => {
            const tab = unique.find((candidate) => candidate.id === id);
            if (tab) stage.showTab(pane.id, tab);
          }}
          onClose={(id) => {
            if (id.startsWith(PINNED_AGENT_PREFIX)) {
              const row = agents.all.find(
                (agent) => agent.key === id.slice(PINNED_AGENT_PREFIX.length),
              );
              if (row) agents.togglePin(pane.id, row);
              else stage.closeTab(pane.id, id);
            } else stage.closeTab(pane.id, id);
          }}
        />
      )}
      <Box sx={{ ml: "auto", flexShrink: 0 }}>
        <WorkTabPicker pane={pane} />
      </Box>
    </Stack>
  );
}
