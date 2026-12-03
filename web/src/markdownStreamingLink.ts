interface Node {
  type: string;
  value?: string;
  children?: Node[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

function unfinishedTitle(suffix: string): boolean {
  const title = suffix.trimStart();
  if (!title) return true;
  const opener = title[0];
  if (opener !== '"' && opener !== "'" && opener !== "(") return false;
  const end = title.indexOf(opener === "(" ? ")" : opener, 1);
  if (/[\\\r\n]/u.test(title)) return false;
  if (opener === "(" && title.slice(1, end === -1 ? undefined : end).includes("(")) return false;
  return end === -1 || title.slice(end + 1).trim() === "";
}

function unfinishedHttpLink(destination: string): boolean {
  if (destination.length >= 4 && destination.length <= 8) {
    const prefix = destination.toLowerCase();
    if ("http://".startsWith(prefix) || "https://".startsWith(prefix)) return true;
  }
  if (!/^https?:\/\//iu.test(destination)) return false;
  let depth = 0;
  for (let i = 0; i < destination.length; i++) {
    const char = destination[i];
    if (char === "(") {
      if (++depth > 32) return false;
    } else if (char === ")") {
      if (depth === 0) return false;
      depth--;
    } else if (char === " " || char === "\t") {
      return depth === 0 && unfinishedTitle(destination.slice(i));
    } else if (char === "\\" || char === "<" || char === ">") {
      return false;
    }
  }
  return true;
}

function terminalParagraph(node: Node): Node | undefined {
  let current: Node | undefined = node;
  while (
    current?.type === "root" || current?.type === "blockquote" ||
    current?.type === "list" || current?.type === "listItem"
  ) {
    current = current.children?.at(-1);
  }
  return current?.type === "paragraph" ? current : undefined;
}

function isLabelNode(node: Node): boolean {
  if (node.type === "text" || node.type === "inlineCode") return true;
  return (node.type === "emphasis" || node.type === "strong" || node.type === "delete") &&
    node.children?.every(isLabelNode) === true;
}

/** Preview only the trailing label until its HTTP destination closes. Work on
 * parsed prose so examples inside code/math, escaped brackets and real links
 * stay intact. The provisional label has no link target. */
export function remarkStreamingLinkPreview() {
  return (root: Node, file: { value: unknown }): void => {
    const source = file.value;
    if (typeof source !== "string") return;
    const labelEnd = source.lastIndexOf("](");
    if (labelEnd < 1) return;
    const open = source.lastIndexOf("[", labelEnd);
    if (open === -1 || open + 1 === labelEnd || /[!\\]/u.test(source.charAt(open - 1))) return;
    const destinationStart = labelEnd + 2;
    if (
      /[\r\n]/u.test(source.slice(open)) ||
      source.slice(open + 1, labelEnd).includes("]") ||
      !unfinishedHttpLink(source.slice(destinationStart))
    ) return;

    const paragraph = terminalParagraph(root);
    if (!paragraph?.children || paragraph.position?.end.offset !== source.length) return;
    const children = paragraph.children;
    const first = children.findIndex((node) => {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      return node.type === "text" && start !== undefined && end !== undefined &&
        start <= open && open < end;
    });
    if (first === -1) return;

    const replacement: Node[] = children.slice(0, first);
    let previousEnd = children[first]?.position?.start.offset;
    for (const node of children.slice(first)) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined || start !== previousEnd) return;
      previousEnd = end;
      if (node.type === "text" && node.value === source.slice(start, end)) {
        const prefix = source.slice(start, Math.max(start, Math.min(open, end)));
        const label = source.slice(Math.max(open + 1, start), Math.min(labelEnd, end));
        if (prefix) replacement.push({ type: "text", value: prefix });
        if (label) replacement.push({ type: "text", value: label });
      } else if (start > open && end <= labelEnd && isLabelNode(node)) {
        replacement.push(node);
      } else if (
        start < destinationStart || node.type !== "link" ||
        node.children?.length !== 1 || node.children[0]?.type !== "text" ||
        node.children[0].value !== source.slice(start, end)
      ) {
        // GFM may have parsed the unfinished destination as a literal link.
        // Any other source mismatch leaves the original render intact.
        return;
      }
    }
    if (previousEnd !== undefined && /^[ \t]*$/u.test(source.slice(previousEnd))) {
      paragraph.children = replacement;
    }
  };
}
