// A slot for the page's single live HTML frame (docs/widget-html.md §8.1):
// the inline row, the Desktop panel and the immersive modal each render one.
// The frame itself is not React's: the stage store (htmlStageStore.ts) owns
// it and moves it between slots, so its document survives the move. The
// View draws the slot and the stage's state over it (starting, stopped).

import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useTheme } from "@mui/material/styles";
import { currentAppIcon } from "../../appIcons";
import { appearancePalette } from "../../appearanceThemes";
import type { HtmlScheme } from "./hostStyles";
import { Box, Button, Typography } from "@mui/material";
import RefreshRounded from "@mui/icons-material/RefreshRounded";
import { useServices } from "../../services/context";
import type { HtmlStagePlacement } from "./htmlStageModel";
import type { HtmlStageStatus } from "./htmlStageStore";

export interface HtmlGuestFrameViewProps {
  /** Where the store places the frame element. */
  slotRef: React.Ref<HTMLDivElement>;
  /** The frame scheme's background, painted under the document. */
  background: string;
  status: HtmlStageStatus;
  /** Why the document stopped, or a notice about its last restart. */
  message: string | null;
  onReload?: (() => void) | undefined;
}

/**
 * The box a sandboxed HTML widget document is shown in, with its starting
 * and stopped states drawn over it.
 * @ux-role view
 * @ux-usage Inside the HTML poster (Run) and the HTML stage.
 * @ux-status experimental
 */
export function HtmlGuestFrameView({
  slotRef,
  background,
  status,
  message,
  onReload,
}: HtmlGuestFrameViewProps): React.JSX.Element {
  return (
    <Box
      data-html-guest-frame={status}
      sx={{
        position: "relative",
        width: "100%",
        height: "100%",
        overflow: "hidden",
        bgcolor: background,
      }}
    >
      <Box ref={slotRef} data-html-frame-slot="" sx={{ position: "absolute", inset: 0 }} />
      {status === "loading" ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ position: "absolute", left: 12, top: 10 }}
        >
          Starting…
        </Typography>
      ) : null}
      {status === "stopped" ? (
        <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", p: 2 }}>
          <Box sx={{ display: "grid", gap: 1.25, justifyItems: "center", maxWidth: 420 }}>
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
              {message ?? "The document stopped."}
            </Typography>
            {onReload ? (
              <Button
                size="small"
                variant="outlined"
                color="inherit"
                startIcon={<RefreshRounded />}
                onClick={onReload}
                sx={{ textTransform: "none" }}
              >
                Reload
              </Button>
            ) : null}
          </Box>
        </Box>
      ) : null}
    </Box>
  );
}

/** The frame scheme's background, for the slot under the document. */
export function useFrameBackground(scheme: HtmlScheme): string {
  const theme = useTheme();
  return useMemo(
    () =>
      theme.palette.mode === scheme
        ? theme.palette.background.default
        : appearancePalette(currentAppIcon(), scheme === "dark").background.default,
    [theme, scheme],
  );
}

/**
 * The stage's slot at `placement`: attaches to the page's stage store,
 * reports its size and whether it is in view (§10).
 * @ux-role container
 * @ux-usage The inline row, the panel and the immersive stage; scenes inject a
 * stage store through `ServicesProvider`.
 * @ux-status experimental
 */
export function HtmlGuestFrame({
  placement,
  background,
}: {
  placement: HtmlStagePlacement;
  background: string;
}): React.JSX.Element {
  const stage = useServices().htmlApps.stage;
  const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = slot.current;
    if (!element) return undefined;
    const detach = stage.attach(placement, element);
    const measure = (): void => stage.measure(placement, element.clientWidth, element.clientHeight);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    const view = new IntersectionObserver((records) => {
      stage.visibility(
        placement,
        records.some((record) => record.isIntersecting),
      );
    });
    view.observe(element);
    return () => {
      view.disconnect();
      resize.disconnect();
      detach();
    };
  }, [stage, placement]);
  return (
    <HtmlGuestFrameView
      slotRef={slot}
      background={background}
      status={snapshot.status}
      message={snapshot.message}
      onReload={() => stage.reload()}
    />
  );
}
