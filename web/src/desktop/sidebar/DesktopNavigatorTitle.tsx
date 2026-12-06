import { BoltOutlined, DeleteOutline, FolderOutlined } from "@mui/icons-material";
import { useState } from "react";
import { ChoiceMenu } from "../../ui/workbench/ChoiceMenu";
import { SIDEBAR_VIEWS, type SidebarView } from "./sidebarViews";

/** The title is a pointer-opened choice menu. The Sessions leader remains
 * owned by the workspace command registry, not this menu. */
export function DesktopNavigatorTitle({
  view,
  onViewChange,
}: {
  view: SidebarView;
  onViewChange: (view: SidebarView) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <ChoiceMenu
      label="Navigator"
      appearance="title"
      options={SIDEBAR_VIEWS.map((option) => ({
        ...option,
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
      open={open}
      onOpenChange={setOpen}
    />
  );
}
