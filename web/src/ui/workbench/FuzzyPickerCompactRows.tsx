import { Box, ButtonBase } from "@mui/material";
import {
  Fragment,
  type ReactNode,
  type ReactElement,
  type ComponentType,
  type RefObject,
  useLayoutEffect,
  useRef,
} from "react";
import { ScrollEdges } from "@cowboy/app-shell";
import { Keycap } from "../primitives/Keycap";
import { Text } from "../primitives/layout";
import { RowLeadingGlyph } from "../primitives/RowBadge";
import { UI_TYPE, UI_WEIGHT, uiSize } from "../tokens/designTokens";
import { useUiTokens } from "../primitives/useUiTokens";
import type { FuzzyPickerItem } from "./FuzzyPicker";
import { Highlighted, matchesFor } from "./FuzzyPickerPreview";
import { useProgressiveRows } from "./FuzzyPickerViews";
import type { FuzzySearchResult } from "./fuzzyScore";
import { inputPickerRowSx } from "./InputPickerChrome";

/** The shared workbench is below Layer T in the UI dependency graph. A
 * product embedding supplies its tooltip presentation through this port. */
export interface CompactPickerHintProps {
  readonly title: () => ReactNode;
  readonly group: "toolbar" | "list";
  readonly hasInformationGain?: ((anchor: Element) => boolean) | undefined;
  readonly children: ReactElement;
}
export type CompactPickerHint = ComponentType<CompactPickerHintProps>;

export interface CompactPickerEntry<T extends FuzzyPickerItem> {
  readonly result: FuzzySearchResult<T>;
  readonly group?: { readonly id: string; readonly label: string; readonly count: number };
}

export interface CompactPickerColumns {
  readonly icon?: ReactNode;
  readonly subtitle?: string | undefined;
  readonly branch?: string | undefined;
  readonly status?: ReactNode;
  readonly model?: { readonly label: string; readonly raw: string } | undefined;
  readonly reasoning?: string | undefined;
  readonly age?: string | undefined;
  readonly shortcut?: ReactNode;
  readonly tooltip?: readonly string[] | undefined;
}

/** Every row shares this one grid. The end slot holds either activity age or
 * a shortcut (never both). At smaller *list* widths metadata columns yield
 * before the icon, title, or status, regardless of viewport/preview size. */
const GRID = {
  display: "grid",
  gridTemplateColumns: `${uiSize(18)} minmax(0, 1fr) minmax(0, 1fr) ${uiSize(20)} ${uiSize(80)} ${uiSize(48)} ${uiSize(78)} ${uiSize(22)}`,
  columnGap: uiSize(6),
  "@container picker-list (max-width: 64rem)": {
    gridTemplateColumns: `${uiSize(18)} minmax(0, 1fr) minmax(0, 1fr) ${uiSize(20)} ${uiSize(70)} ${uiSize(78)} ${uiSize(22)}`,
    "& [data-picker-column='reasoning']": { display: "none" },
  },
  "@container picker-list (max-width: 46rem)": {
    gridTemplateColumns: `${uiSize(18)} minmax(0, 1fr) minmax(0, 0.65fr) ${uiSize(20)} ${uiSize(78)} ${uiSize(22)}`,
    "& [data-picker-column='model']": { display: "none" },
  },
  "@container picker-list (max-width: 36rem)": {
    gridTemplateColumns: `${uiSize(18)} minmax(0, 1fr) ${uiSize(20)} ${uiSize(78)} ${uiSize(22)}`,
    "& [data-picker-column='secondary']": { display: "none" },
  },
  "@container picker-list (max-width: 26rem)": {
    gridTemplateColumns: `${uiSize(18)} minmax(0, 1fr) ${uiSize(20)} ${uiSize(22)}`,
    "& [data-picker-column='ending']": { display: "none" },
  },
} as const;

