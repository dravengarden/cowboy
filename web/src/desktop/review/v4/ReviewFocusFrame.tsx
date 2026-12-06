import type { ReactNode } from "react";
import { FocusFrame } from "../../../ui";
import { useDesktopWorkspace } from "../../DesktopWorkspaceController";

export function ReviewFocusFrame({ region, children }: { region: string; children: ReactNode }): React.JSX.Element {
  const { focusedRegion } = useDesktopWorkspace();
  return (
    <FocusFrame focused={focusedRegion === region} sx={{ display: "flex", flex: 1, flexDirection: "column", minHeight: 0, minWidth: 0, height: "100%" }}>
      {children}
    </FocusFrame>
  );
}
