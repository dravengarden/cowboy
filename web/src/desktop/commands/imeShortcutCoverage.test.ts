import { test } from "bun:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const EXCLUDED_FILE_RE =
  /(?:\.test\.(?:ts|tsx)|\.stories\.(?:ts|tsx)|BrowserConformance\.tsx|BrowserChecks\.tsx|BrowserFixture\.tsx|Fixture\.tsx)$/;

function isProductionWebFile(relPath: string): boolean {
  return relPath.startsWith("web/src/") && !EXCLUDED_FILE_RE.test(relPath);
}

/** Replaces JS/TS comments with spaces (preserving newlines). When
 * `blankStrings` is true, string/template literal contents are also blanked. */
function stripCommentsAndStrings(source: string, blankStrings: boolean): string {
  const out: string[] = [];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      out.push("  ");
      i += 2;
      while (i < n && source[i] !== "\n") {
        out.push(" ");
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out.push("  ");
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        out.push(source[i] === "\n" ? "\n" : " ");
        i += 1;
      }
      if (i < n) {
        out.push("  ");
        i += 2;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out.push(blankStrings ? " " : ch);
      i += 1;
      while (i < n) {
        const cur = source[i];
        if (cur === "\\") {
          out.push(blankStrings ? "  " : `${cur}${source[i + 1] ?? ""}`);
          i += 2;
          continue;
        }
        if (cur === quote) {
          out.push(blankStrings ? " " : cur);
          i += 1;
          break;
        }
        out.push(blankStrings ? (cur === "\n" ? "\n" : " ") : cur);
        i += 1;
      }
      continue;
    }
    out.push(ch!);
    i += 1;
  }
  return out.join("");
}

const src = fileURLToPath(new URL("../../", import.meta.url));

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function scannedFile(file: string): boolean {
  const path = relative(src, file);
  return (
    isProductionWebFile(`web/src/${path}`) &&
    !/\.test\.|BrowserConformance|\.d\.ts$/.test(path) &&
    path !== "desktop/commands/keyIntent.ts" &&
    path !== "imeKey.ts" &&
    // The editor/Vim runtime owns native composition and Insert mappings,
    // not application shortcut dispatch.
    !path.startsWith("desktop/vim/")
  );
}

type Finding = { readonly line: number; readonly reason: string };

function shortcutFindings(source: string): Finding[] {
  const commentsRemoved = stripCommentsAndStrings(source, false);
  const codeOnly = stripCommentsAndStrings(source, true);
  const findings: Finding[] = [];
  const scan = (code: string, pattern: RegExp, reason: string) => {
    for (const match of code.matchAll(pattern)) {
      const line = code.slice(0, match.index).split("\n").length;
      findings.push({ line, reason });
    }
  };
  scan(
    codeOnly,
    /\bkeyCode\s*={2,3}\s*229\b|\b229\s*={2,3}\s*(?:[\w$]+\s*\??\.\s*)*keyCode\b/g,
    "raw 229 guard: classify with desktopKeyIntent or desktopImeOwnsKey",
  );

  // Check shortcut resolvers as well as actual listeners: extracting the
  // branch to a function called by onKeyDown must not bypass this gate.
  // Resolved keys (including intent.key) are intentionally not raw events.
  const rawKey = String.raw`\b(?:event|e|ev|evt|keyEvent|keyboardEvent|nativeEvent|native)\s*(?:\??\.\s*nativeEvent\s*)?(?:\??\.\s*key\b|\[\s*["']key["']\s*\])(?:\s*\??\.\s*to(?:Lower|Upper)Case\(\s*\))?`;
  const letter = String.raw`["'][A-Za-z0-9]["']`;
  const comparison = String.raw`\s*(?:={2,3}|!={1,2})\s*`;
  scan(
    commentsRemoved,
    new RegExp(
      `${rawKey}${comparison}${letter}|${letter}${comparison}${rawKey}|\\bswitch\\s*\\(\\s*${rawKey}\\s*\\)`,
      "g",
    ),
    "raw KeyboardEvent.key shortcut: resolve the physical key with the shared classifier",
  );
  return findings;
}

test("the IME shortcut scan detects raw key guards and ignores resolved keys and comments", () => {
  for (const source of [
    "if (event.keyCode === 229) return;",
    "if (e.nativeEvent.keyCode == 229) return;",
    "if (229 === event.keyCode) return;",
    'onKeyDown={(e) => { if (e.key === "r") toggle(); }}',
    'if (event.key.toLowerCase() === "j") move();',
    'if ("1" === event.key) select();',
    'if (event.key !== "g") return;',
    'switch (e.key) { case "x": remove(); }',
    'if (event["key"] === "f") follow();',
  ]) {
    assert.equal(shortcutFindings(source).length, 1, source);
  }
  for (const source of [
    '// event.keyCode === 229\n/* if (e.key === "r") toggle(); */',
    'const key = shortcutKey(e.nativeEvent); if (key === "r") toggle();',
    'if (intent.owner === "command" && intent.key === "j") move();',
    'if (event.code === "KeyJ") move();',
  ]) {
    assert.deepEqual(shortcutFindings(source), [], source);
  }
});

const files = [
  ...sourceFiles(join(src, "desktop")),
  join(src, "ui/workbench/FuzzyPicker.tsx"),
  join(src, "WorkspacePicker.tsx"),
  join(src, "SessionContextPicker.tsx"),
]
  .filter(scannedFile)
  .sort();

test("Desktop production shortcut handlers never bind raw letters or reject idle CJK by 229", () => {
  const violations = files.flatMap((file) =>
    shortcutFindings(readFileSync(file, "utf8")).map(
      ({ line, reason }) => `${relative(src, file)}:${line}: ${reason}`,
    ),
  );
  assert.deepEqual(violations, [], violations.join("\n"));
});
