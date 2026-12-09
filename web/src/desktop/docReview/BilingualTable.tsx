import { Box } from "@mui/material";
import type { ReadingMode } from "./annotations";
import type { DocumentBlock } from "./blockSegmenter";
import { BlockMarkdown, TranslatedCell, type BlockRenderContext } from "./BlockMarkdown";
import { blockTranslation, cellId, type TranslationResults } from "./translationModel";

/** One actual table in both layouts. Wide pairs EN/ZH in equal column
 * groups; narrow interleaves rows in the same column grid, including headers.
 * No detached pipe strings or independent auto-sized sibling tables. */
export function BilingualTable({
  block,
  mode,
  wide,
  results,
  context,
  retry,
}: {
  block: DocumentBlock;
  mode: ReadingMode;
  wide: boolean;
  results: TranslationResults;
  context: BlockRenderContext;
  retry: () => void;
}) {
  const rows = block.table ?? [];
  const columns = rows[0]?.cells.length ?? 0;
  if (!columns) return <BlockMarkdown text={block.enMarkdown} context={context} />;
  const paired = mode === "bilingual" && wide;
  const rowCells = (row: NonNullable<DocumentBlock["table"]>[number], r: number, zh: boolean) =>
    row.cells.map((cell, c) => {
      const Cell = row.header ? "th" : "td";
      return (
        <Cell
          key={`${zh ? "zh" : "en"}-${c}`}
          lang={zh ? "zh-CN" : "en"}
          style={cell.align ? { textAlign: cell.align } : undefined}
          {...(row.header ? { scope: "col" } : {})}
        >
          {zh && cell.translatable ? (
            <TranslatedCell
              enMarkdown={cell.enMarkdown}
              state={blockTranslation(results, cellId(block.index, r, c))}
              context={context}
              retry={retry}
              englishVisible={mode === "bilingual"}
            />
          ) : (
            <BlockMarkdown text={cell.enMarkdown} context={context} />
          )}
        </Cell>
      );
    });
  const rowElements = (row: NonNullable<DocumentBlock["table"]>[number], r: number) =>
    paired ? (
      <tr key={r} data-doc-table-row={r}>
        {rowCells(row, r, false)}
        {rowCells(row, r, true)}
      </tr>
    ) : mode === "bilingual" ? (
      [
        <tr key={`${r}-en`} data-doc-table-row={r}>
          {rowCells(row, r, false)}
        </tr>,
        <tr key={`${r}-zh`} data-translation-row data-doc-table-row={r}>
          {rowCells(row, r, true)}
        </tr>,
      ]
    ) : (
      <tr key={r} data-doc-table-row={r}>
        {rowCells(row, r, mode === "zh")}
      </tr>
    );
  return (
    <Box
      sx={{
        minWidth: 0,
        overflowX: "auto",
        "& table": { tableLayout: "fixed", width: "100%", borderCollapse: "collapse" },
        "& th, & td": {
          border: "1px solid",
          borderColor: "divider",
          p: 0.75,
          textAlign: "left",
          verticalAlign: "top",
          overflowWrap: "anywhere",
        },
        "& th": { bgcolor: "action.hover" },
        "& [data-translation-row]": {
          bgcolor: "action.hover",
          borderLeft: "2px solid",
          borderLeftColor: "divider",
        },
        "& [lang='zh-CN']": { bgcolor: "action.hover" },
      }}
    >
      <table aria-label="Document table">
        <colgroup>
          {Array.from({ length: columns * (paired ? 2 : 1) }, (_, i) => (
            <col key={i} style={{ width: `${100 / (columns * (paired ? 2 : 1))}%` }} />
          ))}
        </colgroup>
        <thead>
          {paired && (
            <tr>
              <th colSpan={columns} scope="colgroup">
                EN
              </th>
              <th colSpan={columns} scope="colgroup">
                ZH
              </th>
            </tr>
          )}
          {rows[0] && rowElements(rows[0], 0)}
        </thead>
        <tbody>{rows.slice(1).map((row, i) => rowElements(row, i + 1))}</tbody>
      </table>
    </Box>
  );
}
