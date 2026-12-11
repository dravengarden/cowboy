// Synchronous, display-only shell command preview tokenizer for collapsed tool
// cards and history rails. Reads the raw command verbatim (without waiting on
// mvdan/sh WASM or Prism's lazy highlighter chunk), tokenizes against the
// original line structure so comments and command positions stay accurate, and
// flattens line breaks into a compact single-flow stream with quiet `↵` markers.

import { BoundedTextMemo } from "./boundedTextMemo";

export type ShellPreviewTokenKind =
  | "command"
  | "keyword"
  | "flag"
  | "path"
  | "string"
  | "variable"
  | "operator"
  | "comment"
  | "heredoc"
  | "newline"
  | "plain";

export interface ShellPreviewToken {
  kind: ShellPreviewTokenKind;
  text: string;
}

export interface ShellPreview {
  tokens: readonly ShellPreviewToken[];
  truncated: boolean;
}

const DEFAULT_MAX_PREVIEW_CHARS = 2_000;
const MAX_UNWRAP_INPUT_CHARS = 64 * 1024;
const PREVIEW_CACHE_LIMIT = 256;

const SHELL_BINARY_RE = /^(?:\/[^\s/]+)*\/?(?:ba|z|k|da)?sh(?:-[\w.-]+)?$/u;
const LAUNCHER_PREFIX_RE =
  /^(?:(?:\/usr\/bin\/)?env\s+(?:(?:-u|--unset|-C|--chdir)\s+[^\s]+\s+|-[^\s]+\s+|[A-Za-z_][A-Za-z0-9_]*=[^\s]*\s+)*)?(?:\/[^\s/]+)*\/?(?:ba|z|k|da)?sh(?:-[\w.-]+)?\s+/u;

const RESERVED_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "in",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "function",
  "select",
  "time",
  "export",
  "local",
  "readonly",
  "unset",
  "return",
  "exit",
  "{",
  "}",
  "!",
]);

// Keywords after which the next word is still in command position.
const COMMAND_AFTER_KEYWORD = new Set([
  "if",
  "then",
  "else",
  "elif",
  "while",
  "until",
  "do",
  "time",
  "!",
  "{",
]);

// Command prefixes that keep the following executable in command position.
const COMMAND_WRAPPERS = new Set(["exec", "command", "nohup"]);

// Trailing tokens where a following newline is structural continuation rather
// than an independent statement boundary.
const CONTINUATION_BEFORE_NEWLINE = new Set([
  "|",
  "||",
  "&&",
  "|&",
  ";",
  "(",
  "{",
  "then",
  "do",
  "else",
  "elif",
]);

const CONTINUATION_LINE_START_RE =
  /^(?:&&|\|\||\|&|\||;|[)}]|(?:then|do|else|elif|fi|done|esac)(?:$|\s|;))/u;

const ASSIGN_WORD_RE = /^([A-Za-z_][A-Za-z0-9_]*=)(.*)$/u;
const FLAG_ASSIGN_RE = /^(--?[A-Za-z0-9?][\w.-]*=)(.+)$/u;
const FLAG_WORD_RE = /^--?[A-Za-z0-9?][\w.-]*$/u;
const PATH_WORD_RE =
  /^(?:(?:https?|ssh|postgresql|postgres|sqlite|file):\/\/|~\/|\.{1,2}\/|\/)[^\s]+$|^[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._:@+-]+)+\/?$/u;

const REDIR_OR_OP_RE =
  /^(?:\d+>&\d+|\d+>&-|\d+>>|\d+>|\d+<|&>>|&>|<<<|<<-|<<|>>|<>|>&|<&|\|\||&&|\|&|;;|\||;|&|>|<|\(|\))/u;

const COMMAND_RESET_OPS = new Set(["|", "||", "&&", "|&", ";", ";;", "&", "("]);

const previewCache = new BoundedTextMemo<ShellPreview>(PREVIEW_CACHE_LIMIT, 4 * 1024 * 1024);

/** Extract the raw shell command string from an ACP tool's `rawInput`, or null
 *  when the call carries no command (e.g. `Continue <command_id>`). */
export function extractRawShellCommand(rawInput: unknown): string | null {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    return null;
  }
  const input = rawInput as Record<string, unknown>;
  const raw = input["command"] ?? input["cmd"];
  if (typeof raw === "string") {
    return raw.trim().length > 0 ? raw : null;
  }
  if (Array.isArray(raw) && raw.length > 0) {
    const argv = raw.map(String);
    const unwrappedArgv = unwrapShellArgv(argv);
    if (unwrappedArgv !== null) {
      return unwrappedArgv.trim().length > 0 ? unwrappedArgv : null;
    }
    const joined = argv.join(" ");
    return joined.trim().length > 0 ? joined : null;
  }
  return null;
}

