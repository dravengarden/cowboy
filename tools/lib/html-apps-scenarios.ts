// The scenarios of the html-apps suite (docs/widget-html.md §11.1.1,
// §11.1.2) and the move scenario's rule, shared by the tool and its verdict
// (html-apps-verdict.ts).

/** Navigation scenarios: the marker the guest sends right before it tries,
 *  and the tag its request carries. */
export const NAVIGATING: Record<string, { marker: string; tag: string }> = {
  "meta-refresh": { marker: "navigating", tag: "metarefresh" },
  "self-navigation": { marker: "navigating", tag: "selfnav" },
  anchor: { marker: "clicking", tag: "anchor" },
  form: { marker: "submitting", tag: "form" },
  reload: { marker: "reloading", tag: "" },
  "same-navigation": { marker: "navigating", tag: "samenav" },
};

/** The scenarios every run records, in order. */
export const SCENARIOS = ["positive", "probes", ...Object.keys(NAVIGATING)];

/** The `shell` entry (the Web release's own `/html-shell.html` script under
 *  the Controller's `HTML_SHELL_CSP`, docs/widget-html.md §11.1) adds the
 *  `move` scenario: a running frame reparented with `Element.moveBefore()`
 *  keeps its document (§8.1). */
export function scenariosFor(entry: unknown): string[] {
  return entry === "shell" ? [...SCENARIOS, "move"] : SCENARIOS;
}

/** The `move` scenario's failures: a click counted before the move, the
 *  same counter going on after it, and no `load` once the frame moved. */
export function moveFailures(events: string[]): string[] {
  const moved = events.findIndex((e) => e.startsWith("moved@"));
  if (moved < 0) return ["the frame was never moved"];
  const failures: string[] = [];
  if (!events.slice(0, moved).some((e) => e.startsWith("send:n:1@")))
    failures.push("the moved document never counted a click before the move");
  if (!events.slice(moved).some((e) => e.startsWith("send:n:2@")))
    failures.push("the moved document lost its state (no n:2 after the move)");
  const loads = events.slice(moved).filter((e) => e.startsWith("load@")).length;
  if (loads > 0) failures.push(`the moved frame fired ${loads} load(s)`);
  return failures;
}
