import {
  assertNever,
  type ProviderHostContext,
  type ProviderState,
  type ProviderUiManifest,
  resolveText,
  type UiAsset,
  type UiNode,
} from "@cowboy/provider-ui";
import {
  Box,
  CircularProgress,
  keyframes,
  Stack,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useEffect, useState } from "react";
import { AssetActivityMark } from "../providerActivityMarks";
import { desktopSize } from "../surface/desktopSize";
import { UI_FONT_FAMILY, UI_TYPE, UI_WEIGHT } from "../ui/tokens/designTokens";
import {
  isMonochromeVectorAsset,
  ProviderAssetGraphic,
  readableProviderMarkColor,
  providerMarkNeedsPlate,
} from "./ProviderMarks";

// Seamless left-to-right text shimmer across a 340%-wide non-repeating
// gradient: with the highlight band inside 40%..60%, the visible 29.4% window
// sees only muted text at both 0% and 100%, eliminating loop-seam jumps.
const activityShimmer = keyframes`
  from { background-position: 100% 0; }
  to { background-position: 0% 0; }
`;
const activityFade = keyframes`
  0%, 100% { opacity: 0.34; }
  14%, 86% { opacity: 1; }
`;
const terminalPromptMotion = keyframes`
  0%, 100% { transform: translateX(0); opacity: 0.55; }
  50% { transform: translateX(1.5px); opacity: 1; }
`;
const terminalCaretMotion = keyframes`
  0%, 45% { opacity: 1; }
  55%, 100% { opacity: 0.24; }
`;
const ACTIVITY_MARK_SIZE = 14;
const ACTIVITY_TERMINAL_SIZE = 17;

function scaledActivityMark(size: number): string {
  return desktopSize(size);
}

export function LegacyProviderActivity(): React.JSX.Element {
  return (
    <Stack
      role="status"
      aria-label="Provider is thinking"
      direction="row"
      spacing={0.5}
      alignItems="center"
      sx={{ py: 0, alignSelf: "flex-start", color: "text.secondary" }}
    >
      <CircularProgress size={desktopSize(13)} thickness={5} color="inherit" aria-hidden />
      <Typography variant="caption" aria-hidden>
        Thinking…
      </Typography>
    </Stack>
  );
}

type ActivityNode = Extract<UiNode, { component: "activity" }>;

function ProviderActivityIndicator({
  indicator,
  markBox,
  primary,
  secondary,
  reducedMotion,
  frameIndex,
  assets,
}: {
  indicator: ActivityNode["indicator"];
  markBox: string;
  primary: string;
  secondary: string;
  reducedMotion: boolean;
  frameIndex: number;
  assets: ReadonlyMap<string, UiAsset>;
}): React.JSX.Element {
  switch (indicator.kind) {
    case "progress_ring":
      return (
        <CircularProgress
          size={desktopSize(ACTIVITY_MARK_SIZE)}
          thickness={5}
          color="inherit"
          aria-hidden
          sx={{ display: "block" }}
        />
      );
    case "glyph_cycle":
      return (
        <Box
          component="span"
          aria-hidden
          sx={{
            width: markBox,
            flexShrink: 0,
            textAlign: "center",
            color: primary,
            fontSize: UI_TYPE.sm,
            fontWeight: UI_WEIGHT.strong,
            lineHeight: 1,
            fontFamily: UI_FONT_FAMILY.mono,
          }}
        >
          {indicator.frames[reducedMotion ? 0 : frameIndex % indicator.frames.length]}
        </Box>
      );
    case "terminal_prompt":
      return (
        <Box
          component="svg"
          viewBox="0 0 18 18"
          aria-hidden
          sx={{
            width: markBox,
            height: markBox,
            display: "block",
            flexShrink: 0,
            overflow: "visible",
            color: primary,
            "& .provider-terminal-prompt": {
              animation: reducedMotion
                ? "none"
                : `${terminalPromptMotion} ${indicator.interval_ms}ms ease-in-out infinite`,
            },
            "& .provider-terminal-caret": {
              animation: reducedMotion
                ? "none"
                : `${terminalCaretMotion} ${indicator.interval_ms}ms ease-in-out infinite`,
            },
          }}
        >
          <path
            className="provider-terminal-prompt"
            d="M3.5 5.5 7 9l-3.5 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            className="provider-terminal-caret"
            d="M9.5 12.5h5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </Box>
      );
    case "asset_signal":
    case "asset_pulse":
    case "asset_levitate": {
      const asset = assets.get(indicator.asset);
      if (!asset) {
        return <CircularProgress size={desktopSize(ACTIVITY_MARK_SIZE)} aria-hidden />;
      }
      return (
        <AssetActivityMark
          kind={indicator.kind}
          period={indicator.interval_ms}
          box={markBox}
          colors={[primary, secondary]}
          reducedMotion={reducedMotion}
          graphic={() => (
            <ProviderAssetGraphic
              asset={asset}
              size={ACTIVITY_MARK_SIZE}
              scaleWithFont={false}
              {...(isMonochromeVectorAsset(asset) ? { sx: { color: primary } } : {})}
            />
          )}
        />
      );
    }
    default:
      return assertNever(indicator);
  }
}