function unwrapShellArgv(argv: readonly string[]): string | null {
  let index = 0;
  if (argv[index] === "env" || argv[index] === "/usr/bin/env") {
    index += 1;
    while (index < argv.length) {
      const arg = argv[index]!;
      if (arg === "-u" || arg === "--unset" || arg === "-C" || arg === "--chdir") {
        index += 2;
        continue;
      }
      if (arg === "--") {
        index += 1;
        break;
      }
      if (arg.startsWith("-") || ASSIGN_WORD_RE.test(arg)) {
        index += 1;
        continue;
      }
      break;
    }
  }
  const binary = argv[index];
  if (!binary || !SHELL_BINARY_RE.test(binary)) return null;
  index += 1;
  let sawCommandFlag = false;
  while (index < argv.length) {
    const arg = argv[index]!;
    if (arg === "-o" || arg === "+o") {
      index += 2;
      continue;
    }
    if (/^-[A-Za-z]+$/u.test(arg)) {
      if (arg.includes("c")) sawCommandFlag = true;
      index += 1;
      if (sawCommandFlag) break;
      continue;
    }
    if (arg === "--login" || arg === "--noprofile" || arg === "--norc") {
      index += 1;
      continue;
    }
    break;
  }
  if (!sawCommandFlag || index !== argv.length - 1) return null;
  return argv[index] ?? null;
}

function parseSingleShellWord(
  source: string,
  start: number,
): { value: string; end: number } | null {
  let i = start;
  let out = "";
  let consumedAny = false;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") break;
    if (ch === "'") {
      consumedAny = true;
      const close = source.indexOf("'", i + 1);
      if (close === -1) return null;
      out += source.slice(i + 1, close);
      i = close + 1;
      continue;
    }
    if (ch === "$" && source[i + 1] === "'") {
      consumedAny = true;
      i += 2;
      let closed = false;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === "'") {
          i += 1;
          closed = true;
          break;
        }
        if (cur === "\\" && i + 1 < source.length) {
          const next = source[i + 1]!;
          out += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next;
          i += 2;
          continue;
        }
        out += cur;
        i += 1;
      }
      if (!closed) return null;
      continue;
    }
    if (ch === '"') {
      consumedAny = true;
      i += 1;
      let closed = false;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === '"') {
          i += 1;
          closed = true;
          break;
        }
        if (cur === "\\" && i + 1 < source.length) {
          const next = source[i + 1]!;
          if (next === "\n") {
            i += 2;
            continue;
          }
          if (next === "$" || next === "`" || next === '"' || next === "\\") {
            out += next;
            i += 2;
            continue;
          }
        }
        out += cur;
        i += 1;
      }
      if (!closed) return null;
      continue;
    }
    if (ch === "\\" && i + 1 < source.length) {
      consumedAny = true;
      const next = source[i + 1]!;
      if (next !== "\n") out += next;
      i += 2;
      continue;
    }
    if (/[;&|<>()]/u.test(ch)) return null;
    consumedAny = true;
    out += ch;
    i += 1;
  }
  return consumedAny ? { value: out, end: i } : null;
}

/** Synchronously unwrap a transparent outer shell launcher (`bash -lc '...'`,
 *  `/nix/store/.../bin/bash -lc "..."`). Leaves chained or ambiguous commands
 *  untouched. */
export function unwrapShellLauncher(command: string): string {
  let current = command.trim();
  if (!current || current.length > MAX_UNWRAP_INPUT_CHARS) return current;
  for (let depth = 0; depth < 2; depth += 1) {
    const prefix = LAUNCHER_PREFIX_RE.exec(current);
    if (!prefix) break;
    let cursor = prefix[0].length;
    let sawCommandFlag = false;
    while (cursor < current.length) {
      const rest = current.slice(cursor);
      const optArg = /^(?:[+-]o\s+[^\s]+\s+)/u.exec(rest);
      if (optArg) {
        cursor += optArg[0].length;
        continue;
      }
      const longFlag = /^--(?:login|noprofile|norc)\s+/u.exec(rest);
      if (longFlag) {
        cursor += longFlag[0].length;
        continue;
      }
      const shortFlag = /^(-[A-Za-z]+)\s+/u.exec(rest);
      if (shortFlag) {
        cursor += shortFlag[0].length;
        if (shortFlag[1]!.includes("c")) {
          sawCommandFlag = true;
          break;
        }
        continue;
      }
      break;
    }
    if (!sawCommandFlag) break;
    const word = parseSingleShellWord(current, cursor);
    if (!word || current.slice(word.end).trim().length > 0) break;
    const unwrapped = word.value.trim();
    if (!unwrapped) break;
    current = unwrapped;
  }
  return current;
}

