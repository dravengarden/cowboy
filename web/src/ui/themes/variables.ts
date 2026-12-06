import { nestedTokens } from "./resolve";
import { TOKEN_KEYS, type FlatTokens, type TokenKey } from "./types";

export function cssPropertyName(key: TokenKey): string {
  return `--cb-${key.replaceAll(".", "-")}`;
}

export function tokenVar(key: TokenKey): string {
  return `var(${cssPropertyName(key)})`;
}

export const CSS_TOKEN_VALUES = Object.fromEntries(
  TOKEN_KEYS.map((key) => [key, tokenVar(key)]),
) as FlatTokens;
export const CSS_TOKENS = nestedTokens(CSS_TOKEN_VALUES);
