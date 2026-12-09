import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parsers } from "../web/node_modules/prettier/plugins/typescript.mjs";

export function files(dir = "web/src"): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
    )
    .filter((path) => /\.tsx?$/.test(path));
}

export function parse(source: string, filepath = "file.tsx") {
  return parsers.typescript.parse(source, { filepath });
}

export function walk(node: any, visit: (node: any) => void) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
  } else if (typeof node.type === "string") {
    visit(node);
    for (const [key, child] of Object.entries(node)) {
      if (!["loc", "range", "comments", "tokens"].includes(key)) walk(child, visit);
    }
  }
}

const layout = new Set(
  "getBoundingClientRect getClientRects getComputedStyle offsetTop offsetLeft offsetWidth offsetHeight offsetParent clientWidth clientHeight scrollTop scrollHeight innerText focus scrollIntoView".split(
    " ",
  ),
);
const name = (node: any) => node?.name ?? node?.value;
export function scan(source: string, file: string) {
  const ast = parse(source, file);
  const findings: { rule_id: string; scope: string; line: number }[] = [];
  const helpers = new Map<string, any[]>();
  const register = (id: string, body: any) => {
    if (id) helpers.set(id, [...(helpers.get(id) ?? []), body]);
  };
  const aliases = new Set(["Collapse"]);
  const namespaces = new Set<string>();
  const add = (rule_id: string, node: any, kind: string) =>
    findings.push({ rule_id, scope: file + "#" + kind, line: node.loc.start.line });
  walk(ast, (n) => {
    if (n.type === "FunctionDeclaration") register(n.id?.name, n);
    if (
      n.type === "VariableDeclarator" &&
      ["ArrowFunctionExpression", "FunctionExpression"].includes(n.init?.type)
    )
      register(n.id?.name, n.init);
    if (n.type === "ImportDeclaration" && n.source.value.startsWith("@mui/")) {
      for (const s of n.specifiers) {
        if (s.type === "ImportNamespaceSpecifier") namespaces.add(s.local.name);
        if (s.imported?.name === "Collapse" || n.source.value.endsWith("/Collapse"))
          aliases.add(s.local.name);
      }
    }
  });
  walk(ast, (n) => {
    if (n.type === "CallExpression" && ["sort", "toSorted"].includes(name(n.callee.property))) {
      const arg = n.arguments[0];
      walk(arg?.type === "Identifier" ? helpers.get(arg.name) : arg, (child) => {
        if (child.type === "MemberExpression" && layout.has(name(child.property)))
          add("PERF-ST-01", child, name(child.property));
        if (child.type === "CallExpression" && layout.has(name(child.callee)))
          add("PERF-ST-01", child, name(child.callee));
      });
    }
    if (
      n.type === "JSXOpeningElement" &&
      (aliases.has(name(n.name)) ||
        (n.name.type === "JSXMemberExpression" &&
          namespaces.has(name(n.name.object)) &&
          name(n.name.property) === "Collapse"))
    )
      add("PERF-ST-02", n, "Collapse");
    if (
      ["Property", "JSXAttribute", "AssignmentExpression"].includes(n.type) &&
      ["transition", "transitionProperty", "transition-property"].includes(
        name(n.key ?? n.name ?? n.left?.property),
      )
    ) {
      let height = false;
      walk(n.value ?? n.right, (v) => {
        const value =
          v.type === "TemplateElement" ? v.value.raw : v.type === "Literal" ? v.value : "";
        if (typeof value === "string" && /(?:^|[\s,])(?:max-height|height)(?=[\s,]|$)/.test(value))
          height = true;
      });
      if (height) add("PERF-ST-02", n, name(n.key ?? n.name ?? n.left?.property));
    }
  });
  return findings;
}

export function production(path: string) {
  return !/(?:\.test(?:\.|-)|\.fixture\.|\.stories\.|Browser(?:Fixture|Conformance|Checks)|Fixture\.tsx|\/fixtures\/)/i.test(
    path,
  );
}

type Waiver = { rule_id: string; scope: string; reason: string; owner: string; expires: string };
export function checkWaivers(
  findings: ReturnType<typeof scan>,
  entries: Waiver[],
  today: string,
): string[] {
  const waivers = [...entries];
  const errors: string[] = [];
  for (const waiver of waivers) {
    if (
      waiver.rule_id !== "PERF-ST-02" ||
      !waiver.scope ||
      !waiver.reason ||
      !waiver.owner ||
      !/^\d{4}-\d{2}-\d{2}$/.test(waiver.expires) ||
      !Number.isFinite(Date.parse(waiver.expires)) ||
      new Date(waiver.expires).toISOString().slice(0, 10) !== waiver.expires ||
      waiver.expires <= today
    )
      errors.push("Invalid or expired waiver: " + JSON.stringify(waiver));
  }
  for (const finding of findings) {
    const index = waivers.findIndex(
      (w) => w.rule_id === finding.rule_id && w.scope === finding.scope,
    );
    if (index < 0) {
      errors.push(JSON.stringify(finding));
    } else waivers.splice(index, 1);
  }
  if (waivers.length) {
    errors.push("Remove unused waivers: " + JSON.stringify(waivers));
  }
  return errors;
}

if (import.meta.main) {
  const findings = files()
    .filter(production)
    .flatMap((file) => {
      try {
        return scan(readFileSync(file, "utf8"), file);
      } catch (error) {
        throw new Error("Cannot parse " + file, { cause: error });
      }
    });
  const errors = checkWaivers(
    findings,
    JSON.parse(readFileSync("web/perf-waivers.json", "utf8")),
    new Date().toISOString().slice(0, 10),
  );
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
  else console.log("Performance anti-pattern check passed");
}
