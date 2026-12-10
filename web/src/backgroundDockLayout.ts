import type { SxProps, Theme } from "@mui/material";
import { desktopScrollbarSx } from "./desktop/desktopScrollbar";
import { UI_DEFAULT_ROOT_PX, UI_TYPE, uiSize } from "./ui/tokens/designTokens";

const tracks = {
  status: uiSize(16),
  identity: uiSize(16),
  title: `minmax(${uiSize(76)}, 1.1fr)`,
  activity: "minmax(0, 1fr)",
  model: uiSize(112),
  machine: uiSize(74),
  usage: uiSize(94),
  time: uiSize(118),
  actions: uiSize(94),
};
type Track = keyof typeof tracks;
const WIDE: Track[] = [
  "status",
  "identity",
  "title",
  "activity",
  "model",
  "machine",
  "usage",
  "time",
  "actions",
];
const columns = (omitted: readonly Track[], overrides: Partial<Record<Track, string>> = {}) =>
  WIDE.filter((track) => !omitted.includes(track))
    .map((track) => `[${track}] ${overrides[track] ?? tracks[track]}`)
    .join(" ") + " [end]";
const query = (width: number) => `@container (max-width: ${width / UI_DEFAULT_ROOT_PX}rem)`;
const entry = "& [data-background-dock-entry]";
const route = "& [data-work-machine]";
const usage = "& [data-work-usage]";
const model = "& [data-work-model]";
const activity = "& [data-work-activity]";
const actions = "& [data-background-dock-actions]";
const title = "& [data-work-title]";

/** One shared template, inherited by each row's button via subgrid. Widths
 * are actual pane widths at the current root scale, never screen breakpoints. */
export const desktopDockListSx: SxProps<Theme> = {
  containerType: "inline-size",
  minWidth: 0,
  maxHeight: `min(35dvh, ${uiSize(260)})`,
  overflowY: "auto",
  overflowX: "hidden",
  overscrollBehaviorY: "contain",
  scrollbarGutter: "stable",
  ...desktopScrollbarSx,
  [entry]: {
    display: "grid",
    gridTemplateColumns: columns(["usage"]),
    gridTemplateRows: "1fr",
    columnGap: uiSize(5),
    height: uiSize(26),
    px: uiSize(4),
    minWidth: 0,
    alignItems: "center",
  },
  [usage]: { display: "none" },
  [query(750)]: {
    [entry]: { gridTemplateColumns: columns(["machine", "usage"]) },
    [route]: { display: "none" },
  },

  [query(650)]: {
    [entry]: {
      gridTemplateColumns: columns(["machine", "usage"], {
        model: uiSize(78),
        title: "minmax(0, 1fr)",
        activity: "minmax(0, 1.5fr)",
      }),
    },
    "& [data-work-reasoning]": { display: "none" },
  },
  [query(520)]: {
    [entry]: {
      gridTemplateColumns: columns(["activity", "machine", "usage", "actions"], {
        title: "minmax(0, 1fr)",
        model: uiSize(74),
        time: uiSize(118),
      }),
      gridTemplateRows: `${uiSize(20)} ${uiSize(24)}`,
      height: uiSize(44),
    },
    [activity]: { gridColumn: "title / time", gridRow: "2" },
    [actions]: { gridColumn: "time", gridRow: "2" },
  },
  [query(360)]: {
    [entry]: {
      gridTemplateColumns: columns(["activity", "machine", "usage", "actions"], {
        title: "minmax(0, 1fr)",
        model: uiSize(60),
        time: uiSize(118),
      }),
    },
    [title]: { gridColumn: "title / time" },
    [model]: { gridRow: "2" },
    [activity]: { gridColumn: "title" },
  },
  "& [data-background-dock-tiles]": {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 34ch), 1fr))",
    gap: uiSize(4),
    padding: uiSize(3),
  },
  "& [data-background-dock-tile]": {
    minWidth: 0,
    border: "1px solid",
    borderColor: "divider",
    borderRadius: uiSize(4),
  },
  "& [data-background-dock-tile][data-expanded=true]": { gridColumn: "1 / -1" },
  // Extreme split widths still retain the three invariant facts.
  [query(300)]: {
    [entry]: {
      gridTemplateColumns: columns(["activity", "model", "machine", "usage", "actions"], {
        status: uiSize(14),
        identity: uiSize(14),
        title: "minmax(0, 1fr)",
        time: uiSize(94),
      }),
      columnGap: uiSize(3),
      px: uiSize(2),
    },
    [model]: { display: "none" },
    [title]: { gridColumn: "title" },
    "& [data-work-time] span": { fontSize: UI_TYPE.xs },
    "& [data-work-identity]:has([data-work-provider]) > svg": { display: "none" },
  },
};

export const mobileDockListSx: SxProps<Theme> = {
  display: "flex",
  minWidth: 0,
  alignItems: "stretch",
  gap: 0.75,
  pb: 0.5,
  overflowX: "auto",
  overflowY: "hidden",
  overscrollBehaviorX: "contain",
  scrollSnapType: "x mandatory",
  scrollbarWidth: "none",
  "&::-webkit-scrollbar": { display: "none" },
  touchAction: "pan-x pan-y pinch-zoom",
  "& > *": {
    flex: "0 0 min(86%, 340px)",
    minWidth: 0,
    scrollSnapAlign: "start",
  },
  "& > [data-background-dock-summary=commands-mobile]": { flex: "0 0 min(70%, 260px)" },
};
