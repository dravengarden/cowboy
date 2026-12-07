import {
  FormatQuoteOutlined,
  KeyboardArrowDownOutlined,
  KeyboardArrowUpOutlined,
  MyLocation,
} from "@mui/icons-material";
import { Box, Modal } from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { ScrollEdges } from "@cowboy/app-shell";
import {
  Action,
  KeyClaim,
  KeyScope,
  ModalLayer,
  Overlay,
  Stack,
  Text,
  UI_ICON,
  uiSize,
  useUiTokens,
} from "../ui";
import { ToolInspectorDesktopLayout } from "./ToolLineLayoutControl";

type ToolDetailsDesktopProps = {
  dialogRootRef: RefObject<HTMLDivElement | null>;
  heading: string;
  providerLabel: string;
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
  onQuoteToPrompt?: (() => void) | undefined;
  onClose: () => void;
};

function ToolDetailsDesktopFooter({
  runIndex,
  runsLength,
  historyComplete,
  navigationPrefixArmed,
  onPreviousRun,
  onNextRun,
  onLocate,
  onQuoteToPrompt,
}: ToolDetailsDesktopProps): React.JSX.Element {
  return (
    // During a g prefix, buttons still work by click but their direct keys
    // belong to the pending sequence.
    <KeyScope focused={!navigationPrefixArmed}>
      <Stack direction="row" gap="sm" align="center" wrap>
        <Action
          ariaLabel="Previous tool run"
          icon={
            <KeyboardArrowUpOutlined
              sx={{ fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm }}
            />
          }
          shortcut="k"
          disabled={runIndex === 0}
          onClick={onPreviousRun}
        >
          Prev
        </Action>
        <Action
          ariaLabel="Next tool run"
          icon={
            <KeyboardArrowDownOutlined
              sx={{ fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm }}
            />
          }
          shortcut="j"
          disabled={runIndex >= runsLength - 1}
          onClick={onNextRun}
        >
          Next
        </Action>
        <Box
          aria-label={`Tool run ${runIndex + 1} of ${runsLength}${historyComplete ? "" : " loaded"}`}
        >
          <Text role="mono" tone="muted" tabular>
            {runIndex + 1} / {runsLength}
            {historyComplete ? "" : "+"}
          </Text>
        </Box>
        <Action
          ariaLabel="Locate tool in transcript"
          icon={<MyLocation sx={{ fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm }} />}
          shortcut="↵"
          onClick={onLocate}
        >
          Locate
        </Action>
        {onQuoteToPrompt && (
          <Action
            icon={
              <FormatQuoteOutlined
                sx={{ fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm }}
              />
            }
            shortcut="q"
            onClick={onQuoteToPrompt}
          >
            Quote to Prompt
          </Action>
        )}
      </Stack>
    </KeyScope>
  );
}

export function ToolDetailsDesktopDialog(props: ToolDetailsDesktopProps): React.JSX.Element {
  const tokens = useUiTokens();
  const {
    dialogRootRef,
    heading,
    providerLabel,
    runIndex,
    runsLength,
    historyComplete,
    runTitle,
    rawOnly,
    navigationPrefixArmed,
    desktopHistory,
    details,
    onClose,
  } = props;

  return (
    // Keep MUI's modal focus containment, restoration and background
    // isolation, but give all visible chrome to the v4 primitives. The
    // browser already supplies the portal; the existing modal keymap owns
    // Escape (including prefix cancellation and IME), not MUI or the layer.
    <Modal open disablePortal hideBackdrop disableEscapeKeyDown disableScrollLock>
      <Box tabIndex={-1} sx={{ position: "relative", height: "100%", outline: "none" }}>
        <ModalLayer onDismiss={onClose}>
          <Overlay
            intent="inspector"
            surface="desktop"
            size="workspace"
            title={`Tool history inspector · ${heading}`}
            subtitle={`${providerLabel} · Tool ${runIndex + 1} of ${runsLength}${historyComplete ? "" : "+"}${runTitle ? ` · ${runTitle}` : ""}`}
            onClose={onClose}
            bodyPadding={false}
            shortcuts={
              navigationPrefixArmed
                ? [{ keys: "g", label: "Oldest run (prefix armed)" }]
                : [
                    ...(!rawOnly ? [{ keys: "h / l / r", label: "View" }] : []),
                    { keys: "gg / G", label: "Oldest / latest run" },
                  ]
            }
            footer={<ToolDetailsDesktopFooter {...props} />}
            sx={{
              width: "min(1600px, calc(100vw - 48px))",
              height: "min(1100px, calc(100dvh - 48px))",
              maxHeight: "100%",
              bgcolor: tokens.surface.panel,
              // Arbitrarily long tool titles must not steal the close slot
              // or grow the header as the selection changes.
              "& > :first-child > :first-child > span": {
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              },
            }}
          >
            <Box
              ref={dialogRootRef}
              tabIndex={-1}
              data-mui-focusable=""
              data-desktop-modal-keys="own"
              data-ui-tool-inspector="open"
              sx={{
                flex: 1,
                minHeight: 0,
                minWidth: 0,
                display: "grid",
                gridTemplateColumns: "min(248px, 34%) minmax(0, 1fr)",
                outline: "none",
              }}
            >
              <KeyClaim keys={["Esc"]} active={navigationPrefixArmed}>
                {null}
              </KeyClaim>
              {desktopHistory}
              <Box
                data-ui-inspector-canvas=""
                sx={{
                  minHeight: 0,
                  minWidth: 0,
                  overflowY: "auto",
                  overflowX: "hidden",
                  scrollPaddingTop: `max(16px, ${uiSize(12)})`,
                  p: uiSize(12),
                  bgcolor: tokens.surface.panel,
                }}
              >
                <ToolInspectorDesktopLayout.Provider value={true}>
                  {details}
                </ToolInspectorDesktopLayout.Provider>
                <ScrollEdges />
              </Box>
            </Box>
          </Overlay>
        </ModalLayer>
      </Box>
    </Modal>
  );
}
