// Canonical, content-free signal schema shared by generation and the gate.
export type FieldKind = "scalar" | "string" | "integer" | "number" | "boolean";
export type Level = "debug" | "info" | "warning" | "error";
export interface SignalDefinition {
  level: Level;
  channel: "tracing" | "local" | "ui" | "otlp" | "shared";
  owner: string;
  disposition: "fix" | "budget" | "info" | "wontfix";
  description: string;
  fields: Record<string, FieldKind>;
  fingerprint: string[];
  legacy_name?: string;
  budget?: number; // events per day
  locked_by?: string[];
  retired?: boolean;
  retired_reason?: string;
  wontfix_reason?: string;
}
export interface Registry {
  schema: 1;
  ui_domains: string[];
  projection: Record<string, string>;
  codes: Record<string, SignalDefinition>;
}
export const registryPath = "observability/signal-codes.toml";
const codePattern = /^[a-z][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/;
const fieldPattern = /^[a-zA-Z_][a-zA-Z0-9_.]{0,63}$/;
const kinds = new Set<FieldKind>(["scalar", "string", "integer", "number", "boolean"]);
export const levels: readonly Level[] = ["debug", "info", "warning", "error"];

export function identifier(code: string): string {
  return code
    .split(/[._-]/)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function requireCondition(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function text(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 240 &&
    !/[\x00-\x1f]/.test(value)
  );
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(text) && new Set(value).size === value.length;
}
function validateDefinition(
  code: string,
  raw: unknown,
  projection: Record<string, unknown>,
): asserts raw is SignalDefinition {
  requireCondition(record(raw), `${code}: invalid definition`);
  const allowed = new Set([
    "level",
    "channel",
    "owner",
    "disposition",
    "description",
    "fields",
    "fingerprint",
    "legacy_name",
    "budget",
    "locked_by",
    "retired",
    "retired_reason",
    "wontfix_reason",
  ]);
  requireCondition(
    Object.keys(raw).every((key) => allowed.has(key)),
    `${code}: unknown property`,
  );
  requireCondition(levels.includes(raw.level as Level), `${code}: invalid level`);
  requireCondition(
    ["tracing", "local", "ui", "otlp", "shared"].includes(raw.channel as string),
    `${code}: invalid channel`,
  );
  requireCondition(
    text(raw.owner) && text(raw.description),
    `${code}: missing owner or description`,
  );
  requireCondition(
    ["fix", "budget", "info", "wontfix"].includes(raw.disposition as string),
    `${code}: invalid disposition`,
  );
  requireCondition(record(raw.fields), `${code}: missing field schema`);
  for (const [field, kind] of Object.entries(raw.fields)) {
    requireCondition(
      fieldPattern.test(field) && kinds.has(kind as FieldKind),
      `${code}: invalid field ${field}`,
    );
    if (raw.channel === "tracing")
      requireCondition(
        typeof projection[field] === "string",
        `${code}: field ${field} has no projection`,
      );
  }
  requireCondition(
    strings(raw.fingerprint) &&
      raw.fingerprint.every((field) => Object.hasOwn(raw.fields as object, field)),
    `${code}: invalid fingerprint`,
  );
  requireCondition(
    raw.budget === undefined || (Number.isFinite(raw.budget) && Number(raw.budget) >= 0),
    `${code}: invalid budget`,
  );
  requireCondition(
    raw.disposition !== "budget" || typeof raw.budget === "number",
    `${code}: missing budget`,
  );
  requireCondition(
    raw.disposition !== "wontfix" || text(raw.wontfix_reason),
    `${code}: missing wontfix reason`,
  );
  requireCondition(
    raw.retired === undefined || typeof raw.retired === "boolean",
    `${code}: invalid retirement`,
  );
  requireCondition(!raw.retired || text(raw.retired_reason), `${code}: missing retirement reason`);
  requireCondition(
    raw.locked_by === undefined || strings(raw.locked_by),
    `${code}: invalid locked_by`,
  );
  requireCondition(
    raw.legacy_name === undefined ||
      (raw.channel === "otlp" &&
        typeof raw.legacy_name === "string" &&
        /^[a-z][a-z0-9_-]*$/.test(raw.legacy_name)),
    `${code}: invalid legacy alias`,
  );
}

export function parseRegistry(source: string): Registry {
  const raw = Bun.TOML.parse(source) as unknown;
  requireCondition(
    record(raw) && raw.schema === 1 && record(raw.codes) && record(raw.projection),
    "invalid signal registry schema",
  );
  requireCondition(
    Object.keys(raw).every((key) => ["schema", "codes", "projection", "ui_domains"].includes(key)),
    "unknown registry key",
  );
  for (const [field, attribute] of Object.entries(raw.projection)) {
    requireCondition(
      fieldPattern.test(field) && typeof attribute === "string" && codePattern.test(attribute),
      `invalid projection: ${field}`,
    );
  }
  const names = new Set<string>();
  const identifiers = new Set<string>();
  for (const [code, definition] of Object.entries(raw.codes)) {
    requireCondition(codePattern.test(code) && code.length <= 96, `invalid signal code: ${code}`);
    validateDefinition(code, definition, raw.projection);
    requireCondition(
      !names.has(code) && !identifiers.has(identifier(code)),
      `duplicate signal: ${code}`,
    );
    names.add(code);
    identifiers.add(identifier(code));
    if (definition.legacy_name) {
      requireCondition(
        !names.has(definition.legacy_name),
        `duplicate alias: ${definition.legacy_name}`,
      );
      names.add(definition.legacy_name);
    }
  }
  const domains = new Set(
    Object.entries(raw.codes)
      .filter(
        ([, row]) =>
          (row as SignalDefinition).channel === "ui" ||
          (row as SignalDefinition).channel === "shared",
      )
      .map(([code]) => code.split(".")[0]!),
  );
  requireCondition(
    strings(raw.ui_domains) &&
      raw.ui_domains.length === domains.size &&
      raw.ui_domains.every((domain) => domains.has(domain)),
    "UI domains must list the registered domains exactly once",
  );
  requireCondition(
    Object.hasOwn(raw.codes, "signals.unknown_code"),
    "unknown-code signal is mandatory",
  );
  return raw as unknown as Registry;
}

export function ordered(registry: Registry): [string, SignalDefinition][] {
  return Object.entries(registry.codes).sort(([a], [b]) => a.localeCompare(b));
}
export function uiDefinitions(registry: Registry): [string, SignalDefinition][] {
  return ordered(registry).filter(([, row]) => row.channel === "ui" || row.channel === "shared");
}
