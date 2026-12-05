// Remark plugin sets for the transcript Markdown renderer. Front matter is a
// Markdown-file convention: chat prose must not parse it, because a reply
// shaped `---\n\ntext\n\n---` is valid YAML front matter and would vanish.

import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkLineBreakTags from "./markdownLineBreaks";
import { remarkStreamingLinkPreview } from "./markdownStreamingLink";

const PROSE = [remarkGfm, remarkMath, remarkLineBreakTags];
const DOCUMENT = [remarkFrontmatter, ...PROSE];
const STREAMING_PROSE = [...PROSE, remarkStreamingLinkPreview];

export function markdownRemarkPlugins(
  frontmatter: boolean,
  previewLinks = false,
): typeof DOCUMENT | typeof STREAMING_PROSE {
  return frontmatter ? DOCUMENT : previewLinks ? STREAMING_PROSE : PROSE;
}
