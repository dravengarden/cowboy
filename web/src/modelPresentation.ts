const PROVIDER_NOISE_TOKENS = new Set([
  "agy",
  "antigravity",
  "anthropic",
  "claude",
  "code",
  "codex",
  "deepseek",
  "gemini",
  "google",
  "openai",
  "vertex",
  "xai",
  "default",
  "auto",
]);

const EFFORT_SUFFIX_TOKENS = new Set(["max", "xhigh", "high", "medium", "med", "low", "minimal"]);

const RELEASE_NOISE_TOKENS = new Set(["latest", "preview", "exp", "experimental"]);
const VERSIONED_PREFIXES = new Set(["gpt", "grok"]);
const VERSIONED_MODIFIERS = new Set(["mini", "nano", "turbo"]);

function isVersionToken(token: string): boolean {
  return /^\d+(?:\.\d+)*$/.test(token);
}

function isDateStamp(token: string): boolean {
  return /^20\d{6}$/.test(token);
}

function isContextWindowToken(token: string): boolean {
  return /^\d+[mk]$/.test(token);
}

function modelTokens(rawModel: string | null | undefined): string[] {
  if (!rawModel) return [];
  let cleaned = rawModel
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, "");
  if (!cleaned) return [];
  const slashParts = cleaned.split("/").filter(Boolean);
  if (slashParts.length > 1) {
    const last = slashParts[slashParts.length - 1]!;
    cleaned = EFFORT_SUFFIX_TOKENS.has(last) ? slashParts[slashParts.length - 2]! : last;
  }
  const tokens = cleaned
    .split(/[\s_-]+/)
    .filter(
      (token) =>
        Boolean(token) &&
        !PROVIDER_NOISE_TOKENS.has(token) &&
        !RELEASE_NOISE_TOKENS.has(token) &&
        !isDateStamp(token) &&
        !isContextWindowToken(token),
    );
  while (tokens.length > 1 && EFFORT_SUFFIX_TOKENS.has(tokens[tokens.length - 1]!)) {
    tokens.pop();
  }
  return tokens;
}

/** Distill a raw model identifier into a compact, zero-redundancy token for
 * Desktop sidebar rows where the Provider logo is already visible. */
export function compactModelToken(rawModel: string | null | undefined): string {
  const tokens = modelTokens(rawModel);
  const compact = tokens.includes("orchestrator")
    ? tokens
        .filter((token) => token !== "pro")
        .map((token) => (token === "orchestrator" ? "orch" : token))
    : tokens;
  return compactTokenFromParts(compact);
}

function compactTokenFromParts(tokens: readonly string[]): string {
  if (tokens.length === 0) return "";
  if (VERSIONED_PREFIXES.has(tokens[0]!)) {
    if (tokens.length === 1) return "";
    const namedAfterPrefix = tokens.slice(1).filter((token) => !isVersionToken(token));
    if (namedAfterPrefix.length === 1 && !VERSIONED_MODIFIERS.has(namedAfterPrefix[0]!)) {
      return namedAfterPrefix[0]!;
    }
    return tokens.join("-");
  }
  const named = tokens.filter((token) => !isVersionToken(token));
  return (named.length > 0 ? named : tokens).join("-");
}

/** Dense display label, retaining meaningful model versions. */
export function compactModelDisplayLabel(rawModel: string | null | undefined): string {
  const raw = rawModel?.trim() ?? "";
  const tokens = modelTokens(raw);
  if (!tokens.length) return raw;
  const token = compactTokenFromParts(tokens);
  if (["sol", "astra", "luna"].includes(token)) {
    return token[0]!.toUpperCase() + token.slice(1);
  }
  if (
    /\bgemini\b/i.test(raw) &&
    /^\d+$/.test(tokens[0]!) &&
    tokens.slice(1).some((part) => !isVersionToken(part))
  ) {
    tokens.shift();
  }
  const words = tokens.join(" ").replace(/(\d) (\d)(?= |$)/g, "$1.$2");
  return words
    .split(" ")
    .map((word) => {
      if (word === "gpt") return "GPT";
      return word[0]!.toUpperCase() + word.slice(1);
    })
    .join(" ")
    .replace(/^GPT /, "GPT-");
}