export function ProviderActivity({
  node,
  manifest,
  host,
  state,
  assets,
}: {
  node: ActivityNode;
  manifest: ProviderUiManifest;
  host: ProviderHostContext;
  state: ProviderState;
  assets: ReadonlyMap<string, UiAsset>;
}): React.JSX.Element {
  const theme = useTheme();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const primary = readableProviderMarkColor(manifest.display.accent, theme);
  const secondary = readableProviderMarkColor(manifest.display.secondary_accent, theme);
  const needsPlate = providerMarkNeedsPlate(manifest.display.accent, theme.palette.background.paper);
  const [frameIndex, setFrameIndex] = useState(0);
  const [phraseIndex, setPhraseIndex] = useState(0);
  const frames = node.indicator.kind === "glyph_cycle" ? node.indicator.frames : [];
  const frameInterval = node.indicator.kind === "glyph_cycle" ? node.indicator.interval_ms : 0;
  useEffect(() => {
    if (reducedMotion || frames.length < 2 || frameInterval === 0) return undefined;
    const timer = globalThis.setInterval(
      () => setFrameIndex((current) => current + 1),
      frameInterval,
    );
    return () => globalThis.clearInterval(timer);
  }, [frameInterval, frames.length, reducedMotion]);
  const phrases = node.label.kind === "phrase_cycle" ? node.label.phrases : [];
  const phraseInterval = node.label.kind === "phrase_cycle" ? node.label.interval_ms : 0;
  useEffect(() => {
    if (reducedMotion || phrases.length < 2 || phraseInterval === 0) return undefined;
    const timer = globalThis.setInterval(
      () => setPhraseIndex((current) => current + 1),
      phraseInterval,
    );
    return () => globalThis.clearInterval(timer);
  }, [phraseInterval, phrases.length, reducedMotion]);

  const markSize =
    node.indicator.kind === "terminal_prompt" ? ACTIVITY_TERMINAL_SIZE : ACTIVITY_MARK_SIZE;
  const markBox = scaledActivityMark(markSize);
  const label =
    node.label.kind === "text"
      ? resolveText(node.label.value, state, host)
      : `${node.label.phrases[phraseIndex % node.label.phrases.length]}${node.label.suffix}`;
  const effect = node.label.effect;
  const muted = theme.palette.text.secondary;

  return (
    <Stack
      role="status"
      aria-label={node.accessible_label}
      direction="row"
      spacing={0.5}
      alignItems="center"
      data-provider-activity-indicator={node.indicator.kind}
      data-provider-activity-effect={node.label.effect}
      sx={{
        py: 0,
        alignSelf: "flex-start",
        color: "text.secondary",
        minHeight: markBox,
      }}
    >
      <Box
        aria-hidden
        sx={{
          width: markBox,
          height: markBox,
          minWidth: markBox,
          minHeight: markBox,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "visible",
          flexShrink: 0,
          lineHeight: 0,
          ...(needsPlate ? { bgcolor: "var(--cb-status-neutral-bg)", borderRadius: 0.75 } : {}),
        }}
      >
        <ProviderActivityIndicator
          indicator={node.indicator}
          markBox={markBox}
          primary={manifest.display.accent}
          secondary={manifest.display.secondary_accent}
          reducedMotion={reducedMotion}
          frameIndex={frameIndex}
          assets={assets}
        />
      </Box>
      <Typography
        key={node.label.kind === "phrase_cycle" && effect === "fade" ? phraseIndex : undefined}
        aria-hidden
        variant="caption"
        sx={{
          fontWeight: 500,
          letterSpacing: "0.01em",
          lineHeight: 1.2,
          ...(effect === "shimmer"
            ? {
                backgroundImage: `linear-gradient(100deg, ${muted} 0%, ${muted} 40%, ${primary} 47%, ${secondary} 53%, ${muted} 60%, ${muted} 100%)`,
                backgroundSize: "340% 100%",
                backgroundRepeat: "no-repeat",
                WebkitBackgroundClip: "text",
                backgroundClip: "text",
                color: "transparent",
                animation: reducedMotion ? "none" : `${activityShimmer} 2.8s linear infinite`,
              }
            : effect === "fade"
              ? {
                  color: muted,
                  animation: reducedMotion
                    ? "none"
                    : `${activityFade} ${Math.max(1200, phraseInterval || 2400)}ms ease-in-out infinite`,
                }
              : {}),
          ...(effect === "none" ? { color: muted } : {}),
          ...(reducedMotion && effect === "shimmer"
            ? {
                background: "none",
                color: muted,
                WebkitTextFillColor: muted,
              }
            : {}),
        }}
      >
        {label}
      </Typography>
    </Stack>
  );
}
