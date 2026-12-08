import { UI_TYPE, UI_FONT_FAMILY } from "./ui/tokens/designTokens";
import { Box } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { DESKTOP_INSET_RADIUS } from "./desktop/DesktopEmbeddedControl";
import { glyphSize } from "./surface/desktopSize";
import { providerPresentationEntry, useProviderCatalog } from "./providerCatalog";
import type { ProviderUiManifest } from "@cowboy/provider-ui";
import { ProviderThoughtSteps } from "./ProviderTranscript";
import { manifestUsesLevitation, thoughtCardSurfaceSx } from "./thoughtSurface";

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
      borderRadius: desktop ? `${DESKTOP_INSET_RADIUS}px` : "12px",
      ...thoughtCardSurfaceSx(streaming, theme, levitate),
    });
    thoughtCardSxCache.set(key, cached);
  }
  return cached;
}

const THOUGHT_CONTENT_SX = {
  position: "relative",
  zIndex: 1,
  fontSize: glyphSize(13.5),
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
  manifest: manifestOverride,
}: {
  sections: string[];
  streaming: boolean;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  desktop: boolean;
  /** Optional injected Provider manifest for pure-props previews and tests. */
  manifest?: ProviderUiManifest | undefined;
}): React.JSX.Element {
  const { catalog } = useProviderCatalog(manifestOverride === undefined);
  const entry = manifestOverride
    ? undefined
    : providerPresentationEntry(
        catalog?.providers ?? [],
        provider,
        providerVersion,
        providerDigest,
      );
  const manifest = manifestOverride ?? entry?.manifest;
  const levitate = manifestUsesLevitation(manifest);
  return (
    <Box
      data-thought-card
      data-transcript-focus-surface="true"
      data-thought-state={streaming ? "streaming" : "settled"}
      data-thought-levitate={levitate ? "true" : undefined}
      sx={thoughtCardPaperSx(streaming, desktop, levitate)}
    >
      <Box
        sx={
          desktop
            ? {
                ...THOUGHT_CONTENT_SX,
                fontSize: UI_TYPE.md,
                fontFamily: UI_FONT_FAMILY.ui,
                lineHeight: 1.6,
                // Same first-line centering geometry as FirstLineGlyph; retain the
                // provider's connector lane and Mobile's existing paint geometry.
                "& [data-thought-step-indicator]": { top: 0, height: "1lh", alignItems: "center" },
                "& [data-thought-step-content] [data-md-root]": {
                  fontSize: "inherit",
                  lineHeight: "inherit",
                  "& [data-md-p=true]": { lineHeight: "inherit" },
                },
              }
            : THOUGHT_CONTENT_SX
        }
      >
        <ProviderThoughtSteps
          sections={sections}
          streaming={streaming}
          provider={provider}
          providerVersion={providerVersion}
          providerDigest={providerDigest}
          contained
          manifest={manifest}
        />
      </Box>
    </Box>
  );
}
