import {
  GridViewOutlined,
  LockOutlined,
  ViewAgendaOutlined,
  ViewColumnOutlined,
  ViewQuiltOutlined,
  ViewStreamOutlined,
  WindowOutlined,
} from "@mui/icons-material";
import { ChoiceMenu, type ChoiceMenuOption, uiSize } from "../../ui";
import type { TilingPreset } from "../stage/tilingStore";
import { useDesktopStage } from "./stageContext";

const LAYOUTS: readonly ChoiceMenuOption<TilingPreset>[] = [
  { id: "1", title: "Single pane", short: "1", icon: <WindowOutlined /> },
  { id: "1x2", title: "Split left / right", short: "1×2", icon: <ViewColumnOutlined /> },
  { id: "2x1", title: "Split top / bottom", short: "2×1", icon: <ViewStreamOutlined /> },
  { id: "1+2", title: "Master + two stack", short: "1+2", icon: <ViewQuiltOutlined /> },
  { id: "2x2", title: "Quad grid", short: "2×2", icon: <GridViewOutlined /> },
];

export function DesktopLayoutMenu() {
  const stage = useDesktopStage();
  return (
    <ChoiceMenu
      label="Layout"
      chord="␣WL"
      options={LAYOUTS}
      value={stage.state.preset}
      open={stage.menu === "layout"}
      onOpenChange={(open) => stage.setMenu(open ? "layout" : null)}
      onChange={stage.setLayout}
      actions={[
        {
          id: "zen",
          title: "Stage Zen",
          key: "Z",
          chord: "␣UZ",
          icon: <ViewAgendaOutlined />,
          active: stage.state.zenRestore !== null,
        },
      ]}
      onAction={() => {
        stage.setMenu(null);
        stage.toggleZen();
      }}
    />
  );
}

export function DesktopPromptTargetMenu() {
  const stage = useDesktopStage();
  const { prompt } = stage;
  const { pinned, target } = prompt.state;
  // A pinned but no-longer-writable target must stay visible and unlockable.
  if (prompt.targets.length < 2 && !pinned) return null;
  const options: ChoiceMenuOption<string>[] = prompt.targets.map((candidate) => {
    const session = stage.sessions.get(candidate.sessionId);
    return {
      id: candidate.sessionId,
      title:
        candidate.sessionId === stage.root?.id ? "Main" : (session?.title ?? candidate.sessionId),
      detail: `Pane ${candidate.paneId} · ${session?.provider ?? ""}`,
    };
  });
  if (target && !options.some((candidate) => candidate.id === target.sessionId))
    options.push({
      id: target.sessionId,
      title: stage.sessions.get(target.sessionId)?.title ?? "Unavailable target",
      detail: "Not writable",
    });
  return (
    <ChoiceMenu
      label="Prompt target"
      chord="␣WT"
      options={options}
      value={target?.sessionId}
      tone={pinned ? "warning" : "accent"}
      status={pinned ? <LockOutlined sx={{ fontSize: uiSize(13) }} /> : undefined}
      open={stage.menu === "target"}
      onOpenChange={(open) => stage.setMenu(open ? "target" : null)}
      onChange={(id) => {
        const next = prompt.targets.find((candidate) => candidate.sessionId === id);
        if (next) prompt.select(next);
        stage.setMenu(null);
      }}
      actions={[
        {
          id: "pin",
          title: pinned ? "Unlock target" : "Pin target",
          key: "P",
          icon: <LockOutlined />,
          active: pinned,
        },
      ]}
      onAction={() => {
        prompt.togglePin();
        stage.setMenu(null);
      }}
    />
  );
}
