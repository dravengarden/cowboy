import { cssTint, tokenVar, shadeVar } from "../ui/themes/variables";
import { ScrollEdges } from "@cowboy/app-shell";
import { Box, ButtonBase, CircularProgress, Stack, Typography } from "@mui/material";
import { useMemo } from "react";
import { desktopScrollbarSx } from "../desktop/desktopScrollbar";
import {
  callActive,
  callAgeLabel,
  callGroup,
  callModelLabel,
  callPreviewTitles,
  callStateLabel,
  callsOverview,
  callTimesTitle,
  callTitle,
  callTone,
  elapsedLabel,
  type ManagedCallSummary,
  providerLabel,
  startedLabel,
  useCallClock,
} from "../managedCalls";
import { ProviderIcon } from "../ProviderIcon";
import { desktopSize } from "../surface/desktopSize";
import { useReliableTouchTap } from "../useReliableTouchTap";
import {
  CallAccountBadge,
  CallOutcomeBadge,
  placementLabel,
  useSecondClock,
} from "./CallBadges";

export function CallRow({
  call,
  selected,
  desktop,
  now,
  onSelect,
}: {
  call: ManagedCallSummary;
  selected: boolean;
  desktop: boolean;
  now: number;
  onSelect: () => void;
}): React.JSX.Element {
  const tap = useReliableTouchTap<HTMLButtonElement>(onSelect);
  const end = callActive(call.state) ? now : call.updated_at_ms;
  return (
    <ButtonBase
      {...tap}
      aria-current={selected ? "true" : undefined}
      aria-label={`${providerLabel(call.provider)} ${callTitle(call)}: ${callStateLabel(call)}`}
      {...(desktop
        ? { "data-desktop-item": `call-${call.call_id}`, tabIndex: -1 }
        : {})}
      sx={{
        width: "100%",
        textAlign: "left",
        display: "grid",
        gridTemplateColumns: "auto minmax(0, 1fr)",
        columnGap: 1,
        rowGap: 0.25,
        alignItems: "center",
        borderRadius: 1,
        px: 1,
        py: desktop ? 0.625 : 1,
        minHeight: desktop ? 40 : 56,
        bgcolor: selected ? "action.selected" : "transparent",
        "&:hover": { bgcolor: selected ? "action.selected" : "action.hover" },
        "&:focus-visible": {
          outline: "2px solid",
          outlineColor: "primary.main",
        },
      }}
    >
      <Box sx={{ gridColumn: 1, gridRow: 1, display: "inline-flex", width: "1rem" }}>
        <ProviderIcon provider={call.provider} sx={{ fontSize: "1rem" }} />
      </Box>
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        sx={{ gridColumn: 2, gridRow: 1, minWidth: 0 }}
      >
        <Typography
          variant="body2"
          noWrap
          sx={{ flex: 1, minWidth: 0, fontWeight: 600, textTransform: "capitalize" }}
        >
          {callTitle(call)}
        </Typography>
        <CallOutcomeBadge call={call} />
      </Stack>
      <Box
        sx={{
          gridColumn: 2,
          display: "flex",
          alignItems: "center",
          gap: 0.75,
          minWidth: 0,
          typography: "caption",
          color: "text.secondary",
        }}
      >
        <CallAccountBadge call={call} />
        <Box
          component="span"
          sx={{
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={`${callModelLabel(call)} · ${placementLabel(call)}`}
        >
          {callModelLabel(call)} · {placementLabel(call)}
        </Box>
        <Box
          component="span"
          title={callTimesTitle(call)}
          aria-label={`started ${startedLabel(call.created_at_ms)} · ${elapsedLabel(call.created_at_ms, end)}`}
          sx={{
            flexShrink: 0,
            ml: "auto",
            whiteSpace: "nowrap",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {startedLabel(call.created_at_ms)} · {elapsedLabel(call.created_at_ms, end)}
        </Box>
      </Box>
      {call.error && (
        <Typography
          variant="caption"
          color="error"
          component="div"
          noWrap
          sx={{ gridColumn: 2, minWidth: 0 }}
        >
          {call.error.detail ?? call.error.code}
        </Typography>
      )}
    </ButtonBase>
  );
}

export function CallList({
  calls,
  selected,
  desktop,
  onSelect,
}: {
  calls: readonly ManagedCallSummary[];
  selected: string | null;
  desktop: boolean;
  onSelect: (call: string) => void;
}): React.JSX.Element {
  const now = Date.now();
  // Group by the caller's explicit group label; never by parsing prose.
  const groups = useMemo(() => {
    const map = new Map<string, ManagedCallSummary[]>();
    for (const call of calls) {
      const key = callGroup(call) ?? "";
      map.set(key, [...(map.get(key) ?? []), call]);
    }
    return [...map.entries()];
  }, [calls]);
  return (
    <Stack spacing={desktop ? 1 : 1.5}>
      {groups.map(([group, members]) => (
        <Box key={group} role="group" aria-label={group || undefined}>
          {group && (
            <Typography
              variant="overline"
              color="text.secondary"
              component="div"
              noWrap
              sx={{
                px: 1,
                pb: 0.25,
                fontSize: "0.6875rem",
                fontWeight: 700,
                lineHeight: 1.6,
                letterSpacing: "0.04em",
              }}
            >
              {group}
              <Box
                component="span"
                sx={{ ml: 0.75, fontWeight: 500, color: "text.disabled" }}
              >
                {members.length}
              </Box>
            </Typography>
          )}
          {members.map((call) => (
            <CallRow
              key={call.call_id}
              call={call}
              selected={call.call_id === selected}
              desktop={desktop}
              now={now}
              onSelect={(): void => onSelect(call.call_id)}
            />
          ))}
        </Box>
      ))}
    </Stack>
  );
}

function CallPreviewConfiguration({ call }: { call: ManagedCallSummary }): React.JSX.Element {
  const model = call.configuration?.model || call.preset;
  const reasoning = call.configuration?.reasoning_effort || call.configuration?.effort;
  const permission = call.configuration?.permission_mode || call.configuration?.sandbox_mode;
  return (
    <Box
      data-call-preview-configuration
      sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0 }}
    >
      {model || reasoning ? (
        <>
          {model && (
            <Typography
              variant="caption"
              color="text.secondary"
              noWrap
              title={call.configuration?.model ? `Model: ${model}` : `Preset: ${model}`}
              sx={{ minWidth: 0, fontSize: "0.75rem" }}
            >
              {call.configuration?.model ? model : `Preset: ${model}`}
            </Typography>
          )}
          {reasoning && (
            <Typography
              data-call-preview-reasoning
              variant="caption"
              color="text.secondary"
              noWrap
              title={`Reasoning: ${reasoning}`}
              sx={{ flexShrink: 0, fontSize: "0.75rem" }}
            >
              {model ? "· " : ""}
              {reasoning}
            </Typography>
          )}
        </>
      ) : (
        <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: "0.75rem" }}>
          Model not recorded
        </Typography>
      )}
      {permission && (
        <Typography
          variant="caption"
          color="text.secondary"
          noWrap
          title={`Permission: ${permission}`}
          sx={{ minWidth: 0, fontSize: "0.6875rem" }}
        >
          · {permission}
        </Typography>
      )}
    </Box>
  );
}