interface HeredocSpec {
  delimiter: string;
  stripTabs: boolean;
}

interface LexerState {
  tokens: ShellPreviewToken[];
  expectCommand: boolean;
  atWordBoundary: boolean;
  lastNonWsKind: ShellPreviewTokenKind | null;
  lastNonWsText: string;
  pendingHeredocs: HeredocSpec[];
  activeHeredoc: HeredocSpec | null;
}

function pushToken(state: LexerState, kind: ShellPreviewTokenKind, text: string): void {
  if (!text) return;
  const previous = state.tokens.at(-1);
  if (kind === "plain" && text === " ") {
    if (!previous || previous.kind === "newline") return;
    if (previous.kind === "plain" && previous.text.endsWith(" ")) return;
  }
  if (kind === "newline") {
    if (!previous || previous.kind === "newline") return;
    if (previous.kind === "plain" && previous.text === " ") state.tokens.pop();
  }
  const mergedTarget = state.tokens.at(-1);
  if (mergedTarget && mergedTarget.kind === kind && kind === "plain") {
    mergedTarget.text += text;
  } else {
    state.tokens.push({ kind, text });
  }
  if (kind !== "plain" || text.trim().length > 0) {
    state.lastNonWsKind = kind;
    state.lastNonWsText = text;
  }
}

function readHeredocDelimiter(source: string, start: number): string | null {
  let i = start;
  while (i < source.length && (source[i] === " " || source[i] === "\t")) i += 1;
  if (i >= source.length || source[i] === "\n") return null;
  let delimiter = "";
  while (i < source.length) {
    const ch = source[i]!;
    if (/[\s;&|<>()]/u.test(ch)) break;
    if (ch === "'" || ch === '"') {
      const close = source.indexOf(ch, i + 1);
      if (close === -1) return null;
      delimiter += source.slice(i + 1, close);
      i = close + 1;
      continue;
    }
    if (ch === "\\" && i + 1 < source.length) {
      delimiter += source[i + 1]!;
      i += 2;
      continue;
    }
    delimiter += ch;
    i += 1;
  }
  return delimiter || null;
}

function scanQuotedString(source: string, start: number, state: LexerState): number {
  const ansi = source[start] === "$" && source[start + 1] === "'";
  const quote = ansi ? "'" : source[start]!;
  let i = ansi ? start + 2 : start + 1;
  let segment = ansi ? "$'" : quote;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\" && (quote === '"' || ansi) && i + 1 < source.length) {
      if (source[i + 1] === "\n") {
        // Line continuation inside double quotes collapses cleanly.
        i += 2;
        while (i < source.length && (source[i] === " " || source[i] === "\t")) i += 1;
        continue;
      }
      segment += ch + source[i + 1]!;
      i += 2;
      continue;
    }
    if (ch === "\n") {
      if (segment) pushToken(state, "string", segment);
      segment = "";
      while (i < source.length && (source[i] === "\n" || source[i] === " " || source[i] === "\t")) {
        i += 1;
      }
      if (i < source.length) pushToken(state, "newline", "\n");
      continue;
    }
    segment += ch;
    i += 1;
    if (ch === quote) break;
  }
  if (segment) pushToken(state, "string", segment);
  state.expectCommand = false;
  state.atWordBoundary = false;
  return i;
}

