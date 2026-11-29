import { Box } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { DESKTOP_INSET_RADIUS } from "./desktop/DesktopEmbeddedControl";
import { ProviderThoughtSteps } from "./ProviderTranscript";
import { thoughtCardSurfaceSx, thoughtLoadingDotSx } from "./thoughtSurface";

const thoughtCardSxCache = new Map<string, (theme: Theme) => Record<string, unknown>>();

function thoughtCardPaperSx(
  streaming: boolean,
  desktop: boolean,
): (theme: Theme) => Record<string, unknown> {
  const key = `${streaming ? 1 : 0}:${desktop ? 1 : 0}`;
  let cached = thoughtCardSxCache.get(key);
  if (!cached) {
    cached = (theme: Theme) => ({
      position: "relative",
      alignSelf: "stretch",
      maxWidth: "100%",
      overflow: "hidden",
      color: "text.secondary",
      pl: 1.25,
      pr: 3.25,
      py: 0.875,
      borderRadius: desktop ? `${DESKTOP_INSET_RADIUS}px` : 1,
      ...thoughtCardSurfaceSx(streaming, theme),
    });
    thoughtCardSxCache.set(key, cached);
  }
  return cached;
}

const THOUGHT_LOADING_DOTS_SX = {
  position: "absolute",
  top: 9,
  right: 10,
  zIndex: 2,
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  pointerEvents: "none",
} as const;

const THOUGHT_CONTENT_SX = {
  position: "relative",
  zIndex: 1,
  fontSize: "0.84rem",
  flex: 1,
  minWidth: 0,
} as const;

const thoughtDotSxFns = [0, 1, 2].map(
  (index) => (theme: Theme) => thoughtLoadingDotSx(index, theme),
);

export function ThoughtCard({
  sections,
  streaming,
  provider,
  providerVersion,
  providerDigest,
  desktop,
}: {
  sections: string[];
  streaming: boolean;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  desktop: boolean;
}): React.JSX.Element {
  return (
    <Box
      data-thought-card
      data-thought-state={streaming ? "streaming" : "settled"}
      sx={thoughtCardPaperSx(streaming, desktop)}
    >
      {streaming && (
        <Box aria-hidden data-thought-loading-dots sx={THOUGHT_LOADING_DOTS_SX}>
          {thoughtDotSxFns.map((sxFn, index) => (
            <Box key={index} component="span" sx={sxFn} />
          ))}
        </Box>
      )}
      <Box sx={THOUGHT_CONTENT_SX}>
        <ProviderThoughtSteps
          sections={sections}
          streaming={streaming}
          provider={provider}
          providerVersion={providerVersion}
          providerDigest={providerDigest}
        />
      </Box>
    </Box>
  );
}
