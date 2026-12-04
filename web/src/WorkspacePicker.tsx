import { ScrollEdges } from "@cowboy/app-shell";
import { glyphSize } from "./surface/desktopSize";
import { shortcutKey } from "./desktop/commands/imeShortcut";
import { useMemo, useState } from "react";
import {
  Box,
  Breadcrumbs,
  Button,
  Checkbox,
  FormControlLabel,
  IconButton,
  InputAdornment,
  MenuItem,
  MenuList,
  Popover,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  Check,
  ChevronRight,
  Close,
  ExpandMore,
  FolderOpenOutlined,
  FolderOutlined,
  Search,
} from "@mui/icons-material";
import {
  visibleWorkspaceEntries,
  workspaceBranch,
  type WorkspaceEntry,
  workspaceTree,
} from "./workspaceHierarchy";
import { HintTooltip } from "./HintTooltip";
import { hiddenProjectsToggleLabel } from "./hiddenProjectsToggleLabel";

export function WorkspacePicker(
  {
    entries,
    value,
    onChange,
    label = "Working directory",
    defaultValue,
    configuredDefault,
    onDefaultChange,
    hierarchyPreferenceKey,
    clearable = false,
  }: {
    label?: string;
    clearable?: boolean;
    hierarchyPreferenceKey?: string;
    entries: readonly WorkspaceEntry[];
    value: string;
    onChange: (value: string) => void;
    defaultValue?: string | undefined;
    configuredDefault?: string | undefined;
    onDefaultChange?: ((value: string) => void) | undefined;
  },
): React.JSX.Element {
  // Project placement is shared by local and remote execution. Its display
  // preference must not inherit a flat directory picker from an older flow.
  const preferenceKey = hierarchyPreferenceKey ??
    (label === "Project"
      ? "cowboy.projectHierarchy"
      : "cowboy.workspaceHierarchy");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [path, setPath] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [hierarchical, setHierarchical] = useState(() => {
    try {
      return localStorage.getItem(preferenceKey) !== "false";
    } catch {
      return true;
    }
  });
  const visibleEntries = useMemo(
    () => visibleWorkspaceEntries(entries, value, showHidden),
    [entries, showHidden, value],
  );
  const root = useMemo(() => workspaceTree(visibleEntries), [visibleEntries]);
  const branch = workspaceBranch(root, path);
  const selected = visibleEntries.find((entry) => entry.value === value);
  const hiddenCount = entries.filter((entry) => entry.hidden && entry.value !== value).length;
  const hasGroups = visibleEntries.some((entry) =>
    (entry.hierarchyPath?.length ?? entry.label.split("/").length) > 1
  );
  const query = search.trim().toLocaleLowerCase();
  const grouped = hierarchical && hasGroups && !query;
  const matches = query
    ? entries.filter((entry) =>
      (entry.value === value && entry.hidden) ||
      `${entry.label}\n${entry.help}`.toLocaleLowerCase().includes(query)
    )
    : visibleEntries;
  const pinnedSelection = grouped && selected?.hidden &&
      !branch.entries.includes(selected) &&
      ![...branch.children.values()].some((child) =>
        child.entries.length === 1 && child.entries[0] === selected
      )
    ? selected
    : undefined;
  const navigate = (next: string[]): void => {
    setPath(next);
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(
        "#workspace-picker-menu [role=menuitem]",
      )?.focus();
    });
  };
  const openPicker = (element: HTMLElement): void => {
    const selectedPath = selected?.hierarchyPath ??
      selected?.label.split("/") ?? [];
    const node = workspaceBranch(root, selectedPath);
    // A selectable parent opens itself; a leaf opens its containing directory.
    setPath(node.children.size > 0 ? node.path : node.path.slice(0, -1));
    setSearch("");
    setAnchor(element);
  };
  const choose = (id: string): void => {
    onChange(id);
    setAnchor(null);
  };
  const entryRow = (
    entry: WorkspaceEntry,
    rowLabel = entry.label,
    browsePath?: string[],
    currentParent = false,
  ): React.JSX.Element => (
    <MenuItem
      key={entry.value}
      selected={entry.value === value}
      data-current-directory={currentParent || undefined}
      onClick={() => {
        if (browsePath) navigate(browsePath);
        else choose(entry.value);
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" && browsePath) {
          event.preventDefault();
          navigate(browsePath);
        }
      }}
      sx={{
        gridColumn: "1 / -1",
        minHeight: 44,
        gap: 1.25,
        borderRadius: 1.5,
        whiteSpace: "normal",
        overflowWrap: "anywhere",
        ...(currentParent
          ? {
            border: 1,
            borderColor: "divider",
            bgcolor: "action.hover",
            mb: 1,
            "&.Mui-selected": { bgcolor: "action.selected" },
          }
          : {}),
      }}
    >
      {currentParent
        ? <FolderOpenOutlined fontSize="small" color="primary" />
        : <FolderOutlined fontSize="small" sx={{ color: "text.secondary" }} />}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          component="span"
          sx={{ fontWeight: currentParent ? 600 : 400 }}
        >
          {rowLabel}
        </Typography>
        {entry.hidden && (
          <Typography variant="caption" display="block" color="text.secondary">
            Hidden
          </Typography>
        )}
        {currentParent && (
          <Typography variant="caption" display="block" color="text.secondary">
            {entry.value === ""
              ? entry.help
              : label === "Project"
              ? "Select this project"
              : "Use this directory"}
          </Typography>
        )}
      </Box>
      {entry.value === value && <Check fontSize="small" color="primary" />}
      {browsePath && (
        <ChevronRight fontSize="small" sx={{ color: "text.secondary" }} />
      )}
    </MenuItem>
  );
  return (
    <>
      <TextField
        label={label}
        value={selected?.label ?? ""}
        helperText={selected?.hidden ? `${selected.help} · Hidden` : selected?.help ?? ""}
        slotProps={{
          input: {
            readOnly: true,
            endAdornment: (
              <InputAdornment position="end">
                {clearable && value && (
                  <HintTooltip title="Clear selection">
                    <IconButton
                      aria-label={`Clear ${label}`}
                      size="small"
                      sx={{ minWidth: 44, minHeight: 44 }}
                      onKeyDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        choose("");
                      }}
                    >
                      <Close fontSize="small" />
                    </IconButton>
                  </HintTooltip>
                )}
                <ExpandMore />
              </InputAdornment>
            ),
          },
          htmlInput: {
            role: "combobox",
            "aria-expanded": Boolean(anchor),
            "aria-haspopup": "menu",
            "aria-controls": anchor ? "workspace-picker-menu" : undefined,
            style: { cursor: "pointer" },
          },
        }}
        onClick={(event) => {
          openPicker(event.currentTarget);
        }}
        onKeyDown={(event) => {
          const key = shortcutKey(event.nativeEvent);
          if (key !== null && ["Enter", " ", "ArrowDown"].includes(key)) {
            event.preventDefault();
            event.stopPropagation();
            openPicker(event.currentTarget);
          }
        }}
      />
      {onDefaultChange && (
        <Stack
          direction="row"
          alignItems="center"
          flexWrap="wrap"
          sx={{ gap: 1, mt: -0.5 }}
        >
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ mr: "auto" }}
          >
            Default:{" "}
            {entries.find((entry) => entry.value === defaultValue)?.label ??
              (configuredDefault
                ? "Unavailable — choose another project"
                : "Automatic")} · this device
          </Typography>
          {selected && selected.value !== defaultValue && (
            <Button
              size="small"
              onClick={() => onDefaultChange(selected.value)}
            >
              Use as default
            </Button>
          )}
          {configuredDefault && (
            <Button
              size="small"
              color="inherit"
              onClick={() => onDefaultChange("")}
            >
              Reset default
            </Button>
          )}
        </Stack>
      )}
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
        slotProps={{
          paper: {
            sx: {
              width: anchor?.clientWidth,
              maxWidth: "calc(100vw - 32px)",
              maxHeight: "min(70dvh, 600px)",
              display: "flex",
              flexDirection: "column",
              border: 1,
              borderColor: "divider",
            },
          },
        }}
      >
        <Stack sx={{ p: 1.5, pb: 0.5, gap: 0.5, flexShrink: 0 }}>
          <TextField
            size="small"
            label={label === "Project"
              ? "Search projects"
              : "Search directories"}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <Search fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                document.querySelector<HTMLElement>(
                  "#workspace-picker-menu [role=menuitem]",
                )?.focus();
              }
              if (event.key === "Enter") event.stopPropagation();
            }}
          />
          {clearable && value && (
            <Button
              color="inherit"
              size="small"
              onClick={() => choose("")}
              sx={{ alignSelf: "flex-start", minHeight: 44 }}
            >
              Clear selection
            </Button>
          )}
          {hasGroups && (
            <FormControlLabel
              label={label === "Project"
                ? "Group by machine and directory"
                : "Group by directory"}
              sx={{
                m: 0,
                alignSelf: "flex-start",
                "& .MuiFormControlLabel-label": {
                  fontSize: "0.875rem",
                  color: "text.secondary",
                },
              }}
              control={
                <Checkbox
                  size="small"
                  sx={{ p: 1.25, ml: -1.25 }}
                  checked={hierarchical}
                  onChange={(_, checked) => {
                    setHierarchical(checked);
                    setPath([]);
                    try {
                      localStorage.setItem(preferenceKey, String(checked));
                    } catch { /* optional preference */ }
                  }}
                />
              }
            />
          )}
          {grouped && branch.path.length > 0 && (
            <WorkspacePickerBreadcrumbs label={label} path={branch.path} navigate={navigate} />
          )}
        </Stack>
        <MenuList
          id="workspace-picker-menu"
          autoFocusItem
          aria-label={label === "Project" ? "Projects" : "Working directories"}
          sx={{
            px: 0.75,
            pb: 0.75,
            overflowY: "auto",
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gridAutoRows: "minmax(44px, auto)",
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.stopPropagation();
            if (event.key === "ArrowLeft" && grouped && branch.path.length) {
              event.preventDefault();
              navigate(branch.path.slice(0, -1));
            }
          }}
        >
          {grouped
            ? [
              ...(pinnedSelection ? [entryRow(pinnedSelection)] : []),
              ...branch.entries.map((entry) =>
                entryRow(entry, branch.label || entry.label, undefined, true)
              ),
              ...[...branch.children.values()].flatMap((child) => {
                if (child.entries.length === 1) {
                  const hasChildren = child.children.size > 0;
                  return [
                    entryRow(
                      child.entries[0]!,
                      child.label,
                      hasChildren ? child.path : undefined,
                    ),
                  ];
                }
                return [
                  <MenuItem
                    key={`group:${JSON.stringify(child.path)}`}
                    onClick={() => navigate(child.path)}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight") {
                        event.preventDefault();
                        navigate(child.path);
                      }
                    }}
                    sx={{
                      gridColumn: "1 / -1",
                      minHeight: 44,
                      gap: 1.25,
                      borderRadius: 1.5,
                    }}
                  >
                    <FolderOutlined
                      fontSize="small"
                      sx={{ color: "text.secondary" }}
                    />
                    <Box
                      sx={{
                        flex: 1,
                        overflowWrap: "anywhere",
                        whiteSpace: "normal",
                      }}
                    >
                      {child.label}
                    </Box>
                    <ChevronRight
                      fontSize="small"
                      sx={{ color: "text.secondary" }}
                    />
                  </MenuItem>,
                ];
              }),
            ]
            : matches.map((entry) => entryRow(entry))}
          {!query && hiddenCount > 0 && (
            <MenuItem
              aria-expanded={showHidden}
              onClick={() => {
                setPath([]);
                setShowHidden(!showHidden);
              }}
              sx={{ gridColumn: "1 / -1", minHeight: 44, borderRadius: 1.5 }}
            >
              {hiddenProjectsToggleLabel(hiddenCount, showHidden)}
            </MenuItem>
          )}
          <ScrollEdges />
        </MenuList>
        {clearable && entries.length === 0 && !query && (
          <Typography sx={{ p: 2 }} color="text.secondary">
            No directories available
          </Typography>
        )}
        {query && matches.length === 0 &&
          (
            <Typography sx={{ p: 2 }} color="text.secondary">
              {label === "Project"
                ? "No matching projects"
                : "No matching directories"}
            </Typography>
          )}
      </Popover>
    </>
  );
}

