import { CSS_TOKENS } from "../ui/themes/variables";
export type MarkerTone = "violet" | "blue" | "cyan" | "green" | "yellow" | "orange" | "pink" | "red";

// Marker selection may vary by command tree, but each emoji always belongs
// to the same semantic series. Its rendered colour follows the active theme. Parent
// references, child badges, and rails all resolve through this same table.
const markerTones: Readonly<Record<MarkerTone, readonly string[]>> = {
  violet: ["🔮", "💎", "🧿", "✨", "🦄", "🎲", "🎮", "🕹️", "🧩", "🪄", "🎭"],
  blue: ["🪐", "🌙", "⭐", "🌀", "🛸", "🛰️", "🌌", "🐳", "🐬", "🐧"],
  cyan: ["🌊", "🫐", "🦋", "🐙", "🐡"],
  green: ["🍀", "🥝", "🐢", "🌵", "🌴", "🌲"],
  yellow: ["⚡", "🍋", "🐝", "🎯", "🎺", "🌻"],
  orange: ["🚀", "☄️", "🍊", "🦊", "🎸", "🥁", "🎈", "🎪", "🍄", "🍁", "🦀"],
  pink: ["🌈", "🌸", "🍇", "🎹", "🎨", "🧸", "🎁", "🌺", "🪷", "🦜", "🦩"],
  red: ["🔥", "🐉", "🐈", "🐞"],
};

const markerColors: Readonly<Record<MarkerTone, string>> = {
  violet: CSS_TOKENS.chart.series1,
  blue: CSS_TOKENS.chart.series2,
  cyan: CSS_TOKENS.chart.series6,
  green: CSS_TOKENS.chart.series3,
  yellow: CSS_TOKENS.chart.series4,
  orange: CSS_TOKENS.chart.series7,
  pink: CSS_TOKENS.chart.series8,
  red: CSS_TOKENS.chart.series5,
};

const toneByMarker = new Map<string, MarkerTone>(
  Object.entries(markerTones).flatMap(([tone, markers]) =>
    markers.map((marker) => [marker, tone as MarkerTone] as const)
  ),
);

export function nestedMarkerColor(marker: string | undefined, _dark: boolean, fallbackIndex = 0): string {
  const tone = marker ? toneByMarker.get(marker) : undefined;
  if (tone) return markerColors[tone];
  const fallback = markerColors.violet;
  const palette = Object.values(markerColors);
  return palette[Math.abs(fallbackIndex) % palette.length] ?? fallback;
}