/** Parent-scoped managed calls above the Prompt: a compact summary card for mobile rails. */
export function CallPreview({
  call,
  title,
  now,
  onOpen,
}: {
  call: ManagedCallSummary;
  title: string;
  now: number;
  onOpen: () => void;
}): React.JSX.Element {
  const tap = useReliableTouchTap<HTMLButtonElement>(onOpen);
  const active = callActive(call.state);
  const tone = callTone(call.state);
  const end = active ? Date.now() : (call.finished_at_ms ?? call.updated_at_ms);
  const time = callAgeLabel(call.started_at_ms ?? call.created_at_ms, now);
  return (
    <ButtonBase
      {...tap}
      data-call-preview={call.call_id}
      aria-label={`Open ${title}: ${callStateLabel(call)}`}
      title={`${callTimesTitle(call)} · ${placementLabel(call)} · ${callModelLabel(call)}`}
      sx={{
        flex: "0 0 auto",
        width: "max-content",
        minWidth: "14rem",
        maxWidth: "22rem",
        minHeight: 44,
        borderRadius: 1,
        textAlign: "left",
        justifyContent: "flex-start",
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
      }}
    >
      <Stack
        spacing={0.25}
        sx={(theme) => {
          const dark = theme.palette.mode === "dark";
          const paper = tokenVar("surface.panel");
          const fill = active
            ? `color-mix(in oklch, ${paper} ${dark ? 88 : 90}%, ${tokenVar("accent.solid")})`
            : tone === "error"
              ? `color-mix(in oklch, ${paper} ${dark ? 90 : 95}%, ${tokenVar("status.error.solid")})`
              : paper;
          const shadow = dark
            ? `0 1px 3px ${cssTint(shadeVar(theme.palette.mode), 0.28)}, inset 0 1px 0 color-mix(in oklch, var(--cb-text-primary) ${active ? 9 : 5.5}%, transparent)`
            : active
              ? `0 2px 8px ${cssTint(tokenVar("accent.solid"), 0.14)}, 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent)`
              : "0 1px 4px color-mix(in oklch, var(--cb-text-primary) 4.5%, transparent), 0 1px 2px color-mix(in oklch, var(--cb-text-primary) 4%, transparent)";
          return {
            minWidth: 0,
            width: "100%",
            minHeight: 44,
            px: 1,
            py: 0.75,
            borderRadius: "inherit",
            bgcolor: fill,
            boxShadow: shadow,
            justifyContent: "center",
          };
        }}
      >
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
          <ProviderIcon provider={call.provider} sx={{ fontSize: "1rem", flexShrink: 0 }} />
          <Typography
            data-call-preview-title
            variant="caption"
            noWrap
            sx={{ minWidth: 0, fontSize: "0.8125rem", fontWeight: 600, textTransform: "capitalize" }}
          >
            {title}
          </Typography>
          <CallAccountBadge call={call} />
        </Stack>
        <CallPreviewConfiguration call={call} />
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ minWidth: 0 }}>
          {active && <CircularProgress size="0.75rem" thickness={5} />}
          <Typography
            variant="caption"
            noWrap
            sx={{
              color:
                tone === "error"
                  ? "error.main"
                  : tone === "success"
                    ? "success.main"
                    : active
                      ? "primary.main"
                      : "text.secondary",
              fontSize: "0.75rem",
              flexShrink: 0,
            }}
          >
            {callStateLabel(call)}
            {end - call.created_at_ms >= 1000 ? ` · ${elapsedLabel(call.created_at_ms, end)}` : ""}
          </Typography>
          <Typography
            component="time"
            dateTime={new Date(call.started_at_ms ?? call.created_at_ms).toISOString()}
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ flexShrink: 0, fontSize: "0.6875rem", fontVariantNumeric: "tabular-nums" }}
          >
            · {time}
          </Typography>
        </Stack>
      </Stack>
    </ButtonBase>
  );
}

