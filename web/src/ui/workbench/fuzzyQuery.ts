export type FuzzyTerm = {
  kind: "term" | "exact" | "prefix" | "suffix" | "negate" | "facet" | "or";
  raw: string;
  value: string;
  key?: string;
  caseSensitive: boolean;
  operator?: "term" | "exact" | "prefix" | "suffix";
};

export interface FuzzyQuery {
  scope?: string;
  terms: FuzzyTerm[];
  groups: FuzzyTerm[][];
}

const scopes: Record<string, string> = {
  ">": "command",
  "@": "session",
  "#": "doc",
  ":": "setting",
  "/": "file",
};
const facets: Record<string, string> = {
  p: "provider",
  provider: "provider",
  m: "machine",
  machine: "machine",
  a: "account",
  account: "account",
  f: "folder",
  folder: "folder",
  is: "status",
  k: "kind",
  kind: "kind",
};

function parseTerm(raw: string): FuzzyTerm {
  let value = raw;
  const negative = value.startsWith("!");
  if (negative) value = value.slice(1);
  let operator: NonNullable<FuzzyTerm["operator"]> = "term";
  if (value.startsWith("'")) {
    operator = "exact";
    value = value.slice(1);
  } else if (value.startsWith("^")) {
    operator = "prefix";
    value = value.slice(1);
  } else if (value.endsWith("$")) {
    operator = "suffix";
    value = value.slice(0, -1);
  }
  const colon = value.indexOf(":");
  const key = operator === "term" && colon > 0 ? facets[value.slice(0, colon)] : undefined;
  if (key) value = value.slice(colon + 1);
  return {
    raw,
    value,
    kind: negative ? "negate" : key ? "facet" : operator,
    ...(key ? { key } : {}),
    operator: negative && operator === "term" ? "exact" : operator,
    caseSensitive: /\p{Lu}/u.test(value),
  };
}

export function parseFuzzyQuery(input: string): FuzzyQuery {
  const scope = scopes[input[0] ?? ""];
  const terms: FuzzyTerm[] = [];
  const groups: FuzzyTerm[][] = [];
  let join = false;
  for (const raw of (scope ? input.slice(1) : input).trim().split(/\s+/).filter(Boolean)) {
    if (raw === "|") {
      terms.push({ kind: "or", raw, value: raw, caseSensitive: false });
      join = groups.length > 0;
      continue;
    }
    const term = parseTerm(raw);
    terms.push(term);
    if (!term.value) continue;
    if (join) groups[groups.length - 1]?.push(term);
    else groups.push([term]);
    join = false;
  }
  return { ...(scope ? { scope } : {}), terms, groups };
}
