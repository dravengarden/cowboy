import { Box, ButtonBase } from "@mui/material";
import {
  AccountTreeOutlined,
  CallSplitOutlined,
  FactCheckOutlined,
  PendingActionsOutlined,
  ScheduleOutlined,
  TerminalOutlined,
  SubdirectoryArrowRightRounded,
} from "@mui/icons-material";
import type { MouseEvent, ReactNode } from "react";
import { type BackgroundWorkItem, workPreview, workModelLabel, workTime } from "./backgroundWorkModel";
import { HintTooltip } from "./HintTooltip";
import { ProviderIcon } from "./ProviderIcon";
import { Text } from "./ui/primitives/layout";
import { MicroBadge } from "./ui/primitives/MicroBadge";
import { StatusGlyph } from "./ui/primitives/StatusGlyph";
import { useUiTokens } from "./ui/primitives/useUiTokens";
import { uiFocusItemSx } from "./ui/primitives/focusStyles";
import { uiHoverRow } from "./ui/primitives/hoverStyles";
import {
  UI_DEFAULT_ROOT_PX,
  UI_HIT_TARGET,
  UI_ICON,
  UI_TYPE,
  uiSize,
} from "./ui/tokens/designTokens";
import { EntityTooltipWidget } from "./ui/tooltip/TooltipWidgets";

const ICONS = {
  delegate: SubdirectoryArrowRightRounded,
  review: FactCheckOutlined,
  call: CallSplitOutlined,
  subagent: AccountTreeOutlined,
  command: TerminalOutlined,
  automation: ScheduleOutlined,
  approval: PendingActionsOutlined,
};

