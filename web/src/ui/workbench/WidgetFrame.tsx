import { ScrollEdges } from "@cowboy/app-shell";
import { Box, type BoxProps, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { FirstLineGlyph } from "../primitives/FirstLineGlyph";
import { Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  UI_BORDER,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_SPACE,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../tokens/designTokens";

export type WidgetFrameVariant = "request" | "report" | "nested";
export type WidgetFrameProps = BoxProps & { variant: WidgetFrameVariant };

export function WidgetFrame({ variant, children, sx, ...props }: WidgetFrameProps) {
  const tokens = useUiTokens();
  const request = variant === "request";
  const report = variant === "report";
  return (
    <Box
      {...props}
      data-ui-widget-frame={variant}
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          // A nested card follows its stack's `align`; top-level frames start.
          ...(variant === "nested" ? {} : { alignSelf: "flex-start" }),
          boxSizing: "border-box",
          width: "100%",
          maxWidth: request ? uiSize(760) : report ? uiSize(960) : "100%",
          minWidth: 0,
          gap: uiSize(variant === "nested" ? 6 : UI_SPACE.sm),
          px: uiSize(report ? 10 : UI_SPACE.sm),
          py: uiSize(report ? 7 : UI_SPACE.sm),
          border: request ? UI_BORDER.default : UI_BORDER.subtle,
          borderRadius: report
            ? uiSize(UI_RADIUS.control)
            : `${request ? UI_RADIUS.panel : UI_RADIUS.control}px`,
          bgcolor: request
            ? tokens.surface.elevated
            : report
              ? tokens.surface.subtle
              : tokens.surface.panel,
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.ui,
          boxShadow: "none",
          ...(report ? { my: uiSize(UI_SPACE.xs), contain: "layout paint" } : {}),
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {children}
    </Box>
  );
}

export interface WidgetHeaderProps {
  glyph: ReactNode;
  title: ReactNode;
  titleProps?: BoxProps | undefined;
  identity?: ReactNode;
  summary?: ReactNode;
  trailing?: ReactNode;
}

export function WidgetHeader({
  glyph,
  title,
  titleProps,
  identity,
  summary,
  trailing,
}: WidgetHeaderProps) {
  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr) auto",
        alignItems: "start",
        columnGap: uiSize(UI_SPACE.sm),
        minHeight: uiSize(28),
        minWidth: 0,
      }}
    >
      <FirstLineGlyph linePx={12.5} lineHeight={1.48}>
        {glyph}
      </FirstLineGlyph>
      <Box {...titleProps}>
        <Text role="body" as="div" weight={UI_WEIGHT.strong} sx={{ overflowWrap: "anywhere" }}>
          {title}
        </Text>
        {identity}
        {summary ? (
          <Text role="caption" as="div" tone="secondary" sx={{ overflowWrap: "anywhere" }}>
            {summary}
          </Text>
        ) : null}
      </Box>
      {trailing ? (
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: uiSize(UI_SPACE.xs),
            minHeight: uiSize(24),
            minWidth: 0,
          }}
        >
          {trailing}
        </Box>
      ) : null}
    </Box>
  );
}

export interface WidgetEvidenceProps extends Omit<BoxProps, "component"> {
  mono?: boolean | undefined;
  prefix?: string | undefined;
  /** A narrower height bound for previews. */
  maxHeight?: string | undefined;
  sx?: SxProps<Theme> | undefined;
}

export function WidgetEvidence({
  mono = false,
  prefix,
  maxHeight = `min(30vh, ${uiSize(260)})`,
  children,
  sx,
  ...props
}: WidgetEvidenceProps) {
  const tokens = useUiTokens();
  return (
    <Box
      component={mono && !prefix ? "pre" : "div"}
      {...props}
      data-ui-widget-evidence=""
      sx={[
        {
          m: 0,
          minWidth: 0,
          maxHeight,
          overflow: "auto",
          px: uiSize(UI_SPACE.sm),
          py: uiSize(6),
          bgcolor: tokens.surface.canvas,
          border: UI_BORDER.subtle,
          borderRadius: `${UI_RADIUS.inset}px`,
          fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
          fontSize: mono ? UI_TYPE.md : UI_TYPE.base,
          lineHeight: 1.48,
          whiteSpace: mono ? "pre" : "pre-wrap",
          overflowWrap: mono ? "normal" : "anywhere",
          color: tokens.text.primary,
          userSelect: "text",
          ...(prefix
            ? { display: "flex", alignItems: "flex-start", gap: uiSize(UI_SPACE.sm) }
            : {}),
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {prefix ? (
        <>
          <Box component="span" aria-hidden sx={{ flexShrink: 0, color: tokens.text.muted }}>
            {prefix}
          </Box>
          <Box component="pre" sx={{ m: 0, minWidth: 0, font: "inherit", whiteSpace: "pre" }}>
            {children}
          </Box>
        </>
      ) : (
        children
      )}
      <ScrollEdges />
    </Box>
  );
}
