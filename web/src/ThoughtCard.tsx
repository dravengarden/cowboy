import { Box } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { DESKTOP_INSET_RADIUS } from "./desktop/DesktopEmbeddedControl";
import { manifestUsesLevitation } from "./LevitateThoughtGlyph";
import { providerPresentationEntry, useProviderCatalog } from "./providerCatalog";
import { ProviderThoughtSteps } from "./ProviderTranscript";
import { thoughtCardSurfaceSx } from "./thoughtSurface";

const thoughtCardSxCache = new Map<string, (theme: Theme) => Record<string, unknown>>();

function thoughtCardPaperSx(
  streaming: boolean,
  desktop: boolean,
  levitate: boolean,
): (theme: Theme) => Record<string, unknown> {
  const key = `${streaming ? 1 : 0}:${desktop ? 1 : 0}:${levitate ? 1 : 0}`;
  let cached = thoughtCardSxCache.get(key);
  if (!cached) {
    cached = (theme: Theme) => ({
      position: "relative",
      alignSelf: "stretch",
      maxWidth: "100%",
      overflow: "hidden",
      color: "text.secondary",
      px: 1.25,
      py: 0.875,
      borderRadius: desktop ? `${DESKTOP_INSET_RADIUS}px` : 1,
      ...thoughtCardSurfaceSx(streaming, theme, levitate),
    });
    thoughtCardSxCache.set(key, cached);
  }
  return cached;
}

const THOUGHT_CONTENT_SX = {
  position: "relative",
  zIndex: 1,
  fontSize: "0.84rem",
  flex: 1,
  minWidth: 0,
} as const;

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
  const { catalog } = useProviderCatalog();
  const entry = providerPresentationEntry(
    catalog?.providers ?? [],
    provider,
    providerVersion,
    providerDigest,
  );
  const levitate = manifestUsesLevitation(entry?.manifest);
  return (
    <Box
      data-thought-card
      data-thought-state={streaming ? "streaming" : "settled"}
      data-thought-levitate={levitate ? "true" : undefined}
      sx={thoughtCardPaperSx(streaming, desktop, levitate)}
    >
      <Box sx={THOUGHT_CONTENT_SX}>
        <ProviderThoughtSteps
          sections={sections}
          streaming={streaming}
          provider={provider}
          providerVersion={providerVersion}
          providerDigest={providerDigest}
          contained
        />
      </Box>
    </Box>
  );
}
