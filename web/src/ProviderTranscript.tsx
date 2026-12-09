import { cssTint, tokenVar } from "./ui/themes/variables";
import { desktopSize } from "./surface/desktopSize";
import {
  Box,
  CircularProgress,
  keyframes,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";

import { LightbulbOutlined, TerminalRounded, TipsAndUpdatesOutlined } from "@mui/icons-material";
import type {
  ProviderUiManifest,
  TranscriptPresentationContract,
} from "@cowboy/provider-ui";
import { TranscriptMarkdown } from "./transcript/TranscriptMarkdown";
import {
  providerPresentationEntry,
  useProviderCatalog,
} from "./providerCatalog";
import { ProviderMark, readableProviderMarkColor } from "./ProviderSurface";
import { providerVisual } from "./providerVisual";

type ThoughtPresentation = TranscriptPresentationContract["thought"];

const DEFAULT_THOUGHT_PRESENTATION: ThoughtPresentation = {
  variant: "timeline",
  density: "comfortable",
  current_surface: "plain",
};

const thoughtPulse = keyframes`
  0%, 100% { opacity: 1; }
  50% { opacity: 0.52; }
`;
const thoughtShimmer = keyframes`
  from { background-position: 100% 0; }
  to { background-position: 0% 0; }
`;
const terminalCaret = keyframes`
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
`;
/** A transformed child establishes its own paint context. An ancestor's
 * background-clip:text does not paint through it (the streaming text would
 * become transparent). Apply the gradient to the actual text layout box. */
function currentThoughtTextSx(muted: string, dualAccent: boolean) {
  return {
    backgroundImage: thoughtShimmerGradient(muted, dualAccent),
    backgroundSize: "340% 100%",
    backgroundRepeat: "no-repeat",
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    color: "transparent",
    animation: `${thoughtShimmer} 2.8s linear infinite`,
    "@media (prefers-reduced-motion: reduce)": {
      animation: "none",
      backgroundImage: "none",
      color: "text.primary",
      WebkitTextFillColor: "currentColor",
    },
  } as const;
}

/** Thought cards follow the active theme's reasoning hue (`thought.*`), never
 * `status.info` or the Provider's brand accents: the Provider mark keeps its
 * own asset colours, while the step indicator, bulb, current-step wash and
 * streaming text sweep stay native to the theme. */
const THOUGHT_FG = tokenVar("thought.fg");
const THOUGHT_BG = tokenVar("thought.bg");
const THOUGHT_SHIMMER = tokenVar("thought.shimmer");

/** One-hue crest: `fg` into the luminous `shimmer` step of the same hue. */
function thoughtShimmerGradient(muted: string, dualAccent: boolean): string {
  return dualAccent
    ? `linear-gradient(100deg, ${muted} 0%, ${muted} 40%, ${THOUGHT_FG} 47%, ${THOUGHT_SHIMMER} 53%, ${muted} 60%, ${muted} 100%)`
    : `linear-gradient(100deg, ${muted} 0%, ${muted} 40%, ${THOUGHT_SHIMMER} 50%, ${muted} 60%, ${muted} 100%)`;
}

const SIGNAL_THOUGHT_MARK_SIZE = 14;
const THOUGHT_BULB_SIZE = 15;
const THOUGHT_BULB_GEOMETRY = { size: THOUGHT_BULB_SIZE, gap: 7, paddingLeft: 0 } as const;

function stepIndicatorColor(
  useThoughtBulb: boolean,
  dark: boolean,
  current: boolean,
  providerAccent: string,
  variant: ThoughtPresentation["variant"],
): string {
  if (useThoughtBulb) return thoughtBulbColor(dark, current);
  // Signal lanes hold the Provider's own mark: keep its identity colour.
  if (variant === "signal") return current ? providerAccent : cssTint(providerAccent, 0.72);
  return current ? THOUGHT_FG : "text.disabled";
}

function thoughtBulbColor(dark: boolean, current: boolean): string {
  return current ? THOUGHT_FG : cssTint(THOUGHT_FG, dark ? 0.8 : 0.78);
}

function ThoughtBulbGlyph({
  current,
}: {
  current: boolean;
}): React.JSX.Element {
  const Icon = current ? TipsAndUpdatesOutlined : LightbulbOutlined;
  return (
    <Icon
      aria-hidden
      data-thought-bulb-glyph={current ? "active" : "settled"}
      sx={{
        fontSize: desktopSize(THOUGHT_BULB_SIZE),
        display: "block",
        flexShrink: 0,
        animation: current
          ? `${thoughtPulse} 1.6s ease-in-out infinite`
          : "none",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
        },
      }}
    />
  );
}

