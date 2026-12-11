import type { Baseline } from "./failure-signals-scan.ts";
import { production, telemetryTransports } from "./failure-signals-scan.ts";
import { Command } from "./lib/command.ts";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Checker, Type } from "typescript/unstable/sync";
import type { Node, Expression, SourceFile } from "typescript/unstable/ast";

type Ast = typeof import("typescript/unstable/ast");

/** The pinned TypeScript 7 checker exposes its typed AST through native IPC.
 * Use Node for that API (its synchronous client needs Node's pipe handles).
 * This is a dev-only gate, not an evaluator runtime dependency. */
export async function responseBodyProblems(): Promise<string[]> {
  const result = await new Command("node", {
    args: ["--experimental-transform-types", fileURLToPath(import.meta.url), "--http-body-check"],
  }).output();
  if (!result.success)
    throw new Error(
      `HTTP body-reader scan failed: ${new TextDecoder().decode(result.stderr).slice(0, 1000)}`,
    );
  const report = JSON.parse(new TextDecoder().decode(result.stdout)) as {
    checked: number;
    problems: string[];
  };
  if (!report.checked || !Array.isArray(report.problems))
    throw new Error("HTTP body-reader scan did not finish");
  return report.problems;
}

const memberPattern =
  /\.\s*(json|text|blob|arrayBuffer|formData|bytes|body)\b|\[\s*["'](json|text|blob|arrayBuffer|formData|bytes|body)["']\s*\]/g;

function importedBodyReaders(ast: Ast, file: SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ast.isImportDeclaration(statement) ||
      !ast.isStringLiteral(statement.moduleSpecifier) ||
      !/(?:^|\/)httpClient(?:\.ts)?$/.test(statement.moduleSpecifier.text)
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ast.isNamedImports(bindings)) continue;
    for (const binding of bindings.elements)
      if ((binding.propertyName ?? binding.name).text === "apiReadBody")
        names.add(binding.name.text);
  }
  return names;
}

function withinBodyReader(
  ast: Ast,
  node: Node,
  receiver: Expression,
  source: string,
  readers: Set<string>,
): boolean {
  const text = (part: Node) => source.slice(part.pos, part.end).trim();
  let child = node;
  for (let parent = child.parent; parent; child = parent, parent = parent.parent) {
    if (
      ast.isCallExpression(parent) &&
      ast.isIdentifier(parent.expression) &&
      readers.has(parent.expression.text) &&
      parent.arguments[1] === child &&
      parent.arguments[0] &&
      text(parent.arguments[0]) === text(receiver)
    )
      return true;
  }
  return false;
}

function responseType(
  checker: Checker,
  type: Type | undefined,
  cache: Map<number, boolean>,
): boolean {
  if (!type) return false;
  type = checker.getNonNullableType(type) ?? type;
  const prior = cache.get(type.id);
  if (prior !== undefined) return prior;
  const properties = new Set(checker.getPropertiesOfType(type).map((property) => property.name));
  const response = ["status", "ok", "bodyUsed", "headers"].every((property) =>
    properties.has(property),
  );
  cache.set(type.id, response);
  return response;
}

function bodyMembers(ast: Ast, file: SourceFile, source: string) {
  return [...source.matchAll(memberPattern)].flatMap((match) => {
    const member = match[1] ?? match[2]!;
    const at = match.index! + match[0].lastIndexOf(member);
    const token = ast.getTokenAtPosition(file, at);
    const node = token.parent;
    if (!node) return [];
    if (
      (ast.isPropertyAccessExpression(node) && node.name.text === member) ||
      (ast.isElementAccessExpression(node) &&
        ast.isStringLiteral(node.argumentExpression) &&
        node.argumentExpression.text === member)
    )
      return [{ node, receiver: node.expression, member, at }];
    return [];
  });
}

async function scanResponseBodies(): Promise<{ checked: number; problems: string[] }> {
  const { API } = await import("typescript/unstable/sync");
  const ast = await import("typescript/unstable/ast");
  const config = resolve("web/tsconfig.json");
  const api = new API({ cwd: process.cwd() });
  try {
    const snapshot = api.updateSnapshot({ openProjects: [config] });
    try {
      const project = snapshot.getProject(config);
      if (!project) throw new Error("Web TypeScript project unavailable");
      const cache = new Map<number, boolean>();
      const problems: string[] = [];
      let checked = 0;
      for (const name of project.program.getSourceFileNames()) {
        const path = relative(process.cwd(), name);
        if (
          !path.startsWith("web/src/") ||
          !production(path) ||
          /[Bb]rowser(?:Checks|Conformance)?\.tsx?$|\.fixtures\.ts$/.test(path) ||
          path === "web/src/api/httpClient.ts"
        )
          continue;
        const source = readFileSync(name, "utf8");
        // Existing ingestion transports are exempt from product HTTP. Do
        // not exempt their product requests (e.g. the runtime identity probe).
        if (telemetryTransports.has(path) && !/\bapiFetch\b/.test(source)) continue;
        checked++;
        if (!source.match(memberPattern)) continue;
        const file = project.program.getSourceFile(name);
        if (!file) throw new Error(`Missing typed source: ${path}`);
        const readers = importedBodyReaders(ast, file);
        const members = bodyMembers(ast, file, source);
        const types = project.checker.getTypeAtLocation(members.map((member) => member.receiver));
        for (const [index, member] of members.entries()) {
          if (
            !responseType(project.checker, types[index], cache) ||
            withinBodyReader(ast, member.node, member.receiver, source, readers)
          )
            continue;
          const line = source.slice(0, member.at).split("\n").length;
          problems.push(
            `${path}:${line}: raw Response.${member.member}; use apiFetchJson/apiFetchText/apiReadBody`,
          );
        }
      }
      return { checked, problems };
    } finally {
      snapshot.dispose();
    }
  } finally {
    api.close();
  }
}

if (process.argv[2] === "--http-body-check")
  console.log(JSON.stringify(await scanResponseBodies()));

interface Diagnostic {
  code: string;
  filename: string;
  severity: string;
}

/** A real type-aware pass, kept separate from the dependency-free Nix
 * structure check. Never reinterpret a failed tool invocation as zero debt. */
export async function floatingPromises(): Promise<Baseline> {
  const result = await new Command("bun", {
    args: [
      "x",
      "--no-install",
      "oxlint",
      "--type-aware",
      "-c",
      "../tools/failure-signals-oxlint.json",
      "--format",
      "json",
      "src",
    ],
    cwd: "web",
  }).output();
  const raw = JSON.parse(new TextDecoder().decode(result.stdout)) as {
    diagnostics?: Diagnostic[];
    number_of_files?: number;
  };
  if (!result.success || !raw.number_of_files || !Array.isArray(raw.diagnostics)) {
    throw new Error("type-aware failure-signal scan did not finish");
  }
  const baseline: Baseline = {};
  for (const diagnostic of raw.diagnostics) {
    if (diagnostic.code !== "typescript(no-floating-promises)") continue;
    const path = `web/${diagnostic.filename}`;
    if (!production(path)) continue;
    const counts = (baseline[path] ??= {});
    counts.floating_promise = (counts.floating_promise ?? 0) + 1;
  }
  return baseline;
}
