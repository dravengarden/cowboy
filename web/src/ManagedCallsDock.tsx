import { ScrollEdges } from "@cowboy/app-shell";
import { useStore } from "@cowboy/state-store";
import {
  AccountTree,
  ChevronRight,
  Close,
  ExpandMore,
  InfoOutlined,
  VerticalAlignBottom,
  VerticalAlignTop,
} from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonBase,
  Collapse,
  IconButton,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { type KeyboardEvent, memo, type ReactNode, useState } from "react";
import { CallCleanup } from "./CallCleanup";
import {
  composerStackExpandedStore,
  toggleComposerStackPanel,
} from "./composerStackAccordion";
import {
  COMPOSER_STACK_DISCLOSURE_TIMEOUT,
  composerStackDisclosureSx,
  swallowStrayDisclosureClick,
} from "./composerStackDisclosure";
import { setActiveSessionId } from "./controlPlane";
import { shortcutKey } from "./desktop/commands/imeShortcut";
import { DesktopShortcutBar } from "./desktop/DesktopShortcutBar";
import { desktopScrollbarSx } from "./desktop/desktopScrollbar";
import { HintTooltip } from "./HintTooltip";
import {
  callActive,
  callConversationId,
  callExecutionParameters,
  callStateLabel,
  callsOverview,
  callTitle,
  useManagedCalls,
} from "./managedCalls";
import { displayTitle } from "./managedCalls/CallBadges";
import {
  CallConversation,
  CallDetailView,
  CallHeader,
} from "./managedCalls/CallDetailViews";
import {
  ActiveCallChip,
  CallList,
  DesktopCallRail,
  MobileCallRail,
} from "./managedCalls/CallListViews";
import {
  mobileComposerPanelFrameSx,
  mobileComposerPanelHeaderMinHeight,
} from "./mobileComposerPrimitives";
import { Sheet } from "./Sheet";
import { requestScrollToTop, requestStickToBottom } from "./stickyStore";
import { desktopSize } from "./surface/desktopSize";
import { useReliableTouchTap } from "./useReliableTouchTap";

export {
  displayTitle,
  StateChip,
  VerdictChip,
} from "./managedCalls/CallBadges";
export {
  CallConversation,
  CallDetailView,
  CallHeader,
  ResultSection,
} from "./managedCalls/CallDetailViews";

/** Which call the modal shows, and how deep: its transcript or its details. */
type CallRoute = { call: string; level: "transcript" | "details" };

/** At most this many running calls get a chip; the rest are counted. */
const ACTIVE_CHIP_LIMIT = 3;