export function manifestHasIconMark(manifest?: ProviderUiManifest): boolean {
  if (!manifest) return false;
  const assetId = manifest.display.icon_asset;
  return manifest.ui.assets.some(
    (candidate) =>
      (assetId !== undefined && candidate.id === assetId) ||
      candidate.role === "icon",
  );
}

function ProviderThoughtMark({
  manifest,
  current,
}: {
  manifest: ProviderUiManifest;
  current: boolean;
}): React.JSX.Element {
  return (
    <Box
      component="span"
      data-thought-provider-mark="true"
      sx={{
        width: desktopSize(SIGNAL_THOUGHT_MARK_SIZE),
        height: desktopSize(SIGNAL_THOUGHT_MARK_SIZE),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: current ? 1 : 0.78,
        animation: current
          ? `${thoughtPulse} 1.8s ease-in-out infinite`
          : "none",
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
        },
      }}
    >
      <ProviderMark
        manifest={manifest}
        size={SIGNAL_THOUGHT_MARK_SIZE}
        scaleWithFont={false}
      />
    </Box>
  );
}

function WorkcellGlyph({ size = 16 }: { size?: number }): React.JSX.Element {
  return (
    <LightbulbOutlined
      aria-hidden
      sx={{
        fontSize: desktopSize(size),
        display: "block",
        flexShrink: 0,
      }}
    />
  );
}

function TerminalGlyph({ current }: { current: boolean }): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: desktopSize(15),
        height: desktopSize(15),
        lineHeight: 1,
        flexShrink: 0,
      }}
    >
      {current
        ? <CircularProgress data-session-activity="true" size="1rem" color="primary" />
        : <TerminalRounded sx={{ fontSize: desktopSize(16), display: "block" }} />}
    </Box>
  );
}

function VariantGlyph({
  presentation,
  manifest,
  current,
  header = false,
  useThoughtBulb = false,
}: {
  presentation: ThoughtPresentation;
  manifest?: ProviderUiManifest | undefined;
  current: boolean;
  header?: boolean;
  useThoughtBulb?: boolean;
}): React.JSX.Element {
  if (useThoughtBulb) {
    return <ThoughtBulbGlyph current={current} />;
  }
  switch (presentation.variant) {
    case "timeline":
      return (
        <Box
          component="span"
          sx={{
            width: header ? 7 : 5,
            height: header ? 7 : 5,
            display: "block",
            borderRadius: "50%",
            bgcolor: current ? "currentColor" : "text.disabled",
            animation: current
              ? `${thoughtPulse} 1.4s ease-in-out infinite`
              : "none",
            "@media (prefers-reduced-motion: reduce)": {
              animation: "none",
            },
          }}
        />
      );
    case "workcell":
      return header ? <WorkcellGlyph size={14} /> : (
        <LightbulbOutlined
          sx={{
            fontSize: desktopSize(14),
            animation: current
              ? `${thoughtPulse} 1.5s ease-in-out infinite`
              : "none",
            "@media (prefers-reduced-motion: reduce)": {
              animation: "none",
            },
          }}
        />
      );
    case "signal":
      return manifest && manifestHasIconMark(manifest)
        ? <ProviderThoughtMark manifest={manifest} current={current} />
        : (
          <Box
            component="span"
            sx={{
              width: 7,
              height: 7,
              display: "block",
              borderRadius: "50%",
              bgcolor: "currentColor",
            }}
          />
        );
    case "terminal":
      return <TerminalGlyph current={current} />;
  }
}

function StreamingThoughtCaret(): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: "inline-block",
        width: "0.55em",
        height: "1em",
        ml: 0.25,
        verticalAlign: "text-bottom",
        bgcolor: "currentColor",
        animation: `${terminalCaret} 1s steps(2, jump-none) infinite`,
        "@media (prefers-reduced-motion: reduce)": {
          animation: "none",
        },
      }}
    />
  );
}

