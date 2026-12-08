import CallSplitOutlined from "@mui/icons-material/CallSplitOutlined";
import { requestNewFrom } from "./sessionSettingsOpen";
import type { TurnForkPoint } from "./turnForkPoints";
import type { ContextDockAction } from "./ui/primitives/ContextDock";

/** One row-owned action for both the exterior dock and the reader's B
 * command. Replacing/forking remains an explicit confirmation/settings
 * flow; displaying or invoking this action never forks implicitly. */
export function messageForkDockAction(
  originSessionId: string,
  forkPoint: TurnForkPoint,
): ContextDockAction {
  return {
    key: "B",
    label: "Fork from this message",
    caption: `Fork from Turn ${String(forkPoint.turnNumber)}`,
    icon: <CallSplitOutlined />,
    onInvoke: () =>
      requestNewFrom(originSessionId, {
        itemKey: forkPoint.itemKey,
        messageId: forkPoint.messageId,
        beforeSeq: forkPoint.beforeSeq,
        turnNumber: forkPoint.turnNumber,
        promptPreview: forkPoint.promptPreview,
      }),
  };
}
