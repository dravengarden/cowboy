import { useLayoutEffect, useRef, useState } from "react";
import {
  exclusiveLayerOpen,
  isEditableTarget,
  regionClaimsKey,
} from "../commands/desktopKeyOwnership";
import { ATTENTION_PATHS } from "./approvalKeys";
import type { DesktopAttentionController } from "./useDesktopAttentionController";
import { type ApprovalBinding, useApprovalCommands } from "./useApprovalCommands";

export function useAttentionBannerCommands(controller: DesktopAttentionController) {
  const current = controller.partition.currentBanner;
  const bindings: ApprovalBinding[] = [];
  if (current) {
    bindings.push(
      {
        id: "approval.go",
        title: `Go to ${current.owner.sessionLabel}`,
        path: ATTENTION_PATHS.go,
        available: true,
        run: () => controller.go(),
      },
      {
        id: "approval.snooze",
        title: "Snooze request for 10 minutes",
        path: ATTENTION_PATHS.snooze,
        available: true,
        run: controller.snooze,
      },
      {
        id: "approval.more",
        title: "More for this request",
        path: ATTENTION_PATHS.more,
        available: true,
        run: () => controller.setMoreOpen(true),
      },
    );
    if (controller.partition.banner.length > 1)
      bindings.push(
        {
          id: "approval.next",
          title: "Next waiting elsewhere",
          path: ATTENTION_PATHS.next,
          available: true,
          run: () => controller.cycle(1),
        },
        {
          id: "approval.previous",
          title: "Previous waiting elsewhere",
          path: ATTENTION_PATHS.previous,
          available: true,
          run: () => controller.cycle(-1),
        },
      );
  }
  const live = useApprovalCommands(current?.key ?? "", bindings, current !== null);
  // Escape first disarms an armed leader via the hub. At rest Peek can
  // collapse, but a field/widget claiming Esc or a covering modal owns it.
  useApprovalCommands(
    current?.key ?? "",
    controller.partition.peek
      ? [
          {
            id: "approval.closePeek",
            title: "Collapse attention Peek",
            shortcut: "Escape",
            available: true,
            allowInEditor: false,
            run: () => {
              const focus = document.activeElement;
              if (
                !exclusiveLayerOpen() &&
                !isEditableTarget(focus) &&
                !regionClaimsKey(focus, "Esc")
              )
                controller.closePeek();
            },
          },
        ]
      : [],
    controller.partition.peek,
  );
  return live;
}

export function useBannerFold() {
  const ref = useRef<HTMLDivElement>(null);
  const [fold, setFold] = useState(0);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rootSize =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 10.4;
      const width = (root.clientWidth * 10.4) / rootSize;
      setFold([640, 560, 480].filter((limit) => width < limit).length);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    const scale = new MutationObserver(measure);
    scale.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-font-scale"],
    });
    return () => {
      observer.disconnect();
      scale.disconnect();
    };
  }, []);
  return { ref, fold };
}
