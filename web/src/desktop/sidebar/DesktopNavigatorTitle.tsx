import { BoltOutlined, DeleteOutline, FolderOutlined } from "@mui/icons-material";
import { type ReactNode, useState } from "react";
import { ChoiceMenu } from "../../ui/workbench/ChoiceMenu";
import { SIDEBAR_VIEWS, type SidebarView } from "./sidebarViews";

/** The title is a pointer-opened choice menu. The Sessions leader remains
 * owned by the workspace command registry, not this menu. */
export function DesktopNavigatorTitle({
  view,
  onViewChange,
  fold,
}: {
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
  fold?: { label: string; icon: ReactNode; run: () => void } | undefined;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <ChoiceMenu
      label="Navigator"
      appearance="title"
      align="start"
      options={SIDEBAR_VIEWS.map((option) => ({
        ...option,
        short: option.id === "workspace" ? "Workspaces" : option.title,
        icon:
          option.id === "workspace" ? (
            <FolderOutlined />
          ) : option.id === "automations" ? (
            <BoltOutlined />
          ) : (
            <DeleteOutline />
          ),
      }))}
      value={view}
      onChange={onViewChange}
      chord="␣S"
      actions={
        fold ? [{ id: "fold", title: fold.label, icon: fold.icon, key: "Z", chord: "␣SZ" }] : []
      }
      onAction={() => fold?.run()}
      open={open}
      onOpenChange={setOpen}
    />
  );
}