function CompactPickerRow<T extends FuzzyPickerItem>({
  result,
  columns,
  Hint,
  index,
  listId,
  selected,
  available,
  label,
  onHover,
  onSelect,
}: {
  result: FuzzySearchResult<T>;
  columns: CompactPickerColumns;
  Hint: CompactPickerHint;
  index: number;
  listId: string;
  selected: boolean;
  available: boolean;
  label?: string | undefined;
  onHover: (index: number, x: number, y: number) => void;
  onSelect: (item: T) => void;
}) {
  const tokens = useUiTokens();
  const item = result.item.payload;
  return (
    <Hint
      group="list"
      title={() => (
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(2) }}>
          <Text role="micro" weight={UI_WEIGHT.strong} sx={{ overflowWrap: "anywhere" }}>
            {item.title}
          </Text>
          {columns.tooltip?.map((line, index) => (
            <Text key={index} role="micro" sx={{ overflowWrap: "anywhere" }}>
              {line}
            </Text>
          ))}
        </Box>
      )}
      hasInformationGain={(anchor) =>
        !!columns.tooltip?.length ||
        [...anchor.querySelectorAll<HTMLElement>("[data-picker-column] span")].some(
          (el) => el.scrollWidth > el.clientWidth,
        )
      }
    >
      <ButtonBase
        id={`${listId}-${index}`}
        role="option"
        tabIndex={-1}
        aria-selected={selected}
        aria-disabled={!available}
        data-ui-fuzzy-row={item.id}
        data-palette-index={index}
        data-palette-scope={item.scope}
        data-modal-cursor={selected ? "true" : undefined}
        onMouseMove={(event) => {
          if (available) onHover(index, event.clientX, event.clientY);
        }}
        onClick={() => {
          if (available) onSelect(item);
        }}
        sx={{
          ...inputPickerRowSx(tokens, selected),
          ...GRID,
          // A picker is a click-to-select option, not a toolbar target. Its
          // fixed, scaled 28px row never grows on selection, loading or labels.
          height: uiSize(28),
          minHeight: uiSize(28),
          flexShrink: 0,
          width: "100%",
          px: uiSize(6),
          textAlign: "left",
          alignItems: "center",
          color: available ? tokens.text.primary : tokens.text.muted,
          cursor: available ? "pointer" : "default",
        }}
      >
        <Box
          component="span"
          data-picker-column="icon"
          sx={{
            display: "inline-flex",
            justifyContent: "center",
            alignItems: "center",
            color: tokens.text.secondary,
          }}
        >
          {columns.icon ?? <RowLeadingGlyph row={item} />}
        </Box>
        <Box component="span" data-picker-column="title" sx={{ minWidth: 0 }}>
          <Text
            role="body"
            truncate
            sx={{
              fontWeight: selected ? UI_WEIGHT.strong : UI_WEIGHT.medium,
              lineHeight: 1.35,
              color: "inherit",
            }}
          >
            <Highlighted text={item.title} indices={matchesFor(result, "title")} tokens={tokens} />
          </Text>
        </Box>
        <CompactSecondary result={result} columns={columns} />
        <CompactMetadataCells columns={columns} />
        <Box
          component="span"
          data-picker-column="label"
          sx={{ display: "inline-flex", justifyContent: "flex-end" }}
        >
          {label && <Keycap keys={label.toUpperCase()} size="xs" state="active" />}
        </Box>
      </ButtonBase>
    </Hint>
  );
}

function CompactSecondary<T extends FuzzyPickerItem>({
  result,
  columns,
}: {
  result: FuzzySearchResult<T>;
  columns: CompactPickerColumns;
}) {
  const tokens = useUiTokens();
  const item = result.item.payload;
  return (
    <Box
      component="span"
      data-picker-column="secondary"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      <Text role="caption" tone="muted" truncate sx={{ flex: "0 1 auto" }}>
        {columns.subtitle === undefined || columns.subtitle === item.subtitle ? (
          <Highlighted
            text={item.subtitle ?? ""}
            indices={matchesFor(result, "subtitle")}
            tokens={tokens}
          />
        ) : (
          columns.subtitle
        )}
      </Text>
      {columns.branch && (
        <Box component="span" data-picker-column="branch" sx={{ minWidth: 0, flex: "1 1 0" }}>
          <Text role="caption" tone="muted" truncate>
            · {columns.branch}
          </Text>
        </Box>
      )}
    </Box>
  );
}