function classifyAndEmitWord(word: string, state: LexerState): void {
  const assign = ASSIGN_WORD_RE.exec(word);
  if (
    assign &&
    (state.expectCommand ||
      state.lastNonWsText === "export" ||
      state.lastNonWsText === "local" ||
      state.lastNonWsText === "readonly" ||
      state.lastNonWsText === "env")
  ) {
    const lhs = assign[1]!;
    const rhs = assign[2]!;
    pushToken(state, "variable", lhs);
    if (rhs) {
      pushToken(state, PATH_WORD_RE.test(rhs) ? "path" : "plain", rhs);
    }
    state.atWordBoundary = false;
    return;
  }

  if (
    RESERVED_KEYWORDS.has(word) &&
    (state.expectCommand ||
      word === "in" ||
      word === "then" ||
      word === "do" ||
      word === "done" ||
      word === "fi" ||
      word === "else" ||
      word === "elif" ||
      word === "esac" ||
      word === "}")
  ) {
    pushToken(state, "keyword", word);
    state.expectCommand = COMMAND_AFTER_KEYWORD.has(word);
    state.atWordBoundary = false;
    return;
  }

  if (state.expectCommand) {
    pushToken(state, "command", word);
    state.expectCommand = COMMAND_WRAPPERS.has(word);
    state.atWordBoundary = false;
    return;
  }

  const flagAssign = FLAG_ASSIGN_RE.exec(word);
  if (flagAssign) {
    const flagPart = flagAssign[1]!;
    const valuePart = flagAssign[2]!;
    pushToken(state, "flag", flagPart);
    pushToken(state, PATH_WORD_RE.test(valuePart) ? "path" : "plain", valuePart);
    state.atWordBoundary = false;
    return;
  }

  if (FLAG_WORD_RE.test(word)) {
    pushToken(state, "flag", word);
    state.atWordBoundary = false;
    return;
  }

  if (PATH_WORD_RE.test(word)) {
    pushToken(state, "path", word);
    state.atWordBoundary = false;
    return;
  }

  pushToken(state, "plain", word);
  state.atWordBoundary = false;
}

function scanHeredocLine(source: string, start: number, state: LexerState): number {
  const nl = source.indexOf("\n", start);
  const lineEnd = nl === -1 ? source.length : nl;
  const rawLine = source.slice(start, lineEnd);
  const spec = state.activeHeredoc!;
  const candidate = spec.stripTabs ? rawLine.replace(/^\t+/u, "") : rawLine;
  if (candidate === spec.delimiter) {
    pushToken(state, "operator", candidate);
    state.activeHeredoc = state.pendingHeredocs.shift() ?? null;
    state.expectCommand = state.activeHeredoc === null;
  } else {
    const compact = rawLine.trim().replace(/[ \t]+/gu, " ");
    if (compact) pushToken(state, "heredoc", compact);
  }
  if (nl === -1) return source.length;
  let next = nl + 1;
  // Collapse blank lines inside heredoc so empty gaps don't produce repeated ↵.
  while (next < source.length && source[next] === "\n") next += 1;
  if (next < source.length) pushToken(state, "newline", "\n");
  return next;
}

function scanNewline(source: string, start: number, state: LexerState): number {
  let i = start;
  if (state.pendingHeredocs.length > 0) {
    i += 1;
    while (i < source.length && source[i] === "\n") i += 1;
    state.activeHeredoc = state.pendingHeredocs.shift() ?? null;
    if (i < source.length) pushToken(state, "newline", "\n");
    return i;
  }
  while (i < source.length && (source[i] === "\n" || source[i] === " " || source[i] === "\t")) {
    i += 1;
  }
  if (i >= source.length) return i;
  const rest = source.slice(i);
  const isStructuralBreak =
    (state.lastNonWsKind === "operator" || state.lastNonWsKind === "keyword") &&
    CONTINUATION_BEFORE_NEWLINE.has(state.lastNonWsText);
  if (isStructuralBreak || CONTINUATION_LINE_START_RE.test(rest)) {
    pushToken(state, "plain", " ");
  } else {
    pushToken(state, "newline", "\n");
  }
  state.expectCommand = true;
  state.atWordBoundary = true;
  return i;
}

