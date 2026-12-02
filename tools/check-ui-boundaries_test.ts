import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  evaluateUiBoundaries,
  hasRuntimeFetchCall,
  isProductionWebFile,
  parseStaticImports,
  scanUiBoundaries,
  tightenBaseline,
  type UiBoundariesBaseline,
} from "./check-ui-boundaries.ts";

function makeFixture(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cowboy-ui-boundaries-"));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

describe("check-ui-boundaries", () => {
  test("production filter excludes tests, stories, and browser conformance fixtures", () => {
    expect(isProductionWebFile("web/src/FooView.tsx")).toBe(true);
    expect(isProductionWebFile("web/src/api/sessionApi.ts")).toBe(true);
    expect(isProductionWebFile("web/src/Foo.test.tsx")).toBe(false);
    expect(isProductionWebFile("web/src/Foo.stories.tsx")).toBe(false);
    expect(isProductionWebFile("web/src/fooBrowserConformance.tsx")).toBe(false);
    expect(isProductionWebFile("web/src/fooBrowserFixture.tsx")).toBe(false);
  });

  test("parseStaticImports distinguishes runtime imports from type-only imports", () => {
    const src = `
      import type { Session } from "./store/types";
      import { type QueuedMessage, type Status } from "./store";
      import { useStoreSelector, type AppState } from "./store";
      import { fetchLogs } from "./api/logsApi";
      // import { fake } from "./store";
    `;
    const imports = parseStaticImports(src);
    expect(imports).toEqual([
      { specifier: "./store/types", typeOnly: true },
      { specifier: "./store", typeOnly: true },
      { specifier: "./store", typeOnly: false },
      { specifier: "./api/logsApi", typeOnly: false },
    ]);
  });

  test("hasRuntimeFetchCall ignores comments, strings, method calls, and declarations", () => {
    expect(hasRuntimeFetchCall('const msg = "fetch(/api)"; // fetch(url)\n')).toBe(false);
    expect(hasRuntimeFetchCall("client.fetch('/api'); function fetch(u: string) {}")).toBe(false);
    expect(hasRuntimeFetchCall("await fetch('/api/foo');")).toBe(true);
    expect(hasRuntimeFetchCall("globalThis.fetch('/api/foo');")).toBe(true);
    expect(hasRuntimeFetchCall("window.fetch('/api/foo');")).toBe(true);
  });

  test("enforces all 4 hard invariants and both non-increasing ratchets", () => {
    const dir = makeFixture({
      "web/src/components/index.ts": `
        export { PureCard } from "../PureCard";
        export { ImpureCard } from "../ImpureCard";
      `,
      "web/src/PureCard.tsx": `
        import type { Session } from "./store/types";
        export function PureCard({ session }: { session: Session }) { return null; }
      `,
      "web/src/ImpureCard.tsx": `
        import { useStoreSelector } from "./store";
        export function ImpureCard() { useStoreSelector((s) => s); return null; }
      `,
      "web/src/BadFetch.tsx": `
        export function BadFetch() { void fetch("/api/x"); return null; }
      `,
      "web/src/api/badApi.ts": `
        import { Box } from "@mui/material";
        export const x = Box;
      `,
      "web/src/services/badService.ts": `
        import { send } from "../store";
        export const s = send;
      `,
      "web/src/AllowedLegacyContainer.tsx": `
        import { useStoreSelector } from "./store";
        export function AllowedLegacyContainer() { return null; }
      `,
      "web/src/NewApiOffender.tsx": `
        import { x } from "./api/badApi";
        export function NewApiOffender() { return x; }
      `,
    });
    try {
      const scan = scanUiBoundaries(dir);
      const baseline: UiBoundariesBaseline = {
        version: 1,
        tsxStoreImports: ["web/src/AllowedLegacyContainer.tsx", "web/src/RemovedContainer.tsx"],
        tsxApiImports: [],
      };
      const result = evaluateUiBoundaries(scan, baseline);
      expect(result.removableStoreCount).toBe(1);
      expect(result.errors.some((e) => e.includes("[no-ui-fetch] web/src/BadFetch.tsx"))).toBe(
        true,
      );
      expect(
        result.errors.some((e) => e.includes("[pure-components-barrel] web/src/ImpureCard.tsx")),
      ).toBe(true);
      expect(result.errors.some((e) => e.includes("[pure-api-layer] web/src/api/badApi.ts"))).toBe(
        true,
      );
      expect(
        result.errors.some((e) =>
          e.includes("[pure-services-layer] web/src/services/badService.ts"),
        ),
      ).toBe(true);
      expect(
        result.errors.some((e) =>
          e.includes(
            "[tsx-store-ratchet] new direct runtime store import in web/src/ImpureCard.tsx",
          ),
        ),
      ).toBe(true);
      expect(
        result.errors.some((e) =>
          e.includes(
            "[tsx-api-ratchet] new direct runtime api/* import in web/src/NewApiOffender.tsx",
          ),
        ),
      ).toBe(true);
      // AllowedLegacyContainer is in baseline, so it must not error.
      expect(result.errors.some((e) => e.includes("AllowedLegacyContainer"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("tightenBaseline shrinks removed offenders and refuses new ones", () => {
    const existing: UiBoundariesBaseline = {
      version: 1,
      tsxStoreImports: ["web/src/A.tsx", "web/src/B.tsx"],
      tsxApiImports: ["web/src/C.tsx"],
    };
    const shrunk = tightenBaseline(
      {
        uiFetchCalls: [],
        impureComponentExports: [],
        impureApiModules: [],
        impureServiceModules: [],
        tsxStoreImports: ["web/src/A.tsx"],
        tsxApiImports: [],
      },
      existing,
    );
    expect(shrunk.errors).toEqual([]);
    expect(shrunk.next.tsxStoreImports).toEqual(["web/src/A.tsx"]);
    expect(shrunk.next.tsxApiImports).toEqual([]);

    const regressed = tightenBaseline(
      {
        uiFetchCalls: [],
        impureComponentExports: [],
        impureApiModules: [],
        impureServiceModules: [],
        tsxStoreImports: ["web/src/A.tsx", "web/src/New.tsx"],
        tsxApiImports: [],
      },
      existing,
    );
    expect(regressed.errors.length).toBe(1);
    expect(regressed.errors[0]).toContain("web/src/New.tsx");
  });
});
