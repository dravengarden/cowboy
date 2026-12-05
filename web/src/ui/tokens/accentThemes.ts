/**
 * Curated community-benchmarked accent theme presets mapped 1-to-1 to
 * Cowboy's Curlseal palette IDs (`web/src/appIconStyles.json`).
 *
 * Pure TypeScript data only — zero React, MUI, DOM, or store imports.
 * `curlseal-026` (Lilac Flow) remains Cowboy's default brand accent.
 */

export interface CuratedAccentTheme {
  /** Real Curlseal palette ID consumed by `appearancePalette(id, dark)`. */
  readonly id: string;
  /** Concise display name for theme pickers and Storybook toolbars. */
  readonly name: string;
  /** Reference seed hex from `appIconStyles.json`. */
  readonly seedHex: string;
  /** Community design lineage and visual character. */
  readonly reference: string;
  /** Broad color family for grouping or scanning. */
  readonly family: "violet" | "blue" | "green" | "warm" | "rose" | "neutral";
  readonly isDefault?: boolean | undefined;
}

export const DEFAULT_ACCENT_THEME_ID = "curlseal-026";

export const CURATED_ACCENT_THEMES: readonly CuratedAccentTheme[] = [
  {
    id: "curlseal-026",
    name: "Lilac Flow",
    seedHex: "#B99AF3",
    reference: "Cowboy Default · Arc / Linear dark violet",
    family: "violet",
    isDefault: true,
  },
  {
    id: "curlseal-037",
    name: "Indigo Flow",
    seedHex: "#A6A5EC",
    reference: "Linear / Tailwind Indigo · calm dense cockpit",
    family: "violet",
  },
  {
    id: "curlseal-036",
    name: "Azure Flow",
    seedHex: "#8CABEF",
    reference: "Zed / macOS Cobalt · crisp zero-distraction blue",
    family: "blue",
  },
  {
    id: "curlseal-035",
    name: "Glacier Flow",
    seedHex: "#92CFF0",
    reference: "Tokyo Night / Nord Frost · cool instrument clarity",
    family: "blue",
  },
  {
    id: "curlseal-045",
    name: "Blue Paper Flow",
    seedHex: "#4777AD",
    reference: "Nordic Ink · classic editorial blue (shines in Light)",
    family: "blue",
  },
  {
    id: "curlseal-033",
    name: "Jade Flow",
    seedHex: "#8BD1B2",
    reference: "Everforest / Supabase Mint · low-fatigue reading green",
    family: "green",
  },
  {
    id: "curlseal-029",
    name: "Coral Flow",
    seedHex: "#F9917A",
    reference: "Anthropic Clay / Gruvbox Peach · warm serif companion",
    family: "warm",
  },
  {
    id: "curlseal-030",
    name: "Amber Flow",
    seedHex: "#F1BF70",
    reference: "Aviation HUD / Gruvbox Gold · classic terminal amber",
    family: "warm",
  },
  {
    id: "curlseal-040",
    name: "Copper Flow",
    seedHex: "#D3A181",
    reference: "Kanagawa Sand / Leica Brass · understated warm bronze",
    family: "warm",
  },
  {
    id: "curlseal-028",
    name: "Rose Flow",
    seedHex: "#EA8DB6",
    reference: "Rosé Pine / Raycast Blossom · expressive muted rose",
    family: "rose",
  },
  {
    id: "curlseal-027",
    name: "Orchid Flow",
    seedHex: "#DA94D8",
    reference: "Catppuccin Mauve / Dracula · rich magenta-lavender",
    family: "rose",
  },
  {
    id: "curlseal-038",
    name: "Silver Flow",
    seedHex: "#CDD5E3",
    reference: "Vercel / Ghostty Monochrome · pure Swiss achromatic",
    family: "neutral",
  },
] as const;
