import { UI_TYPE, UI_FONT_FAMILY, UI_RADIUS } from "./ui/tokens/designTokens";
import { Box } from "@mui/material";
import type { Theme } from "@mui/material/styles";
import { glyphSize } from "./surface/desktopSize";
import { providerPresentationEntry, useProviderCatalog } from "./providerCatalog";
import type { ProviderUiManifest } from "@cowboy/provider-ui";
import { ProviderThoughtSteps } from "./ProviderTranscript";
import { manifestUsesLevitation, thoughtCardSurfaceSx } from "./thoughtSurface";
import { TRANSCRIPT_LEADING, TRANSCRIPT_THOUGHT_LINE_BOX } from "./transcript/transcriptRowChrome";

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
      color: "var(--cb-thought-text)",
      px: TRANSCRIPT_LEADING.inset,
      py: 0.875,
      borderRadius: desktop ? `${UI_RADIUS.control}px` : "12px",
      ...thoughtCardSurfaceSx(streaming, theme, levitate),
    });
    thoughtCardSxCache.set(key, cached);
  }
  return cached;
}

function thoughtContentSx(desktop: boolean) {
  const fontSize = desktop ? UI_TYPE.md : glyphSize(13.5);
  const lineHeight = desktop ? 1.6 : 1.45;
  return {
    position: "relative",
    zIndex: 1,
    fontSize,
    lineHeight,
    ...(desktop && { fontFamily: UI_FONT_FAMILY.ui }),
    // Markdown can use zoom/transform to bypass a browser font floor. The
    // sibling glyph's line box must track the intended *painted* leading,
    // not the clamped font metrics of its unscaled parent.
    [TRANSCRIPT_THOUGHT_LINE_BOX]: `calc(${fontSize} * ${lineHeight})`,
    "& [data-thought-step-content] [data-md-root]": {
      fontSize: "inherit",
      lineHeight: "inherit",
      "& [data-md-p=true]": { lineHeight },
    },
    flex: 1,
    minWidth: 0,
  } as const;
}
const DESKTOP_THOUGHT_CONTENT_SX = thoughtContentSx(true);
const MOBILE_THOUGHT_CONTENT_SX = thoughtContentSx(false);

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
      <Box sx={desktop ? DESKTOP_THOUGHT_CONTENT_SX : MOBILE_THOUGHT_CONTENT_SX}>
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