function scanNextShellToken(source: string, i: number, state: LexerState): number {
  const ch = source[i]!;
  if (ch === " " || ch === "\t") {
    let end = i;
    while (end < source.length && (source[end] === " " || source[end] === "\t")) end += 1;
    pushToken(state, "plain", " ");
    state.atWordBoundary = true;
    return end;
  }
  if (ch === "\\" && source[i + 1] === "\n") {
    let end = i + 2;
    while (end < source.length && (source[end] === " " || source[end] === "\t")) end += 1;
    pushToken(state, "plain", " ");
    state.atWordBoundary = true;
    return end;
  }
  if (ch === "\n") return scanNewline(source, i, state);
  if (ch === "#" && state.atWordBoundary) {
    const nl = source.indexOf("\n", i);
    const end = nl === -1 ? source.length : nl;
    pushToken(state, "comment", source.slice(i, end).trimEnd());
    return end;
  }
  if (ch === "'" || ch === '"' || (ch === "$" && source[i + 1] === "'")) {
    return scanQuotedString(source, i, state);
  }
  if (ch === "$" && source[i + 1] === "(") {
    pushToken(state, "operator", "$(");
    state.expectCommand = true;
    state.atWordBoundary = true;
    return i + 2;
  }
  if (ch === "$") {
    const variableMatch = /^\$(?:\{[^}\n]*\}?|[A-Za-z_][A-Za-z0-9_]*|[0-9?*@#$!-])/u.exec(
      source.slice(i),
    );
    if (variableMatch) {
      pushToken(state, "variable", variableMatch[0]);
      state.expectCommand = false;
      state.atWordBoundary = false;
      return i + variableMatch[0].length;
    }
  }
  const opMatch = REDIR_OR_OP_RE.exec(source.slice(i));
  if (opMatch) {
    const op = opMatch[0];
    pushToken(state, "operator", op);
    const next = i + op.length;
    if (op === "<<" || op === "<<-") {
      const delimiter = readHeredocDelimiter(source, next);
      if (delimiter) state.pendingHeredocs.push({ delimiter, stripTabs: op === "<<-" });
    }
    if (COMMAND_RESET_OPS.has(op)) state.expectCommand = true;
    state.atWordBoundary = true;
    return next;
  }
  let end = i;
  while (end < source.length) {
    const cur = source[end]!;
    if (cur === "\\" && end + 1 < source.length && source[end + 1] !== "\n") {
      end += 2;
      continue;
    }
    if (/[\s'"|&;<>()]/u.test(cur)) break;
    if (cur === "$" && (source[end + 1] === "(" || source[end + 1] === "'")) break;
    end += 1;
  }
  if (end === i) {
    pushToken(state, "plain", source[i]!);
    state.atWordBoundary = false;
    return i + 1;
  }
  classifyAndEmitWord(source.slice(i, end), state);
  return end;
}

/** Tokenize a raw shell command into a compact, flattened semantic preview. */
export function tokenizeShellPreview(
  rawCommand: string,
  maxChars = DEFAULT_MAX_PREVIEW_CHARS,
): ShellPreview {
  const normalized = unwrapShellLauncher(rawCommand)
    .replace(/\r\n?/gu, "\n")
    .replace(/^(?:[ \t]*\n)+/u, "")
    .trimEnd();
  if (!normalized) return { tokens: [], truncated: false };

  const truncated = normalized.length > maxChars;
  const source = truncated ? normalized.slice(0, maxChars) : normalized;
  const state: LexerState = {
    tokens: [],
    expectCommand: true,
    atWordBoundary: true,
    lastNonWsKind: null,
    lastNonWsText: "",
    pendingHeredocs: [],
    activeHeredoc: null,
  };

  let i = 0;
  while (i < source.length) {
    i =
      state.activeHeredoc !== null
        ? scanHeredocLine(source, i, state)
        : scanNextShellToken(source, i, state);
  }

  // Trim trailing whitespace/newline artifacts produced right at maxChars.
  while (state.tokens.length > 0) {
    const tail = state.tokens.at(-1)!;
    if (tail.kind === "newline" || (tail.kind === "plain" && !tail.text.trim())) {
      state.tokens.pop();
    } else {
      break;
    }
  }

  return { tokens: state.tokens, truncated };
}

/** Bounded LRU-cached preview tokens for fast transcript scrolling and re-renders. */
export function getCachedShellPreview(rawCommand: string): ShellPreview {
  // A 2,000-character projection must not keep a multi-megabyte raw command
  // alive after its source transcript is gone. Render it normally, uncached.
  if (rawCommand.length > MAX_UNWRAP_INPUT_CHARS) return tokenizeShellPreview(rawCommand);
  const existing = previewCache.get(rawCommand);
  if (existing) return existing;
  const computed = tokenizeShellPreview(rawCommand);
  const textBytes = computed.tokens.reduce((total, token) => total + token.text.length * 2, 0);
  previewCache.set(rawCommand, computed, textBytes);
  return computed;
}

/** Flattened plain-text summary using the exact same preview tokenization. */
export function flattenShellCommandText(
  rawCommand: string,
  maxChars = DEFAULT_MAX_PREVIEW_CHARS,
): string {
  const preview =
    maxChars === DEFAULT_MAX_PREVIEW_CHARS
      ? getCachedShellPreview(rawCommand)
      : tokenizeShellPreview(rawCommand, maxChars);
  const text = preview.tokens
    .map((token) => (token.kind === "newline" ? " ↵ " : token.text))
    .join("");
  return preview.truncated && text ? `${text}…` : text;
}
