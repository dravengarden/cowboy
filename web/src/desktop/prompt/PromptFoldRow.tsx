import { Box } from "@mui/material";
import { useLayoutEffect, useRef, useState } from "react";
import { uiSize } from "../../ui";
import { foldPromptActions } from "./promptFold";
import { PromptChip, type PromptChipSpec, promptKey } from "./PromptChip";

/** Labels, callbacks and enabled paint do not change the measured footprint.
 * The key face, reading, membership and priority can. */
export function promptLayoutSignature(specs: readonly PromptChipSpec[]): string {
  return specs
    .map((s) => `${s.id}:${s.reading ?? ""}:${promptKey(s) ?? ""}:${s.foldRank ?? ""}:${!!s.dropdown}:${!!s.opens}`)
    .join("|");
}

export function PromptFoldRow({
  specs,
  moreRef,
  inScope,
  stopInScope,
  renderSend,
  onFolded,
}: {
  specs: readonly PromptChipSpec[];
  moreRef: React.RefObject<HTMLButtonElement | null>;
  inScope: boolean;
  onFolded: (folded: readonly string[]) => void;
  stopInScope: boolean;
  renderSend: (spec: PromptChipSpec) => React.ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<string[]>([]);
  const live = useRef({ specs, onFolded });
  live.current = { specs, onFolded };
  const measure = (): void => {
    if (!bar.current || !probe.current) return;
    const gap = parseFloat(getComputedStyle(bar.current).columnGap) || 0;
    const measured = live.current.specs.map((spec) => ({
      id: spec.id,
      foldRank: spec.foldRank,
      width:
        probe.current
          ?.querySelector<HTMLElement>(`[data-prompt-measure="${spec.id}"]`)
          ?.getBoundingClientRect().width ?? 0,
    }));
    const next = foldPromptActions(measured, bar.current.clientWidth, gap);
    setFolded((prev) => (prev.join("|") === next.join("|") ? prev : next));
    live.current.onFolded(next);
  };
  const layoutSignature = promptLayoutSignature(specs);
  useLayoutEffect(measure, [layoutSignature]);
  useLayoutEffect(() => {
    if (!bar.current || !probe.current) return;
    const resize = new ResizeObserver(measure);
    resize.observe(bar.current);
    resize.observe(probe.current);
    return () => resize.disconnect();
  }, []);
  const send = specs.find((spec) => spec.id === "send");
  return (
    <Box
      sx={{
        position: "relative",
        minWidth: 0,
        px: uiSize(8),
        py: uiSize(3),
        // Keep the largest mandatory chip reachable beside pinned Send
        // when the pane is extremely narrow at a large font scale.
        "@container (max-width: 360px)": { px: uiSize(1) },
      }}
    >
      <Box
        ref={bar}
        data-ui-fold-bar="prompt-actions"
        data-ui-folded={folded.join("|")}
        sx={{
          display: "flex",
          minWidth: 0,
          alignItems: "center",
          gap: uiSize(4),
        }}
      >
        {/* The primary Send action never disappears behind the scrolling
            strip when the Prompt is forced below its normal minimum. */}
        <Box
          sx={{
            display: "flex",
            flex: 1,
            minWidth: 0,
            alignItems: "center",
            gap: uiSize(4),
            py: uiSize(2),
            overflowX: "auto",
            overflowY: "hidden",
            scrollbarWidth: "none",
            "& [data-composer-action='stop']": { ml: "auto" },
          }}
        >
          {specs
            .filter((s) => s.id !== "send" && !folded.includes(s.id))
            .map((spec) => (
              <PromptChip
                key={spec.id}
                spec={spec}
                inScope={spec.id === "stop" ? stopInScope : inScope}
                ref={spec.id === "overflow" ? moreRef : undefined}
              />
            ))}
        </Box>
        {send && <Box sx={{ display: "flex", flexShrink: 0 }}>{renderSend(send)}</Box>}
      </Box>
      <Box
        ref={probe}
        inert
        aria-hidden
        data-ui-fold-measurer
        sx={{
          position: "absolute",
          display: "flex",
          top: 0,
          left: 0,
          width: "max-content",
          height: 0,
          overflow: "hidden",
          visibility: "hidden",
          pointerEvents: "none",
        }}
      >
        {specs.map((spec) => (
          <Box key={spec.id} data-prompt-measure={spec.id} sx={{ display: "inline-flex" }}>
            <PromptChip measure spec={spec} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}
