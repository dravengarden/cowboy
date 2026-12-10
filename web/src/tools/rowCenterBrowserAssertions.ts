/** Measure the actual glyph rather than its reserved status slot. */
export function verifyRowCenter(row: Element, selector: string): void {
  const glyph = row.querySelector(selector);
  if (!glyph) throw new Error(`Missing row glyph: ${selector}`);
  const center = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.top + rect.height / 2;
  };
  const offset = center(glyph) - center(row);
  if (Math.abs(offset) > 1) {
    throw new Error(`Row glyph ${selector} is ${offset}px off center`);
  }
}
