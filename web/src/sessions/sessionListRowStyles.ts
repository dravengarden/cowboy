import { cssTint, tokenVar } from "../ui/themes/variables";
import { type Theme } from "@mui/material";
import type React from "react";
import { memo } from "react";
import { desktopItemFocusBoxShadow, desktopListItemSx } from "../desktop/DesktopEmbeddedControl";

export const CURRENT_ROW_FILL = 0.12;

export const SessionRowMemo = memo(
  function SessionRowMemo({
    render,
  }: {
    deps: readonly unknown[];
    render: () => React.JSX.Element;
  }): React.JSX.Element {
    return render();
  },
  (previous, next) =>
    previous.deps.length === next.deps.length &&
    previous.deps.every((value, index) => Object.is(value, next.deps[index])),
);

export interface SessionListRowStyles {
  ROW_END_PR: number | string;
  rowIndentSx: (depth: number, extraPl?: number, extraFinePl?: number) => Record<string, unknown>;
  flushRowSx: Record<string, unknown>;
  treeGuideSx: (depth: number) => Record<string, unknown>;
  dropHighlightSx: (highlight: "header" | "body" | null) => Record<string, unknown>;
  trashRowSx: (depth: number) => Record<string, unknown>;
}

export function buildSessionListRowStyles(
  desktop: boolean,
  mobileDrawer: boolean,
): SessionListRowStyles {
  const ROW_BASE_PL = mobileDrawer ? "0px" : "max(env(safe-area-inset-left), 4px)";
  const ROW_END_PR = mobileDrawer ? 0 : "max(env(safe-area-inset-right), 4px)";
  const INDENT_STEP = `calc(${ROW_BASE_PL} + 14px)`;
  const INDENT_FINE_STEP = 12;

  const rowIndentSx = (
    depth: number,
    extraPl = 0,
    extraFinePl = extraPl,
  ): {
    pl: string;
    ml: string;
    "@media (pointer: fine) and (hover: hover)": { pl: string; ml: string };
  } => ({
    pl: `calc(${ROW_BASE_PL} + ${String(extraPl)}px)`,
    ml: `calc(${String(depth)} * ${INDENT_STEP})`,
    "@media (pointer: fine) and (hover: hover)": {
      pl: `${String(extraFinePl)}px`,
      ml: `${String(depth * INDENT_FINE_STEP)}px`,
    },
  });

  const flushRowSx = desktop
    ? {
        borderWidth: 0,
        borderRadius: 0,
        "&.Mui-focusVisible": {
          boxShadow: desktopItemFocusBoxShadow,
        },
      }
    : {};

  const treeGuideSx = (depth: number): Record<string, unknown> => {
    if (depth === 0) return {};
    const levels = Array.from({ length: depth }, (_, level) => level);
    return {
      "&::before": {
        content: '""',
        position: "absolute",
        top: 0,
        bottom: 0,
        left: `calc(-1 * ${String(depth)} * ${INDENT_STEP})`,
        right: 0,
        pointerEvents: "none",
        backgroundImage: (t: Theme) =>
          levels
            .map(() => `linear-gradient(${t.palette.divider}, ${t.palette.divider})`)
            .join(", "),
        backgroundSize: levels.map(() => "1px 100%").join(", "),
        backgroundRepeat: "no-repeat",
        backgroundPosition: levels
          .map((level) => `calc(${String(level)} * ${INDENT_STEP} + ${ROW_BASE_PL} + 14px) 0`)
          .join(", "),
        "@media (pointer: fine) and (hover: hover)": {
          left: `${String(-depth * INDENT_FINE_STEP)}px`,
          backgroundPosition: levels
            .map((level) => `${String(level * INDENT_FINE_STEP + 12)}px 0`)
            .join(", "),
        },
      },
    };
  };

  const dropHighlightSx = (highlight: "header" | "body" | null): Record<string, unknown> =>
    highlight === "header"
      ? {
          bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), 0.16),
          boxShadow: (_t: Theme) => `inset 0 0 0 1px ${cssTint(tokenVar("accent.solid"), 0.55)}`,
        }
      : highlight === "body"
        ? { bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), 0.07) }
        : {};

  const trashRowSx = (depth: number): Record<string, unknown> => ({
    ...(desktop && desktopListItemSx()),
    ...flushRowSx,
    ...treeGuideSx(depth),
    ...rowIndentSx(depth),
    pr: ROW_END_PR,
    "@media (pointer: fine) and (hover: hover)": {
      ...rowIndentSx(depth)["@media (pointer: fine) and (hover: hover)"],
      pr: 0,
      py: 0.25,
    },
  });

  return { ROW_END_PR, rowIndentSx, flushRowSx, treeGuideSx, dropHighlightSx, trashRowSx };
}
