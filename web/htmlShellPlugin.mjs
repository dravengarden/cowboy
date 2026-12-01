// Emits /html-shell.html (docs/widget-html.md §4.1), the one document the
// Controller serves at that exact path with the scripted HTML widget policy
// while the Service setting `widgets.html_apps` is on. Plain JavaScript so the
// conformance tools can build the same bytes.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BOOT = fileURLToPath(new URL("./src/widgets/html/htmlShellBoot.js", import.meta.url));

/** The shell document. Its script runs by the policy's `'unsafe-inline'`. */
export function htmlShellHtml() {
  const boot = readFileSync(BOOT, "utf8");
  if (/<\/script/i.test(boot)) throw new Error("the HTML shell script cannot contain </script");
  return `<!doctype html><html><head><meta charset="utf-8"></head><body><script>${boot}</script></body></html>\n`;
}

/** @returns {import("vite").Plugin} */
export function cowboyHtmlShell() {
  return {
    name: "cowboy-html-shell",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "html-shell.html", source: htmlShellHtml() });
    },
  };
}
