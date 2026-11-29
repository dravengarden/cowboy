import { useId } from "react";
import { Box, keyframes } from "@mui/material";
import type { ProviderUiManifest, UiNode } from "@cowboy/provider-ui";

// Paint-only orbital arc glide along the tilted zero-G ellipse. Animating
// `stroke-dashoffset` stays off the compositor so active thought rows inside
// the column-reverse Transcript scroller never promote a layer that iOS WebKit
// can strand when rows below resize.
const ORBIT_CIRCUMFERENCE = 36;
const orbitGlide = keyframes`
  from { stroke-dashoffset: 0; }
  to   { stroke-dashoffset: -${ORBIT_CIRCUMFERENCE}; }
`;

// Smooth arched delta silhouette scaled cleanly into a 20x20 viewBox.
const LEVITATION_ARCH_PATH =
  "M15.1 13.6C15.8 14.1 16.6 13.7 15.8 12.8C13.2 10.1 13.7 3.3 10 3.3C6.3 3.3 6.8 10.1 4.2 12.8C3.4 13.7 4.2 14.1 4.9 13.6C7.4 11.9 7.3 8.9 10 8.9C12.7 8.9 12.6 11.9 15.1 13.6Z";

function nodeUsesLevitation(node: UiNode | undefined): boolean {
  if (!node) return false;
  if (node.component === "activity") {
    return node.indicator.kind === "asset_levitate";
  }
  if (node.component === "stack") {
    return node.children.some(nodeUsesLevitation);
  }
  return false;
}

/** True when a Provider's declared loading surface uses the levitation motion
 *  strategy — derived purely from manifest capability, never provider id. */
export function manifestUsesLevitation(manifest?: ProviderUiManifest): boolean {
  return nodeUsesLevitation(manifest?.ui.surfaces.loading);
}

/** Anti-gravity thought mark for levitating Providers:
 *  - Active (`current`): tilted orbital field ring with a paint-only gliding
 *    luminous arc, a lifted gradient arch, a buoyant zero-G starlight orb, and
 *    a soft elliptical ground shadow beneath.
 *  - Settled (`!current`): softly landed translucent frosted-blue wireframe
 *    arch that stays quiet next to reasoning prose instead of repeating the
 *    solid navbar brand sticker. */
export function LevitateThoughtGlyph({
  current,
  accent,
  secondary,
  size = 14,
}: {
  current: boolean;
  accent: string;
  secondary: string;
  size?: number;
}): React.JSX.Element {
  const gradId = useId();
  const orbitGradId = `${gradId}-orbit`;
  return (
    <Box
      component="svg"
      viewBox="0 0 20 20"
      aria-hidden
      data-levitate-thought-glyph={current ? "active" : "landed"}
      sx={{
        width: size,
        height: size,
        display: "block",
        flexShrink: 0,
        overflow: "visible",
        "& .levitate-orbit-arc": {
          animation: `${orbitGlide} 2.4s linear infinite`,
          animationPlayState: "inherit",
          "@media (prefers-reduced-motion: reduce)": {
            animation: "none",
          },
        },
      }}
    >
      <defs>
        <linearGradient id={gradId} x1="25%" y1="10%" x2="75%" y2="95%">
          <stop offset="0%" stopColor={secondary} />
          <stop offset="52%" stopColor={accent} />
          <stop offset="100%" stopColor={accent} stopOpacity="0.82" />
        </linearGradient>
        <linearGradient id={orbitGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={accent} />
          <stop offset="100%" stopColor={secondary} />
        </linearGradient>
      </defs>
      {current ? (
        <>
          <ellipse cx="10" cy="17.8" rx="4.5" ry="1.15" fill={accent} fillOpacity="0.22" />
          <ellipse
            cx="10"
            cy="11.4"
            rx="7.6"
            ry="3.05"
            transform="rotate(-22 10 11.4)"
            fill="none"
            stroke={accent}
            strokeOpacity="0.24"
            strokeWidth="1.05"
          />
          <ellipse
            className="levitate-orbit-arc"
            cx="10"
            cy="11.4"
            rx="7.6"
            ry="3.05"
            transform="rotate(-22 10 11.4)"
            fill="none"
            stroke={`url(#${orbitGradId})`}
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeDasharray="11 25"
          />
          <g transform="translate(0 -0.9)">
            <path d={LEVITATION_ARCH_PATH} fill={`url(#${gradId})`} />
          </g>
          <circle cx="16.4" cy="4.1" r="1.25" fill={secondary} fillOpacity="0.92" />
        </>
      ) : (
        <g transform="translate(0 1.4)">
          <path
            d={LEVITATION_ARCH_PATH}
            fill={accent}
            fillOpacity="0.14"
            stroke={accent}
            strokeOpacity="0.72"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
        </g>
      )}
    </Box>
  );
}
