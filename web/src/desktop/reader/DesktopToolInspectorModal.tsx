import type { ComponentProps } from "react";
import { ToolDetailsBrowser } from "../../ToolDetailsBrowser";

export function DesktopToolInspectorModal(
  props: Omit<ComponentProps<typeof ToolDetailsBrowser>, "desktop">,
) {
  return <ToolDetailsBrowser {...props} desktop />;
}
