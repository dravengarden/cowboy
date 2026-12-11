// Real rendered geometry only. The production row never probes layout to
// align a glyph; these helpers run in isolated browser fixtures.
export interface LeadingGlyphGeometry {
  key: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  slotX: number;
  slotY: number;
  slotWidth: number;
  slotHeight: number;
  lineY: number;
}

function firstTextLine(slot: Element): Element {
  const parent = slot.parentElement!;
  if (slot.matches("[data-tool-icon]")) {
    const first =
      parent.querySelector("[data-tool-title], [data-tool-group-header]") ??
      parent.querySelector("[data-shell-preview], [data-tool-args]");
    if (!first) throw new Error("Tool row has no first text line");
    // The shell preview establishes its own mono line height.
    return first.querySelector("[data-shell-preview]") ?? first;
  }
  if (slot.matches("[data-thought-step-indicator]")) {
    const first = parent.parentElement?.querySelector(
      "[data-thought-step-content] [data-md-root] > :first-child",
    );
    if (!first) throw new Error("Thought row has no rendered first line");
    return first;
  }
  const text = slot.nextElementSibling;
  if (!text) throw new Error("Leading glyph has no text sibling");
  return parent.matches("[data-task-open], [data-call-notice]") ? text.firstElementChild! : text;
}

function lineCenter(element: Element): number {
  const rect = element.getBoundingClientRect();
  const leading = Number.parseFloat(getComputedStyle(element).lineHeight);
  if (!Number.isFinite(leading))
    throw new Error(`No explicit line height on ${element.outerHTML.slice(0, 120)}`);
  // A thought's Markdown may use the transcript's native, zoom or transform
  // scaling path. CSSOM reports unscaled leading for the latter two.
  const content = element.closest<HTMLElement>("[data-transcript-markdown-content]");
  const scale = content?.style.transform
    ? Number.parseFloat(content.style.transform.replace("scale(", ""))
    : Number.parseFloat(content?.style.zoom || "1");
  return rect.top + (leading * scale) / 2;
}

export function measureLeadingGlyph(slot: Element, contentLeft: number): LeadingGlyphGeometry {
  const element = slot.firstElementChild;
  if (!element) throw new Error("Empty transcript glyph box");
  const rect = element.getBoundingClientRect();
  const box = slot.getBoundingClientRect();
  return {
    key: slot.closest("[data-key]")?.getAttribute("data-key") ?? "tail",
    kind: slot.matches("[data-tool-icon]")
      ? "tool"
      : slot.matches("[data-thought-step-indicator]")
        ? "thought"
        : slot.parentElement?.matches("[data-tool-group-header]")
          ? "tool group heading"
          : (slot.parentElement?.getAttribute("aria-label") ??
            slot.parentElement?.textContent?.slice(0, 50) ??
            "row"),
    x: rect.left + rect.width / 2 - contentLeft,
    y: rect.top + rect.height / 2,
    width: rect.width,
    height: rect.height,
    slotX: box.left + box.width / 2 - contentLeft,
    slotY: box.top + box.height / 2,
    slotWidth: box.width,
    slotHeight: box.height,
    lineY: lineCenter(firstTextLine(slot)),
  };
}

export function assertLeadingGlyphGeometry(
  glyphs: readonly LeadingGlyphGeometry[],
  expectedSize: number,
  label: string,
) {
  if (glyphs.length < 2) throw new Error(`${label}: not enough leading glyphs`);
  const referenceX = glyphs[0]!.slotX;
  for (const g of glyphs) {
    const near = (what: string, difference: number, tolerance = 1) => {
      if (!Number.isFinite(difference) || Math.abs(difference) > tolerance)
        throw new Error(
          `${label} ${g.key} (${g.kind}): ${what} off by ${difference.toFixed(2)}px: ${JSON.stringify(g)}`,
        );
    };
    near("lane center", g.slotX - referenceX);
    near("box width", g.slotWidth - expectedSize);
    near("box height", g.slotHeight - expectedSize);
    near("glyph horizontal center", g.x - g.slotX);
    near("glyph vertical center", g.y - g.slotY);
    near("first text line center", g.slotY - g.lineY, 1.5);
    if (g.width <= 0 || g.height <= 0 || g.width > g.slotWidth + 1 || g.height > g.slotHeight + 1)
      throw new Error(`${label}: glyph escaped its reserved square: ${JSON.stringify(g)}`);
  }
}