export function BackgroundWorkRow({
  item,
  desktop,
  now,
  onOpen,
  selected,
  roster = false,
  suffix,
  lastLine,
  reserveOutput = false,
  expanded,
}: {
  item: BackgroundWorkItem;
  desktop: boolean;
  now: number;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
  selected?: boolean | undefined;
  roster?: boolean;
  suffix?: ReactNode;
  lastLine?: string | undefined;
  reserveOutput?: boolean;
  expanded?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const Icon = ICONS[item.kind];
  const label = workModelLabel(item);
  const timer = workTime(item, now);
  const due = item.dueAtMs !== undefined && item.status === "running" && item.dueAtMs <= now;
  const diagnostic = due ? "Due · awaiting confirmation" : item.diagnostic;
  const glyph =
    item.status === "needs_you"
      ? "interrupted"
      : item.status === "queued"
        ? "waiting"
        : item.status;
  const row = (
    <ButtonBase
      role={roster ? "option" : undefined}
      aria-expanded={expanded}
      aria-selected={roster ? selected : undefined}
      data-task-option={roster ? item.key : undefined}
      data-desktop-item={roster && desktop ? "true" : undefined}
      data-desktop-current={roster && desktop && selected ? "true" : undefined}
      data-background-work-row={item.key}
      data-work-status={item.status}
      data-work-diagnostic={diagnostic}
      aria-label={[
        item.toolOnly ? workPreview(item) : item.title,
        item.status.replace("_", " "),
        timer,
        item.provider,
        label,
        diagnostic,
      ]
        .filter(Boolean)
        .join(", ")}
      onClick={onOpen}
      sx={{
        width: "100%",
        minWidth: 0,
        containerType: "inline-size",
        height: desktop ? uiSize(UI_HIT_TARGET.row + (reserveOutput ? 18 : 0)) : "auto",
        minHeight: desktop ? undefined : 44,
        px: uiSize(6),
        gap: uiSize(6),
        justifyContent: "flex-start",
        textAlign: "left",
        color: item.status === "done" ? tokens.text.muted : tokens.text.primary,
        ...uiHoverRow(tokens, Boolean(selected)),
        ...(desktop && { "&:focus-visible, &.Mui-focusVisible": uiFocusItemSx(true) }),
      }}
    >
      {!item.toolOnly && <StatusGlyph status={glyph} tooltip={false} label={item.status.replace("_", " ")} />}
      <Icon sx={{ fontSize: UI_ICON.sm, flexShrink: 0, color: tokens.text.secondary }} />
      <Box
        sx={{
          flex: "1 1 35%",
          minWidth: 0,
          display: "flex",
          flexDirection: desktop ? "row" : "column",
          alignItems: desktop ? "center" : "stretch",
          gap: desktop ? uiSize(6) : 0,
        }}
      >
        <Box data-work-title sx={{ flex: "1 1 50%", minWidth: 0 }}>
          <Text role={item.toolOnly ? "mono" : "body"} truncate tone={item.status === "done" ? "muted" : "primary"}>
            {item.toolOnly ? workPreview(item) : item.title}
            {suffix}
          </Text>
          {reserveOutput && <Text role="mono" truncate tone="muted" sx={{ height: uiSize(16), fontSize: UI_TYPE.xs }}><span data-background-last-line>{lastLine}</span></Text>}
        </Box>
        <WorkMetadataLine item={item} desktop={desktop} label={label} timer={timer} />
      </Box>
      {item.toolOnly && <>
        {item.route && <MicroBadge id="route" label={`Execution route: ${item.route}`} icon={item.route} tooltip={false} />}
        {item.exit && item.exit !== "exit 0" && <Text role="micro" tone="error">{item.exit}</Text>}
        <StatusGlyph status={glyph} tooltip={false} label={item.status.replace("_", " ")} />
      </>}
    </ButtonBase>
  );
  return desktop ? (
    <HintTooltip
      title=""
      density="card"
      tooltipGroup="list"
      widget={
        <EntityTooltipWidget
          title={item.toolOnly ? workPreview(item) : item.title}
          subtitle={item.kind}
          rows={workMetadata({ ...item, diagnostic })}
        />
      }
    >
      {row}
    </HintTooltip>
  ) : (
    row
  );
}

function workMetadata(item: BackgroundWorkItem) {
  return [
    ["Provider", item.provider],
    ["Model", item.model],
    ["Reasoning", item.reasoning],
    ["Preset", item.preset],
    ["Route", item.route],
    [
      "Started",
      item.startedAtMs === undefined ? undefined : new Date(item.startedAtMs).toLocaleString(),
    ],
    [
      "Finished",
      item.finishedAtMs === undefined ? undefined : new Date(item.finishedAtMs).toLocaleString(),
    ],
    ["Due", item.dueAtMs === undefined ? undefined : new Date(item.dueAtMs).toLocaleString()],
    ["Tokens", item.usage?.toLocaleString()],
    ["Verdict", item.verdict],
    ["Findings", item.findings?.toString()],
    ["Status", item.diagnostic],
  ].flatMap(([name, value]) => (name && value ? [{ label: name, value }] : []));
}

function WorkMetadataLine({
  item,
  desktop,
  label,
  timer,
}: {
  item: BackgroundWorkItem;
  desktop: boolean;
  label: string;
  timer: string;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        minWidth: 0,
        alignItems: "center",
        gap: uiSize(4),
        flex: desktop ? "0 2 auto" : undefined,
        overflow: "hidden",
      }}
    >
      {item.provider && (
        <ProviderIcon
          provider={item.provider}
          providerVersion={item.providerVersion}
          providerDigest={item.providerDigest}
          sx={{
            fontSize: UI_ICON.sm,
            flexShrink: 0,
            ...(desktop && {
              [`@container (max-width: ${120 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
            }),
          }}
        />
      )}
      {label && (
        <Text
          role="mono"
          truncate
          tone="secondary"
          sx={{
            fontSize: UI_TYPE.xs,
            bgcolor: tokens.surface.panel,
            px: uiSize(3),
            flex: "0 1 auto",
            ...(desktop && {
              [`@container (max-width: ${175 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
            }),
          }}
        >
          {label}
        </Text>
      )}
      {timer && (
        <Text
          role="micro"
          tabular
          truncate
          tone={item.attentionReason ? "warning" : "muted"}
          sx={{
            flex: "0 0 auto",
            minWidth: uiSize(28),
            textAlign: "right",
            ...(desktop &&
              !item.attentionReason && {
                [`@container (max-width: ${230 / UI_DEFAULT_ROOT_PX}rem)`]: { display: "none" },
              }),
          }}
        >
          {timer}
        </Text>
      )}
    </Box>
  );
}
