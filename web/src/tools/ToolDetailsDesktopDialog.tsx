import {
  KeyboardArrowDown,
  MyLocation,
  NavigateBefore,
  NavigateNext,
} from "@mui/icons-material";
import {
  Box,
  Button,
  Dialog,
  DialogContent,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { ScrollEdges } from "@cowboy/app-shell";
import { sequentialShortcutAvailability } from "../desktop/commands/shortcutAvailability";
import {
  desktopDialogSlotProps,
  InstantModalTransition,
  isImeBlockedEscape,
} from "../desktop/DesktopModal";
import {
  DesktopShortcutBar,
  type DesktopShortcutGroup,
} from "../desktop/DesktopShortcutBar";

function ToolDetailsDesktopHeader({
  heading,
  runIndex,
  runsLength,
  historyComplete,
  runTitle,
  onPreviousRun,
  onNextRun,
  onLocate,
  onClose,
}: {
  heading: string;
  runIndex: number;
  runsLength: number;
  historyComplete: boolean;
  runTitle: string | null;
  onPreviousRun: () => void;
  onNextRun: () => void;
  onLocate: () => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Box
      sx={{
        px: 2.5,
        py: 1.25,
        display: "grid",
        gridTemplateColumns: "clamp(280px, 24vw, 380px) minmax(0, 1fr)",
        alignItems: "center",
        gap: 2.5,
        borderBottom: 1,
        borderColor: "divider",
        userSelect: "none",
      }}
    >
      <Box>
        <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
          Tool history inspector
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Review what the agent ran, changed, and observed
        </Typography>
      </Box>
      <Stack
        direction="row"
        alignItems="center"
        spacing={1.25}
        sx={{ minWidth: 0 }}
      >
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography variant="body2" noWrap sx={{ fontWeight: 750 }}>
            {heading}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontVariantNumeric: "tabular-nums" }}
          >
            Run {runIndex + 1} of {runsLength}
            {historyComplete ? "" : "+"}
            {runTitle ? ` · ${runTitle}` : ""}
          </Typography>
        </Box>
        <Button
          disabled={runIndex === 0}
          onClick={onPreviousRun}
          startIcon={<NavigateBefore />}
          sx={{ textTransform: "none", flexShrink: 0 }}
        >
          Previous
        </Button>
        <Button
          disabled={runIndex >= runsLength - 1}
          onClick={onNextRun}
          endIcon={<NavigateNext />}
          sx={{ textTransform: "none", flexShrink: 0 }}
        >
          Next
        </Button>
        <Tooltip title="Locate in transcript">
          <IconButton
            aria-label="Locate tool in transcript"
            onClick={onLocate}
          >
            <MyLocation fontSize="small" />
          </IconButton>
        </Tooltip>
        <Button
          onClick={onClose}
          endIcon={<KeyboardArrowDown />}
          sx={{ textTransform: "none", flexShrink: 0 }}
        >
          Close
        </Button>
      </Stack>
    </Box>
  );
}

function toolDetailsShortcutGroups(
  rawOnly: boolean,
  navigationPrefixArmed: boolean,
): readonly DesktopShortcutGroup[] {
  return [
    {
      label: "Navigate",
      slots: [
        {
          shortcut: "J/K",
          label: "Run",
          availability: navigationPrefixArmed ? "inactive" : "available",
        },
        {
          shortcut: "H/L",
          label: "View",
          availability: rawOnly || navigationPrefixArmed ? "inactive" : "available",
        },
        {
          shortcut: "Enter",
          label: "Locate",
          availability: navigationPrefixArmed ? "inactive" : "available",
        },
      ],
    },
    {
      label: "Go",
      slots: [
        {
          shortcut: "G",
          label: "Prefix",
          availability: sequentialShortcutAvailability({
            scopeAvailable: true,
            armed: navigationPrefixArmed,
            prefix: true,
          }),
        },
        {
          shortcut: "G",
          label: "Oldest",
          availability: sequentialShortcutAvailability({
            scopeAvailable: true,
            armed: navigationPrefixArmed,
            prefix: false,
          }),
        },
        {
          shortcut: "Shift+G",
          label: "Latest",
          availability: navigationPrefixArmed ? "inactive" : "available",
        },
      ],
    },
    {
      slots: [{
        shortcut: "Esc",
        label: navigationPrefixArmed ? "Cancel prefix" : "Close",
      }],
    },
  ];
}

export function ToolDetailsDesktopDialog({
  dialogRootRef,
  heading,
  runIndex,
  runsLength,
  historyComplete,
  runTitle,
  rawOnly,
  navigationPrefixArmed,
  desktopHistory,
  details,
  onPreviousRun,
  onNextRun,
  onLocate,
  onClose,
}: {
  dialogRootRef: RefObject<HTMLDivElement | null>;
  heading: string;
  runIndex: number;
  runsLength: number;
  historyComplete: boolean;
  runTitle: string | null;
  rawOnly: boolean;
  navigationPrefixArmed: boolean;
  desktopHistory: ReactNode;
  details: ReactNode;
  onPreviousRun: () => void;
  onNextRun: () => void;
  onLocate: () => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Dialog
      open
      onClose={(e, r) => { if (!isImeBlockedEscape(e, r)) onClose(); }}
      maxWidth={false}
      fullWidth
      disableScrollLock
      slots={{ transition: InstantModalTransition }}
      slotProps={desktopDialogSlotProps({
        onClose,
        paperSx: {
          width: "calc(100vw - 32px)",
          maxWidth: 1600,
          height: "calc(100dvh - 32px)",
          maxHeight: 1100,
          m: 2,
          overflow: "hidden",
        },
      })}
    >
      <Box
        ref={dialogRootRef}
        data-desktop-modal-keys="own"
        sx={{
          height: "100%",
          minHeight: 0,
          display: "grid",
          gridTemplateRows: "auto minmax(0, 1fr) auto",
        }}
      >
        <ToolDetailsDesktopHeader
          heading={heading}
          runIndex={runIndex}
          runsLength={runsLength}
          historyComplete={historyComplete}
          runTitle={runTitle}
          onPreviousRun={onPreviousRun}
          onNextRun={onNextRun}
          onLocate={onLocate}
          onClose={onClose}
        />
        <Box
          sx={{
            minHeight: 0,
            display: "grid",
            gridTemplateColumns: "clamp(280px, 24vw, 380px) minmax(0, 1fr)",
          }}
        >
          {desktopHistory}
          <DialogContent
            sx={{
              minHeight: 0,
              overflowY: "auto",
              px: { md: 3, xl: 4 },
              py: 2.5,
            }}
          >
            {details}
          <ScrollEdges /></DialogContent>
        </Box>
        <DesktopShortcutBar
          groups={toolDetailsShortcutGroups(rawOnly, navigationPrefixArmed)}
        />
      </Box>
    </Dialog>
  );
}
