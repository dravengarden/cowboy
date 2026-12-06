/** CSS sRGB colour math, independent of the DOM and MUI. RGB and alpha are
 * normalized to [0, 1]; OKLCH uses L in [0, 1] and hue in degrees. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface Oklch {
  l: number;
  c: number;
  h: number;
  a: number;
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const degrees = (n: number) => ((n % 360) + 360) % 360;

/** Parse the concrete colour formats allowed in theme data (no CSS variables). */
export function parseColor(input: string): Rgba {
  const value = input.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
    let hex = value.slice(1);
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    const channel = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return { r: channel(0), g: channel(2), b: channel(4), a: hex.length === 8 ? channel(6) : 1 };
  }
  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const match = /^rgba?\((.*)\)$/.exec(value);
  if (match?.[1]) {
    const channels = match[1].trim().split(/\s*[,/]\s*|\s+/);
    if (
      (channels.length === 3 || channels.length === 4) &&
      channels.every((part) => /^[+-]?(?:\d+\.?\d*|\.\d+)%?$/.test(part))
    ) {
      const part = (i: number, scale: number) => {
        const str = channels[i]!;
        return clamp(str.endsWith("%") ? Number.parseFloat(str) / 100 : Number(str) / scale);
      };
      return {
        r: part(0, 255),
        g: part(1, 255),
        b: part(2, 255),
        a: channels.length === 4 ? part(3, 1) : 1,
      };
    }
  }
  throw new Error(`Invalid theme colour: ${input}`);
}

export function formatColor({ r, g, b, a }: Rgba): string {
  const bytes = [r, g, b].map((v) => Math.round(clamp(v) * 255));
  if (a < 1) return `rgba(${bytes.join(", ")}, ${Number(clamp(a).toFixed(5))})`;
  return `#${bytes.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function linear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function encoded(v: number): number {
  return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
}

export function srgbToOklch({ r, g, b, a }: Rgba): Oklch {
  const R = linear(r),
    G = linear(g),
    B = linear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B2 = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B2);
  return { l: L, c, h: c < 1e-7 ? 0 : degrees((Math.atan2(B2, A) * 180) / Math.PI), a };
}

function rawSrgb({ l, c, h, a }: Oklch): Rgba {
  const angle = (h * Math.PI) / 180;
  const A = c * Math.cos(angle),
    B = c * Math.sin(angle);
  const L = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const M = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const S = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return {
    r: encoded(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    g: encoded(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    b: encoded(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
    a,
  };
}

function inGamut({ r, g, b }: Rgba): boolean {
  return [r, g, b].every((v) => v >= -1e-6 && v <= 1 + 1e-6);
}

/** Preserve lightness and hue; reduce chroma only when sRGB cannot represent it. */
export function oklchToSrgb(color: Oklch): Rgba {
  const normalized = { ...color, l: clamp(color.l) };
  let result = rawSrgb(normalized);
  if (!inGamut(result)) {
    let low = 0,
      high = Math.max(0, normalized.c);
    for (let i = 0; i < 24; i++) {
      const c = (low + high) / 2;
      if (inGamut(rawSrgb({ ...normalized, c }))) low = c;
      else high = c;
    }
    result = rawSrgb({ ...normalized, c: low });
  }
  return { r: clamp(result.r), g: clamp(result.g), b: clamp(result.b), a: clamp(result.a) };
}

/** Perceptual interpolation, with shortest-hue arc and powerless hue handling.
 * Weight is the share of the SECOND colour. */
export function mixOklch(first: string, second: string, weight: number): string {
  const a = srgbToOklch(parseColor(first)),
    b = srgbToOklch(parseColor(second));
  const t = clamp(weight);
  const h1 = a.c < 1e-7 ? b.h : a.h;
  const h2 = b.c < 1e-7 ? h1 : b.h;
  const dh = degrees(h2 - h1 + 180) - 180;
  const opacity = a.a * (1 - t) + b.a * t;
  const w = opacity === 0 ? t : (b.a * t) / opacity;
  return formatColor(
    oklchToSrgb({
      l: a.l * (1 - w) + b.l * w,
      c: a.c * (1 - w) + b.c * w,
      h: degrees(h1 + dh * t),
      a: opacity,
    }),
  );
}

export function withAlpha(color: string, opacity: number): string {
  return formatColor({ ...parseColor(color), a: clamp(opacity) });
}

/** Source-over alpha compositing, with transparent backdrops supported. */
export function composite(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a + bg.a * (1 - fg.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const blend = (f: number, b: number) => (f * fg.a + b * bg.a * (1 - fg.a)) / a;
  return { r: blend(fg.r, bg.r), g: blend(fg.g, bg.g), b: blend(fg.b, bg.b), a };
}

/** Concrete paint for native theme-color metadata, which cannot consume
 * document CSS variables. Source-over using the same shade as the UI. */
export function compositeColor(foreground: string, background: string, opacity: number): string {
  return formatColor(
    composite({ ...parseColor(foreground), a: clamp(opacity) }, parseColor(background)),
  );
}

export function relativeLuminance({ r, g, b }: Rgba): number {
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG ratio; a translucent foreground is composited on the supplied
 * background. For translucent backgrounds supply their actual surface first. */
export function contrastRatio(fg: string, bg: string): number {
  const background = parseColor(bg);
  const x = relativeLuminance(composite(parseColor(fg), background));
  const y = relativeLuminance(background);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Adjust only OKLCH L as little as possible. Test both directions, including
 * the eventual sRGB quantization, so a rounded colour cannot slip under the
 * threshold. If the requested ratio is impossible return the best endpoint. */
export function ensureContrast(fg: string, bg: string, min: number): string {
  return ensureContrastOn(fg, [bg], min);
}

export function ensureContrastOn(fg: string, backgrounds: readonly string[], min: number): string {
  const ratio = (candidate: string) =>
    Math.min(...backgrounds.map((bg) => contrastRatio(candidate, bg)));
  if (ratio(fg) >= min) return fg;
  const original = srgbToOklch(parseColor(fg));
  const at = (l: number) => formatColor(oklchToSrgb({ ...original, l }));
  const endpoints = [0, 1].map((l) => ({ l, ratio: ratio(at(l)) }));
  const candidates: { distance: number; color: string }[] = [];
  for (const endpoint of endpoints) {
    if (endpoint.ratio < min) continue;
    let good = endpoint.l,
      bad = original.l;
    for (let i = 0; i < 24; i++) {
      const mid = (good + bad) / 2;
      if (ratio(at(mid)) >= min) good = mid;
      else bad = mid;
    }
    candidates.push({ distance: Math.abs(good - original.l), color: at(good) });
  }
  candidates.sort((a, b) => a.distance - b.distance);
  return candidates[0]?.color ?? at(endpoints[0]!.ratio > endpoints[1]!.ratio ? 0 : 1);
}

/** Perceptual ΔE in OKLab, used to keep adjacent chart series distinct. */
export function deltaE(first: string, second: string): number {
  const lab = (color: string) => {
    const { l, c, h } = srgbToOklch(parseColor(color));
    return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
  };
  const a = lab(first),
    b = lab(second);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