function markerGeometry(variant: ThoughtPresentation["variant"]): {
  size: number;
  gap: number;
  paddingLeft: number;
} {
  switch (variant) {
    case "timeline":
      return { size: 5, gap: 8, paddingLeft: 0 };
    case "workcell":
      return { size: 15, gap: 4, paddingLeft: 0 };
    case "signal":
      return {
        size: SIGNAL_THOUGHT_MARK_SIZE,
        gap: 6,
        paddingLeft: 0,
      };
    case "terminal":
      return { size: 15, gap: 5, paddingLeft: 0 };
  }
}

/** The Provider's brand primary is kept only for its own glyph lane (signal
 *  marks), so the mark stays authentic; it never tints the thought card. */
function useThoughtManifestAndVisual(
  provider: string,
  mode: "light" | "dark",
  providerVersion?: string,
  providerDigest?: string,
  manifestOverride?: ProviderUiManifest,
): { manifest: ProviderUiManifest | undefined; visual: { primary: string } } {
  const { catalog } = useProviderCatalog(manifestOverride === undefined);
  const manifest = manifestOverride ??
    providerPresentationEntry(catalog?.providers ?? [], provider, providerVersion, providerDigest)
      ?.manifest;
  const visual = manifestOverride
    ? { primary: manifestOverride.display.accent }
    : { primary: providerVisual(provider, mode, providerVersion, providerDigest).primary };
  return { manifest, visual };
}