function CompactMetadataCells({ columns }: { columns: CompactPickerColumns }) {
  return (
    <>
      <Box
        component="span"
        data-picker-column="status"
        sx={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 0 }}
      >
        {columns.status}
      </Box>
      <Box
        component="span"
        data-picker-column="model"
        data-picker-model-id={columns.model?.raw}
        aria-label={columns.model?.raw}
        sx={{ minWidth: 0 }}
      >
        <Text role="caption" tone="secondary" truncate>
          {columns.model?.label}
        </Text>
      </Box>
      <Box component="span" data-picker-column="reasoning" sx={{ minWidth: 0 }}>
        <Text role="caption" tone="muted" truncate>
          {columns.reasoning}
        </Text>
      </Box>
      <Box
        component="span"
        data-picker-column="ending"
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        {columns.shortcut ??
          (columns.age ? (
            <Box component="span" data-picker-column="age">
              <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.sm }}>
                {columns.age}
              </Text>
            </Box>
          ) : null)}
      </Box>
    </>
  );
}

export function CompactFuzzyPickerResults<T extends FuzzyPickerItem>({
  entries,
  query,
  resetKey,
  activeIndex,
  listId,
  listRef,
  labels,
  columns,
  Hint,
  available,
  onHover,
  onSelect,
  onScrollCancelLabels,
}: {
  entries: readonly CompactPickerEntry<T>[];
  query: string;
  resetKey: string;
  activeIndex: number;
  listId: string;
  listRef: RefObject<HTMLDivElement | null>;
  labels: ReadonlyMap<string, string>;
  columns: (item: T) => CompactPickerColumns;
  Hint: CompactPickerHint;
  available: (item: T) => boolean;
  onHover: (index: number) => void;
  onSelect: (item: T) => void;
  onScrollCancelLabels: () => void;
}) {
  const tokens = useUiTokens();
  const { limit, onScroll } = useProgressiveRows(resetKey, activeIndex);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  const activeId = entries[activeIndex]?.result.item.id;
  useLayoutEffect(() => {
    // The keyboard can move beyond the previous mounted prefix; the prefix
    // grows before this layout effect, so the new cursor is always reachable.
    listRef.current
      ?.querySelector<HTMLElement>(`[data-palette-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, activeId, resetKey, listRef]);
  return (
    <Box
      ref={listRef}
      role="listbox"
      tabIndex={-1}
      id={listId}
      aria-label="Search results"
      aria-activedescendant={activeId ? `${listId}-${activeIndex}` : undefined}
      data-palette-results=""
      data-modal-pane="results"
      onScroll={(event) => {
        onScrollCancelLabels();
        onScroll(event);
      }}
      sx={{
        flex: 1,
        minWidth: 0,
        outline: "none",
        overflowY: "auto",
        overflowX: "hidden",
        scrollbarGutter: "stable",
        p: uiSize(6),
        display: "flex",
        flexDirection: "column",
        containerType: "inline-size",
        containerName: "picker-list",
      }}
    >
      {entries.length === 0 ? (
        <Box
          data-palette-empty=""
          sx={{ display: "grid", placeItems: "center", gap: uiSize(6), p: uiSize(32) }}
        >
          <Text role="body" tone="muted">
            {query.trim() ? `No items match “${query.trim()}”.` : "No items available."}
          </Text>
          <Text role="micro" tone="muted">
            Try fewer words or another scope.
          </Text>
        </Box>
      ) : (
        entries.slice(0, limit).map(({ result, group }, index) => (
          <Fragment key={result.item.id}>
            {group && (
              <Box
                data-picker-group={group.id}
                role="presentation"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(6),
                  px: uiSize(6),
                  height: uiSize(23),
                  flexShrink: 0,
                  borderTop: index ? `1px solid ${tokens.border.subtle}` : undefined,
                }}
              >
                <Text role="overline" tone="muted">
                  {group.label}
                </Text>
                <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>
                  {group.count}
                </Text>
              </Box>
            )}
            <CompactPickerRow
              result={result}
              columns={columns(result.item.payload)}
              Hint={Hint}
              index={index}
              listId={listId}
              selected={activeIndex === index}
              available={available(result.item.payload)}
              label={labels.get(result.item.id)}
              onHover={(next, x, y) => {
                if (lastPointer.current?.x === x && lastPointer.current.y === y) return;
                lastPointer.current = { x, y };
                if (!labels.size) onHover(next);
              }}
              onSelect={onSelect}
            />
          </Fragment>
        ))
      )}
      <ScrollEdges />
    </Box>
  );
}