function WorkspacePickerBreadcrumbs({
  label,
  path,
  navigate,
}: {
  label: string;
  path: string[];
  navigate: (path: string[]) => void;
}): React.JSX.Element {
  return (
    <Breadcrumbs
      aria-label={label === "Project"
        ? "Project path"
        : "Directory path"}
      separator={
        <ChevronRight sx={{ fontSize: glyphSize(16), color: "text.secondary" }} />
      }
      sx={{
        px: 0.5,
        bgcolor: "action.hover",
        borderRadius: 1.5,
        "& .MuiBreadcrumbs-separator": { mx: 0.25 },
        "& .MuiBreadcrumbs-li": { minWidth: 0, maxWidth: "100%" },
        "& .MuiButton-root": {
          minWidth: 0,
          minHeight: 44,
          px: 1,
          textTransform: "none",
          fontSize: "0.875rem",
          overflowWrap: "anywhere",
        },
      }}
    >
      <Button size="small" onClick={() => navigate([])}>
        {label === "Project" ? "All projects" : "All directories"}
      </Button>
      {path.map((part, index) =>
        index === path.length - 1
          ? (
            <Typography
              key={index}
              aria-current="location"
              sx={{
                px: 1,
                py: 1.25,
                fontSize: "0.875rem",
                fontWeight: 600,
                overflowWrap: "anywhere",
              }}
            >
              {part}
            </Typography>
          )
          : (
            <Button
              key={index}
              size="small"
              onClick={() => navigate(path.slice(0, index + 1))}
            >
              {part}
            </Button>
          )
      )}
    </Breadcrumbs>
  );
}