export function MobileCallRail({
  calls,
  onOverview,
  onOpen,
  stale,
}: {
  calls: ManagedCallSummary[];
  onOverview: () => void;
  onOpen: (id: string) => void;
  stale: boolean;
}): React.JSX.Element {
  const tap = useReliableTouchTap<HTMLButtonElement>(onOverview);
  const now = useCallClock();
  const overview = callsOverview(calls);
  const titles = callPreviewTitles(calls);
  const ordered = [...calls].sort((a, b) => b.created_at_ms - a.created_at_ms);
  return (
    <Stack direction="row" alignItems="stretch" sx={{ minWidth: 0, gap: 0.5, py: 0.5 }}>
      <ButtonBase
        {...tap}
        aria-label="Open calls"
        sx={{ flexShrink: 0, px: 1, minHeight: 44 }}
      >
        <Stack alignItems="center" spacing={0.25}>
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            Calls
          </Typography>
          <Typography
            variant="caption"
            color={stale ? "warning.main" : "text.secondary"}
          >
            {stale ? "offline" : `${overview.total - overview.active}/${overview.total}`}
          </Typography>
        </Stack>
      </ButtonBase>
      <Box
        data-call-preview-rail
        data-mobile-drawer-ignore
        role="group"
        aria-label="Call previews"
        sx={{
          display: "flex",
          minWidth: 0,
          flex: 1,
          gap: 0.5,
          overflowX: "auto",
          overscrollBehaviorX: "contain",
          scrollbarWidth: "none",
          "&::-webkit-scrollbar": { display: "none" },
        }}
      >
        {ordered.map((call) => (
          <CallPreview
            key={call.call_id}
            call={call}
            title={titles.get(call.call_id)!}
            now={now}
            onOpen={() => onOpen(call.call_id)}
          />
        ))}
      </Box>
    </Stack>
  );
}

/** Desktop: the Calls modal's left rail. Switching calls keeps the modal, so
 * a review round reads like tabs instead of close-and-reopen. */