export const ManagedCallsDock = memo(function ManagedCallsDock({
  sessionId,
  desktop,
  shortcut,
}: {
  sessionId: string;
  desktop: boolean;
  shortcut?: ReactNode;
}): React.JSX.Element | null {
  const { calls, observedAt, error, refresh } = useManagedCalls(sessionId);
  const expanded = useStore(composerStackExpandedStore()) === "calls";
  const [route, setRoute] = useState<CallRoute | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [desktopDetails, setDesktopDetails] = useState(true);
  const toggle = (): void => {
    if (desktop) toggleComposerStackPanel("calls");
    else {
      // Closing the page leaves it; every open starts at the list. Reset here
      // rather than on close so the closing sheet keeps its content.
      setRoute(null);
      setMobileOpen(true);
    }
  };
  const toggleTap = useReliableTouchTap<HTMLButtonElement>(
    toggle,
    swallowStrayDisclosureClick,
  );
  // An open Mobile page keeps its sheet while its last call is cleaned up;
  // Desktop never shows an empty "0/0" rail.
  if (calls.length === 0 && (observedAt === null || !mobileOpen)) return null;
  const overview = callsOverview(calls);
  const routed = route
    ? calls.find((call) => call.call_id === route.call) ?? null
    : null;
  const level = routed ? route!.level : null;
  const openCall = (call: string): void => {
    setRoute({ call, level: "transcript" });
    if (desktop) setDesktopOpen(true);
    else setMobileOpen(true);
  };
  const back = (): void =>
    setRoute(
      route && route.level === "details"
        ? { call: route.call, level: "transcript" }
        : null,
    );
  // `[` / `]` step through calls in the rail's order.
  const stepCall = (delta: number): void => {
    if (!routed) return;
    const index = calls.findIndex((call) => call.call_id === routed.call_id);
    const next = calls[index + delta];
    if (next) setRoute({ call: next.call_id, level: "transcript" });
  };
  const desktopKeys = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement;
    if (
      event.metaKey || event.ctrlKey || event.altKey ||
      // React bubbles portal events: a Tool inspector opened from the child
      // transcript owns its own keys.
      !event.currentTarget.contains(target) ||
      target.closest("input, textarea, [contenteditable='true']")
    ) return;
    const key = shortcutKey(event.nativeEvent);
    if (key === "i") {
      event.preventDefault();
      setDesktopDetails((open) => !open);
    } else if (key === "o" && routed) {
      event.preventDefault();
      openChild(callConversationId(routed));
    } else if (key === "[" || key === "]") {
      event.preventDefault();
      stepCall(key === "[" ? -1 : 1);
    }
  };
  const stale = error !== null && observedAt !== null;
  function openChild(child: string): void {
    setMobileOpen(false);
    setDesktopOpen(false);
    setActiveSessionId(child);
  }
  const summary = overview.active > 0
    ? `${overview.activeTitle ?? "Working"}${
      overview.active > 1 ? ` +${overview.active - 1}` : ""
    }`
    : overview.failed > 0
    ? `${overview.failed} failed`
    : "All calls finished";
  // Newest first: the chip the Calls shortcut opens is the call that started last.
  const activeCalls = calls
    .filter((call) => callActive(call.state))
    .sort((a, b) => b.created_at_ms - a.created_at_ms);
  return (
    <Box
      data-desktop-calls-surface={desktop ? "true" : undefined}
      sx={{
        // Desktop adopts the same borderless disclosure rail as Queue and
        // Drafts. Mobile keeps its established card and touch geometry.
        ...(desktop
          ? {
            border: 0,
            borderBottom: 1,
            borderColor: "divider",
            borderRadius: 0,
            bgcolor: "transparent",
            transition: "background-color 120ms ease, border-color 120ms ease",
          }
          : { ...mobileComposerPanelFrameSx, border: 0, bgcolor: "transparent" }),
        mb: 0,
        // Own the text color and typography: rows and details are rendered in
        // ButtonBase/Sheet surfaces that would otherwise inherit the page's.
        color: "text.primary",
        typography: "body2",
        overflow: "hidden",
      }}
    >
      {!desktop
        ? <MobileCallRail calls={calls} onOverview={toggle} onOpen={openCall} stale={stale} />
        : (
          // The rail is a toggle plus, while calls run, one chip per call. The
          // chips are buttons of their own, so the toggle cannot wrap them;
          // the rest of the row still toggles on click.
          <Stack
            direction="row"
            alignItems="center"
            onClick={(event): void => {
              if (!(event.target as HTMLElement).closest("button")) toggle();
            }}
            sx={{
              width: "100%",
              minWidth: 0,
              pr: 1,
              minHeight: desktopSize(32),
              gap: "0.375rem",
              cursor: "pointer",
              "@media (pointer: coarse)": {
                minHeight: mobileComposerPanelHeaderMinHeight,
              },
            }}
          >
            <ButtonBase
              {...toggleTap}
              aria-label={expanded ? "Collapse calls" : "Expand calls"}
              aria-expanded={expanded}
              disableRipple
              sx={{
                flexShrink: 0,
                alignSelf: "stretch",
                justifyContent: "flex-start",
                gap: "0.375rem",
                pl: 0.5,
                pr: 0.5,
                borderRadius: 1,
                touchAction: "manipulation",
                "&:active, &:focus-visible": { bgcolor: "action.hover" },
              }}
            >
              {/* With the 0.375rem gap this is the 28px (scaled) chevron
                  column the Queue/Drafts header uses: one shared left edge. */}
              <Box
                sx={{
                  width: desktopSize(22),
                  display: "inline-flex",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {expanded
                  ? <ExpandMore fontSize="small" />
                  : <ChevronRight fontSize="small" />}
              </Box>
              <Typography variant="caption" sx={{ fontWeight: 600 }}>
                Calls
              </Typography>
            </ButtonBase>
            {activeCalls.length > 0
              ? (
                <Box
                  data-calls-active-chips
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 0.5,
                    overflow: "hidden",
                  }}
                >
                  {activeCalls.slice(0, ACTIVE_CHIP_LIMIT).map((call) => (
                    <ActiveCallChip
                      key={call.call_id}
                      call={call}
                      onOpen={(): void => openCall(call.call_id)}
                    />
                  ))}
                  {activeCalls.length > ACTIVE_CHIP_LIMIT && (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ flexShrink: 0, fontWeight: 600 }}
                    >
                      +{activeCalls.length - ACTIVE_CHIP_LIMIT}
                    </Typography>
                  )}
                </Box>
              )
              : (
                <Typography
                  variant="caption"
                  noWrap
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    color: overview.failed > 0 ? "error.main" : "text.secondary",
                    textTransform: "capitalize",
                  }}
                >
                  {summary}
                </Typography>
              )}
            {stale && (
              <Tooltip
                title={`Last updated ${
                  new Date(observedAt).toLocaleTimeString()
                }`}
              >
                <Typography variant="caption" color="warning.main">
                  offline
                </Typography>
              </Tooltip>
            )}
            {overview.findings > 0 && (
              <Typography
                variant="caption"
                color="warning.main"
                sx={{ fontWeight: 600, flexShrink: 0 }}
              >
                {overview.findings} finding{overview.findings === 1 ? "" : "s"}
              </Typography>
            )}
            {shortcut}
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}
            >
              {overview.total - overview.active}/{overview.total}
            </Typography>
          </Stack>
        )}
      {desktop && (
        <Collapse
        in={expanded}
        timeout={COMPOSER_STACK_DISCLOSURE_TIMEOUT}
        sx={composerStackDisclosureSx(expanded)}
      >
          {
            /* The Prompt column is narrow beside the Conversation pane, so the
              list and the selected call's detail stack inside one bounded
              scroller; the parent transcript stays visible next to it. */
          }
          <Stack
            spacing={1}
            data-desktop-aux-list="true"
            sx={{
              p: 1,
              maxHeight: "min(56vh, 680px)",
              overflowY: expanded ? "auto" : "hidden",
              overscrollBehavior: "contain",
            }}
          >
            <CallList
              calls={calls}
              selected={desktopOpen && routed ? routed.call_id : null}
              desktop
              onSelect={openCall}
            />
            <CallCleanup key={sessionId} parent={sessionId} calls={calls} onChange={refresh} />
          </Stack>
        </Collapse>
      )}
      {desktop && (
        <Sheet
          open={desktopOpen && routed !== null}
          onClose={(): void =>
            setDesktopOpen(false)}
          title={routed ? displayTitle(routed) : "Call"}
          desktopMaxWidth={1240}
          desktopFill
        >
          {routed && (
            <Box
              data-desktop-call-modal={routed.call_id}
              data-desktop-keys="own"
              onKeyDown={desktopKeys}
              sx={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                color: "text.primary",
                typography: "body2",
              }}
            >
              <Stack
                direction="row"
                alignItems="center"
                spacing={1}
                sx={{ pb: 1, minWidth: 0 }}
              >
                <Typography
                  variant="subtitle1"
                  noWrap
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    fontWeight: 700,
                    textTransform: "capitalize",
                  }}
                >
                  {callTitle(routed)}
                </Typography>
                <HintTooltip title="Close" shortcut="Escape">
                  <IconButton
                    aria-label="Close call"
                    size="small"
                    onClick={(): void => setDesktopOpen(false)}
                  >
                    <Close fontSize="small" />
                  </IconButton>
                </HintTooltip>
              </Stack>
              <Stack
                direction="row"
                sx={{ flex: 1, minHeight: 0 }}
              >
                {calls.length > 1 && (
                  <DesktopCallRail
                    calls={calls}
                    selected={routed.call_id}
                    onSelect={(call): void =>
                      setRoute({ call, level: "transcript" })}
                  />
                )}
                <CallConversation
                  call={routed}
                  desktop
                  detailsOpen={desktopDetails}
                  onDetails={(): void => setDesktopDetails((open) => !open)}
                />
                {desktopDetails && (
                  <Box
                    data-call-details-panel
                    sx={{
                      width: "clamp(320px, 24vw, 440px)",
                      flexShrink: 0,
                      overflowY: "auto",
                      overscrollBehavior: "contain",
                      ...desktopScrollbarSx,
                      borderLeft: 1,
                      borderColor: "divider",
                      pl: 2,
                      pb: 2,
                    }}
                  >
                    <CallDetailView
                      parent={sessionId}
                      call={routed}
                      desktop
                      onOpenChild={openChild}
                    />
                  <ScrollEdges /></Box>
                )}
              </Stack>
              <Box sx={{ mx: -3, mt: 1, borderTop: 1, borderColor: "divider" }}>
                <DesktopShortcutBar
                  groups={[
                    {
                      label: "Call",
                      slots: [{
                        shortcut: "[/]",
                        label: "Previous / next",
                        availability: calls.length > 1
                          ? "available"
                          : "inactive",
                      }],
                    },
                    {
                      slots: [
                        {
                          shortcut: "I",
                          label: "Details",
                          availability: desktopDetails ? "active" : "available",
                        },
                        { shortcut: "O", label: "Open as session" },
                        { shortcut: "Esc", label: "Close" },
                      ],
                    },
                  ]}
                />
              </Box>
            </Box>
          )}
        </Sheet>
      )}
      {!desktop && (
        <Sheet
          open={mobileOpen}
          onClose={(): void => setMobileOpen(false)}
          title={!routed
            ? "Calls"
            : level === "details"
            ? "Details"
            // The transcript level names itself in its dense header.
            : displayTitle(routed)}
          denseHeader={routed && level === "transcript"
            ? <CallHeader call={routed} />
            : undefined}
          onBack={routed ? back : undefined}
          islandActions={routed && level === "transcript"
            ? [
              {
                label: "Scroll to start",
                icon: <VerticalAlignTop fontSize="small" />,
                onActivate: (): void =>
                  requestScrollToTop(callConversationId(routed)),
              },
              {
                label: "Details",
                icon: <InfoOutlined fontSize="small" />,
                onActivate: (): void =>
                  setRoute({ call: routed.call_id, level: "details" }),
              },
              {
                // There is no Follow toggle here; this is the way back to the
                // newest message after reading earlier ones.
                label: "Scroll to latest",
                icon: <VerticalAlignBottom fontSize="small" />,
                onActivate: (): void =>
                  requestStickToBottom(callConversationId(routed)),
              },
            ]
            : undefined}
          fill={level === "transcript"}
          forceSheet
          cover
          portal
        >
          {routed && level === "transcript"
            ? (
              <CallConversation
                call={routed}
                desktop={false}
                onDetails={(): void =>
                  setRoute({ call: routed.call_id, level: "details" })}
              />
            )
            : (
              <Box sx={{ pb: 2, color: "text.primary", typography: "body2" }}>
                {routed
                  ? (
                    <CallDetailView
                      parent={sessionId}
                      call={routed}
                      desktop={false}
                      onOpenChild={openChild}
                    />
                  )
                  : (
                    <Stack spacing={1}>
                      <CallCleanup key={sessionId} parent={sessionId} calls={calls} onChange={refresh} />
                      <CallList calls={calls} selected={null} desktop={false} onSelect={openCall} />
                    </Stack>
                  )}
              </Box>
            )}
        </Sheet>
      )}
    </Box>
  );
});

