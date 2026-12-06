export interface ReviewNote {
  id: string;
  section: string;
  quote: string;
  comment: string;
  resolved: boolean;
}

export function annotationKey(path: string, revision: string): string {
  return "cowboy:doc-review:v1:" + JSON.stringify([path, revision]);
}

export function readAnnotations(key: string): ReviewNote[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((n): n is ReviewNote =>
      n && typeof n.id === "string" && typeof n.section === "string" &&
      typeof n.quote === "string" && typeof n.comment === "string" && typeof n.resolved === "boolean") : [];
  } catch { return []; }
}

export function compileReviewText(path: string, revision: string, notes: readonly ReviewNote[]): string {
  const pending = notes.filter(n => !n.resolved);
  if (!pending.length) return "";
  return [
    `## Review of ${path} @ ${revision}`,
    ...pending.map((n, i) => `### ${i + 1}. ${n.section}\n> ${n.quote.replace(/\n/g, "\n> ")}\n\n${n.comment}`),
  ].join("\n\n");
}

export function reviewSections(text: string): { section: string; quote: string }[] {
  return text.split(/(?=^#{1,6} )/m).filter(Boolean).map((quote, i) => ({
    section: /^#{1,6} (.+)/.exec(quote)?.[1] ?? `Section ${i + 1}`,
    quote: quote.trim(),
  }));
}
