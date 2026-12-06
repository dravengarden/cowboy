import { Box, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { uiSize } from "../tokens/designTokens";

export interface FirstLineGlyphProps {
  /** Font size (design px) of the first text line the glyph sits beside. */
  readonly linePx?: number | undefined;
  /** Unitless line-height of that first line. */
  readonly lineHeight?: number | undefined;
  readonly sx?: SxProps<Theme> | undefined;
  readonly children: ReactNode;
}

/**
 * A leading glyph in a multi-line row: centred on the row's *first* text line,
 * never on the whole block (FOCUS.md "Leading glyphs align to the first line").
 * Defaults match `Text role="caption"`.
 */
export function FirstLineGlyph({
  linePx = 11.5,
  lineHeight = 1.38,
  sx,
  children,
}: FirstLineGlyphProps): React.JSX.Element {
  return (
    <Box
      component="span"
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          alignSelf: "flex-start",
          flexShrink: 0,
          fontSize: uiSize(linePx),
          lineHeight,
          height: "1lh",
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Box>
  );
}
