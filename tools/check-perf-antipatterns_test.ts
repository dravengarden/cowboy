import { test } from "bun:test";
import assert from "node:assert/strict";
import { scan } from "./check-perf-antipatterns";

test("layout calls in inline and named comparators, including computed members", () => {
  for (const api of "getBoundingClientRect getClientRects getComputedStyle offsetTop offsetLeft offsetWidth offsetHeight offsetParent clientWidth clientHeight scrollTop scrollHeight innerText focus scrollIntoView".split(
    " ",
  )) {
    assert.equal(scan(`items.sort((a,b)=>a['${api}']-b['${api}'])`, "x.ts").length, 2);
    assert.equal(
      scan(`function compare(a,b){return a.${api}-b.x} items.toSorted(compare)`, "x.ts").length,
      1,
    );
  }
  assert.equal(scan("items.map(a=>a.offsetTop).sort((a,b)=>a-b)", "x.ts").length, 0);
});
test("height transitions and aliased Collapse; not comments or unrelated properties", () => {
  assert.equal(
    scan(
      'import { Collapse as C } from "@mui/material"; const x=<C sx={{transition:"max-height 1s",transitionProperty:"height"}}/>',
      "x.tsx",
    ).length,
    3,
  );
  assert.equal(
    scan('// <Collapse/>\n const x={transition:"opacity 1s", height: 1}', "x.ts").length,
    0,
  );
});

test("waivers are consumed one-for-one, expire, and cannot waive layout reads", async () => {
  const { checkWaivers } = await import("./check-perf-antipatterns");
  const finding = scan('const x={transition:"height 1s"}', "x.ts");
  const waiver = {
    rule_id: "PERF-ST-02",
    scope: "x.ts#transition",
    reason: "legacy",
    owner: "frontend",
    expires: "2027-03-01",
  };
  assert.deepEqual(checkWaivers(finding, [waiver], "2026-12-09"), []);
  assert.equal(checkWaivers([...finding, ...finding], [waiver], "2026-12-09").length, 1);
  assert.equal(checkWaivers(finding, [waiver], "2027-03-01").length, 1);
  assert.equal(checkWaivers([], [waiver], "2026-12-09").length, 1);
  assert.ok(
    checkWaivers(
      scan("x.sort((a,b)=>a.offsetTop-b.x)", "x.ts"),
      [{ ...waiver, rule_id: "PERF-ST-01", scope: "x.ts#offsetTop" }],
      "2026-12-09",
    ).length,
  );
});

test("named arrow comparator and global layout call", () => {
  assert.equal(
    scan("const cmp=(a,b)=>getComputedStyle(a).height.length; items.sort(cmp)", "x.ts").length,
    1,
  );
  assert.equal(
    scan(
      "const cmp=(a,b)=>a.offsetHeight; { const cmp=(a,b)=>a.x; items.sort(cmp) } items.sort(cmp)",
      "x.ts",
    ).length,
    2,
  );
});
