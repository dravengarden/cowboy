import { Box } from "@mui/material";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { uiSize } from "../../ui";
import { foldPromptActions } from "./promptFold";
import { PromptChip, type PromptChipSpec, promptKey } from "./PromptChip";

/** Labels, callbacks and enabled paint do not change the measured footprint.
 * The key face, reading, membership and priority can. */
export function promptLayoutSignature(specs: readonly PromptChipSpec[]): string {
  return specs
    .map((s) =>
      JSON.stringify([
        s.id,
        s.reading,
        s.text,
        promptKey(s),
        s.foldRank,
        s.foldBelow,
        !!s.dropdown,
        !!s.opens,
        s.join,
      ]),
    )
    .join("|");
}

const CACHE_SLOT_WIDTH = 20;

/** Measure the actual scaled chrome, including the pinned Send action. */
function measureActions(probe: HTMLElement, specs: readonly PromptChipSpec[], hasCache: boolean) {
  const width = (id: string) =>
    probe.querySelector<HTMLElement>(`[data-prompt-measure="${id}"]`)?.getBoundingClientRect()
      .width ?? 0;
  const scale = width("unit") / 100;
  const actions = specs.map((spec) => ({
    id: spec.id,
    foldRank: spec.foldRank,
    foldBelow: spec.foldBelow === undefined ? undefined : spec.foldBelow * scale,
    width: width(spec.id),
  }));
  if (hasCache)
    actions.push({ id: "cache", width: width("cache"), foldRank: undefined, foldBelow: undefined });
  return actions;
}

function PromptFoldProbe({
  probe,
  specs,
  hasCache,
}: {
  probe: React.RefObject<HTMLDivElement | null>;
  specs: readonly PromptChipSpec[];
  hasCache: boolean;
}) {
  return (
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
      <Box data-prompt-measure="unit" sx={{ width: uiSize(100), flexShrink: 0 }} />
      {hasCache && (
        <Box data-prompt-measure="cache" sx={{ width: uiSize(CACHE_SLOT_WIDTH), flexShrink: 0 }} />
      )}
      {specs.map((spec) => (
        <Box key={spec.id} data-prompt-measure={spec.id} sx={{ display: "inline-flex" }}>
          <PromptChip measure spec={spec} />
        </Box>
      ))}
    </Box>
  );
}

export function PromptFoldRow({
  specs,
  moreRef,
  cacheCue,
  inScope,
  stopInScope,
  renderSend,
  onFolded,
}: {
  specs: readonly PromptChipSpec[];
  moreRef: React.RefObject<HTMLButtonElement | null>;
  cacheCue?: React.ReactNode;
  inScope: boolean;
  onFolded: (folded: readonly string[]) => void;
  stopInScope: boolean;
  renderSend: (spec: PromptChipSpec) => React.ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [folded, setFolded] = useState<string[]>([]);
  const [scrollTogetherWidth, setScrollTogetherWidth] = useState(0);
  const scrollTogether = scrollTogetherWidth > 0;
  const live = useRef({ specs, onFolded, hasCache: Boolean(cacheCue) });
  live.current = { specs, onFolded, hasCache: Boolean(cacheCue) };
  const measure = (): void => {
    if (!bar.current || !probe.current) return;
    const available = bar.current.clientWidth;
    // Do not fold the still-mounted toolbar against a hidden canvas's zero
    // width. ResizeObserver measures it again when Compose is revealed.
    if (available <= 0) return;
    const gap = parseFloat(getComputedStyle(bar.current).columnGap) || 0;
    const measured = measureActions(probe.current, live.current.specs, live.current.hasCache);
    const next = foldPromptActions(measured, available, gap);
    const sendWidth = measured.find((item) => item.id === "send")?.width ?? 0;
    const widestLeft = Math.max(
      0,
      ...measured
        .filter((item) => item.id !== "send" && !next.includes(item.id))
        .map((item) => item.width),
    );
    setScrollTogetherWidth(sendWidth + widestLeft + gap > available + 0.5 ? available : 0);
    setFolded((prev) => (prev.join("|") === next.join("|") ? prev : next));
    live.current.onFolded(next);
  };
  const layoutSignature = promptLayoutSignature(specs);
  useLayoutEffect(measure, [layoutSignature]);
  useLayoutEffect(() => {
    // An unusually narrow/font-heavy pane cannot pin Send and
    // still have a usable left scrollport. Keep the whole row reachable,
    // starting from its delivery edge rather than clipping any control.
    if (scrollTogetherWidth > 0 && bar.current) bar.current.scrollLeft = bar.current.scrollWidth;
  }, [scrollTogetherWidth, layoutSignature, folded]);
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
        overflow: "hidden",
        px: uiSize(6),
        py: uiSize(3),
        boxSizing: "border-box",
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
          gap: uiSize(3),
          overflowX: scrollTogether ? "auto" : undefined,
          scrollbarWidth: "none",
        }}
      >
        {/* A fixed single-row left rail; at exceptional widths the
            mandatory actions remain reachable by horizontal scrolling. */}
        <Box
          sx={{
            display: "flex",
            flex: scrollTogether ? "0 0 auto" : 1,
            minWidth: scrollTogether ? "max-content" : 0,
            alignItems: "center",
            gap: uiSize(3),
            py: uiSize(2),
            overflowX: scrollTogether ? "visible" : "auto",
            overflowY: scrollTogether ? "visible" : "hidden",
            scrollbarWidth: "none",
            "& [data-composer-action='stop']": { ml: "auto" },
          }}
        >
          {specs
            .filter((s) => s.id !== "send" && !folded.includes(s.id))
            .map((spec) => (
              <Fragment key={spec.id}>
                {spec.id === "overflow" && cacheCue && (
                  <Box
                    data-prompt-cache-slot
                    sx={{ display: "flex", width: uiSize(CACHE_SLOT_WIDTH), flexShrink: 0 }}
                  >
                    {cacheCue}
                  </Box>
                )}
                <PromptChip
                  spec={spec}
                  inScope={spec.id === "stop" ? stopInScope : inScope}
                  ref={spec.id === "overflow" ? moreRef : undefined}
                  {...(spec.id === "overflow" && {
                    "aria-haspopup": "menu",
                    "aria-expanded": !!spec.active,
                  })}
                />
              </Fragment>
            ))}
        </Box>
        {send && renderSend(send)}
      </Box>
      <PromptFoldProbe probe={probe} specs={specs} hasCache={Boolean(cacheCue)} />
    </Box>
  );
}