export function ProviderThoughtSteps({
  sections,
  streaming,
  provider,
  providerVersion,
  providerDigest,
  contained = false,
  manifest: manifestOverride,
}: {
  sections: string[];
  streaming: boolean;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  contained?: boolean | undefined;
  manifest?: ProviderUiManifest | undefined;
}): React.JSX.Element {
  const theme = useTheme();
  const { manifest, visual } = useThoughtManifestAndVisual(
    provider,
    theme.palette.mode,
    providerVersion,
    providerDigest,
    manifestOverride,
  );
  const presentation = manifest?.host.schema_version === 2
    ? manifest.host.transcript.thought
    : DEFAULT_THOUGHT_PRESENTATION;
  const visible = sections.filter((section) => section.trim() !== "");
  const useThoughtBulb = Boolean(
    contained && (presentation.variant === "timeline" || presentation.variant === "workcell"),
  );
  const geometry = useThoughtBulb ? THOUGHT_BULB_GEOMETRY : markerGeometry(presentation.variant);
  const accent = readableProviderMarkColor(visual.primary, theme);
  const muted = theme.palette.text.secondary;
  const compact = presentation.density === "compact";
  const currentSurface = !contained && presentation.current_surface === "soft";
  const signalHeader = useThoughtBulb || presentation.variant === "signal";
  const dark = theme.palette.mode === "dark";
  const dualAccent = presentation.variant === "workcell" ||
    presentation.variant === "signal";

  return (
    <Stack
      spacing={0}
      data-provider-thought-variant={presentation.variant}
      data-provider-thought-density={presentation.density}
      sx={{ flex: 1, minWidth: 0 }}
      aria-label="Thinking steps"
    >
      {
        /* A live thought already has a current-step marker. Showing the
          Provider activity header above it duplicates both icon and status;
          reserve the header for the brief state before the first step lands. */
      }
      {streaming && visible.length === 0 && presentation.active_label && (
          <Box
            data-provider-thought-header={presentation.variant}
            sx={{
              display: "grid",
              gridTemplateColumns: signalHeader
                ? `${desktopSize(geometry.size)} minmax(0, 1fr)`
                : "auto minmax(0, 1fr)",
              alignItems: "center",
              columnGap: signalHeader ? desktopSize(geometry.gap) : 0.75,
              minHeight: compact ? 16 : 18,
              mb: compact ? 0.125 : 0.25,
              pl: signalHeader ? desktopSize(geometry.paddingLeft) : 0,
              pr: 0,
              py: 0,
              borderRadius: 0,
              bgcolor: "transparent",
              color: useThoughtBulb
                ? thoughtBulbColor(dark, true)
                : presentation.variant === "signal" ? accent : THOUGHT_FG,
            }}
            aria-label={presentation.active_label}
          >
            <VariantGlyph presentation={presentation} manifest={manifest} current header useThoughtBulb={useThoughtBulb} />
          <Typography
            aria-hidden
            variant="caption"
            sx={{
              fontWeight: 500,
              letterSpacing: presentation.variant === "terminal"
                ? "0.035em"
                : "0.01em",
              backgroundImage: thoughtShimmerGradient(muted, dualAccent),
              backgroundSize: "340% 100%",
              backgroundRepeat: "no-repeat",
              WebkitBackgroundClip: "text",
              backgroundClip: "text",
              color: "transparent",
              animation: `${thoughtShimmer} 2.8s linear infinite`,
              "@media (prefers-reduced-motion: reduce)": {
                animation: "none",
                backgroundImage: "none",
                color: "text.secondary",
              },
            }}
          >
            {presentation.active_label}
          </Typography>
        </Box>
      )}
      {visible.map((section, index) => {
        const current = streaming && index === visible.length - 1;
        const hasNext = index < visible.length - 1;
        return (
          <Box
            key={index}
            data-thought-step-current={current ? "true" : undefined}
            sx={{
              position: "relative",
              display: "grid",
              gridTemplateColumns: `${desktopSize(geometry.size)} minmax(0, 1fr)`,
              columnGap: desktopSize(geometry.gap),
              pl: current && currentSurface ? 0.5 : 0,
              pr: current && currentSurface ? 1.25 : 0,
              py: current && currentSurface ? (compact ? 0.375 : 0.5) : 0,
              mb: hasNext
                ? compact
                  ? presentation.variant === "workcell" ? 0.125 : 0.25
                  : presentation.variant === "timeline"
                  ? 0.75
                  : presentation.variant === "workcell"
                  ? 0.25
                  : 0.5
                : 0,
              borderRadius: current && currentSurface ? 1.25 : 0,
              bgcolor: current && currentSurface
                ? presentation.variant === "workcell" ? "action.hover" : THOUGHT_BG
                : "transparent",
            }}
          >
            <Box
              aria-hidden="true"
              data-thought-step-indicator-lane
              sx={{
                position: "relative",
                alignSelf: "stretch",
                minHeight: "1lh",
              }}
            >
              <Box
                data-thought-step-indicator
                sx={{
                  position: "absolute",
                  left: "50%",
                  top: `calc(0.5lh - ${desktopSize(geometry.size / 2)})`,
                  transform: "translateX(-50%)",
                  width: desktopSize(geometry.size),
                  height: desktopSize(geometry.size),
                  display: "grid",
                  placeItems: "center",
                  color: stepIndicatorColor(useThoughtBulb, dark, current, accent, presentation.variant),
                }}
              >
                <VariantGlyph presentation={presentation} manifest={manifest} current={current} useThoughtBulb={useThoughtBulb} />
              </Box>
              {hasNext && (
                <Box
                  aria-hidden="true"
                  data-thought-step-connector
                  sx={{
                    position: "absolute",
                    left: "50%",
                    top: `calc(0.5lh + ${desktopSize(geometry.size / 2)})`,
                    bottom: -2,
                    width: "1px",
                    transform: "translateX(-50%)",
                    bgcolor: "divider",
                  }}
                />
              )}
            </Box>
            <Box
              data-thought-step-content
              sx={{
                minWidth: 0,
                opacity: current || !streaming
                  ? 1
                  : presentation.variant === "workcell"
                  ? 0.55
                  : presentation.variant === "signal"
                  ? 0.82
                  : 0.68,
                fontStyle: "normal",
                color: current ? "text.primary" : "text.secondary",
                ...(current && {
                  "&:not(:has(> [data-transcript-markdown-frame])), & > [data-transcript-markdown-frame] > [data-transcript-markdown-content]":
                    currentThoughtTextSx(muted, dualAccent),
                  "& [data-md-p=true], & [data-md-p=true] *": { color: "inherit" },
                }),
                "& [data-md-p=true]": {
                  m: 0,
                  fontStyle: "normal",
                  fontWeight: current ? 600 : 500,
                  lineHeight: 1.45,
                },
              }}
            >
              <TranscriptMarkdown text={section} kind="thought" streaming={current} />
              {current &&
                (presentation.variant === "timeline" ||
                  presentation.variant === "terminal") &&
                <StreamingThoughtCaret />}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}