export function DesktopCallRail({
  calls,
  selected,
  onSelect,
}: {
  calls: readonly ManagedCallSummary[];
  selected: string;
  onSelect: (call: string) => void;
}): React.JSX.Element {
  const now = useSecondClock(calls.some((call) => callActive(call.state)));
  return (
    <Box
      component="nav"
      aria-label="Calls"
      data-call-rail
      sx={{
        width: "clamp(220px, 18vw, 300px)",
        flexShrink: 0,
        overflowY: "auto",
        overscrollBehavior: "contain",
        ...desktopScrollbarSx,
        borderRight: 1,
        borderColor: "divider",
        pr: 1,
        display: "flex",
        flexDirection: "column",
        gap: 0.25,
      }}
    >
      {calls.map((call) => {
        const active = callActive(call.state);
        const current = call.call_id === selected;
        const end = active ? now : (call.finished_at_ms ?? call.updated_at_ms);
        return (
          <ButtonBase
            key={call.call_id}
            data-call-rail-item={call.call_id}
            aria-current={current ? "true" : undefined}
            aria-label={`${callTitle(call)}: ${callStateLabel(call)}`}
            onClick={(): void => onSelect(call.call_id)}
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: "stretch",
              gap: 0.375,
              px: 1,
              py: 0.75,
              borderRadius: 1,
              textAlign: "left",
              bgcolor: current ? "action.selected" : "transparent",
              "&:hover": { bgcolor: current ? "action.selected" : "action.hover" },
              "&:focus-visible": {
                outline: "2px solid",
                outlineColor: "primary.main",
                outlineOffset: -2,
              },
            }}
          >
            <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
              <ProviderIcon provider={call.provider} sx={{ fontSize: "1rem", flexShrink: 0 }} />
              <Typography
                variant="caption"
                noWrap
                sx={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: "0.8125rem",
                  fontWeight: current ? 700 : 600,
                  textTransform: "capitalize",
                }}
              >
                {callTitle(call)}
              </Typography>
            </Stack>
            <Stack
              direction="row"
              spacing={0.5}
              alignItems="center"
              sx={{ minWidth: 0, pl: "1.375rem" }}
            >
              <CallOutcomeBadge call={call} />
              <Typography
                variant="caption"
                color="text.secondary"
                noWrap
                sx={{ fontVariantNumeric: "tabular-nums", minWidth: 0 }}
              >
                {elapsedLabel(call.created_at_ms, end)}
              </Typography>
            </Stack>
          </ButtonBase>
        );
      })}
      <ScrollEdges />
    </Box>
  );
}

/** Desktop: a running call in the collapsed Calls rail. One click (or `␣G`
 * for the newest) opens its live transcript without expanding the list. */
export function ActiveCallChip({
  call,
  onOpen,
}: {
  call: ManagedCallSummary;
  onOpen: () => void;
}): React.JSX.Element {
  const now = useSecondClock(true);
  return (
    <ButtonBase
      data-call-chip={call.call_id}
      aria-label={`Open ${callTitle(call)}: ${callStateLabel(call)}`}
      title={`${callModelLabel(call)} · ${placementLabel(call)}`}
      onClick={(event): void => {
        event.stopPropagation();
        onOpen();
      }}
      sx={(theme) => ({
        flexShrink: 1,
        minWidth: 0,
        maxWidth: "18rem",
        height: desktopSize(22),
        px: 0.75,
        gap: 0.5,
        borderRadius: 999,
        color: "primary.main",
        bgcolor: cssTint(
          tokenVar("accent.solid"),
          theme.palette.mode === "dark" ? 0.22 : 0.12,
        ),
        "&:hover, &:focus-visible": {
          bgcolor: cssTint(
            tokenVar("accent.solid"),
            theme.palette.mode === "dark" ? 0.32 : 0.2,
          ),
        },
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
      })}
    >
      <CircularProgress
        size={desktopSize(10)}
        thickness={5}
        color="inherit"
        sx={{ flexShrink: 0 }}
      />
      <ProviderIcon provider={call.provider} sx={{ fontSize: "0.875rem", flexShrink: 0 }} />
      <Box
        component="span"
        sx={{
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          fontSize: "0.75rem",
          fontWeight: 600,
          textTransform: "capitalize",
        }}
      >
        {callTitle(call)}
      </Box>
      <Box
        component="span"
        sx={{
          flexShrink: 0,
          fontSize: "0.6875rem",
          fontVariantNumeric: "tabular-nums",
          opacity: 0.8,
        }}
      >
        {elapsedLabel(call.started_at_ms ?? call.created_at_ms, now)}
      </Box>
    </ButtonBase>
  );
}