/** Shown instead of the Prompt in a managed child: one controller owns it.
 * Details opens the same call details the parent's Calls modal shows. */
export function ManagedChildNotice(
  { parent, child }: { parent: string; child: string },
): React.JSX.Element {
  const { calls } = useManagedCalls(parent);
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up("md"));
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The newest call that ran this child (a continued child has several).
  const call = calls
    .filter((candidate) => candidate.child_session_id === child)
    .sort((left, right) => right.created_at_ms - left.created_at_ms)[0];
  return (
    <Box
      sx={{
        m: 1,
        p: 1.5,
        border: 1,
        borderColor: "divider",
        borderRadius: 2,
        bgcolor: "background.default",
      }}
    >
      <Stack direction="row" spacing={1.5} alignItems="center">
        <AccountTree fontSize="small" sx={{ color: "text.secondary" }} />
        <Typography variant="body2" sx={{ flex: 1 }}>
          This read-only child conversation is controlled by its parent's
          managed call.
        </Typography>
        {call && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<InfoOutlined fontSize="small" />}
            onClick={(): void => setDetailsOpen(true)}
            sx={{ minHeight: desktop ? desktopSize(30) : 44 }}
          >
            Details
          </Button>
        )}
        <Button
          size="small"
          variant="outlined"
          onClick={(): void => setActiveSessionId(parent)}
          sx={{ minHeight: desktop ? desktopSize(30) : 44 }}
        >
          Open parent
        </Button>
      </Stack>
      {call && (
        <Sheet
          open={detailsOpen}
          onClose={(): void => setDetailsOpen(false)}
          title="Details" islandContext={desktop ? undefined : { title: displayTitle(call), status: callStateLabel(call), facts: callExecutionParameters(call).filter(fact => fact.value !== "Not recorded") }}
          {...(desktop ? { desktopMaxWidth: 560 } : { forceSheet: true })}
          cover
          portal
        >
          <Box sx={{ pb: 2, color: "text.primary", typography: "body2" }}>
            <CallDetailView
              parent={parent}
              call={call}
              desktop={desktop}
            />
          </Box>
        </Sheet>
      )}
    </Box>
  );
}
