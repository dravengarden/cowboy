import {
  Add,
  AddCommentOutlined,
  CreateNewFolderOutlined,
  DescriptionOutlined,
  PublicOutlined,
} from "@mui/icons-material";
import { useState } from "react";
import { ChoiceMenu, type ChoiceMenuOption } from "../../ui/workbench/ChoiceMenu";

export type NavigatorCreateKind = "session" | "draft" | "folder" | "browser";

const OPTIONS: readonly ChoiceMenuOption<NavigatorCreateKind>[] = [
  { id: "session", title: "Session", key: "S", icon: <AddCommentOutlined /> },
  { id: "draft", title: "Draft", key: "D", icon: <DescriptionOutlined /> },
  { id: "folder", title: "Folder", key: "F", icon: <CreateNewFolderOutlined /> },
  { id: "browser", title: "Remote browser", key: "B", icon: <PublicOutlined /> },
];

/** The shell's create controller owns real placement, account and preset
 * selection; the menu only chooses which production creation form to open. */
export function DesktopCreateMenu({
  onCreate,
  browserAvailable = false,
}: {
  onCreate: (kind: NavigatorCreateKind) => void;
  browserAvailable?: boolean;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <ChoiceMenu
      label="Create"
      align="end"
      options={browserAvailable ? OPTIONS : OPTIONS.filter((option) => option.id !== "browser")}
      triggerIcon={<Add />}
      onChange={onCreate}
      chord="␣N"
      open={open}
      onOpenChange={setOpen}
    />
  );
}
