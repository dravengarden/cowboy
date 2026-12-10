import { OpenInNew } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import { type MouseEvent, type ReactNode, useRef, useState } from "react";
import { WORK_KIND_ICONS, workMetadata } from "./BackgroundWorkRow";
import {
  type BackgroundWorkItem,
  workActivity,
  workTier,
  workDockTime,
  workModelLabel,
  workModelParts,
  workPreview,
  workUsageLabel,
} from "./backgroundWorkModel";
import { HintTooltip } from "./HintTooltip";
import { commandDockLabel, fullCommandLabel } from "./backgroundCommandSummary";
import { providerLabel } from "./managedCalls";
import { ProviderIcon } from "./ProviderIcon";
import { uiFocusItemSx } from "./ui/primitives/focusStyles";
import { uiHoverRow } from "./ui/primitives/hoverStyles";
import { KeyScope } from "./ui/primitives/KeyScope";
import { Text } from "./ui/primitives/layout";
import { StatusGlyph } from "./ui/primitives/StatusGlyph";
import { useUiTokens } from "./ui/primitives/useUiTokens";
import {
  UI_BORDER,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "./ui/tokens/designTokens";
import { EntityTooltipWidget } from "./ui/tooltip/TooltipWidgets";
import { ChromeAction } from "./ui/workbench/ChromeAction";

interface DockRowProps {
  item: BackgroundWorkItem;
  desktop: boolean;
  now: number;
  latest?: string | undefined;
  lastLine?: string | undefined;
  expanded?: boolean | undefined;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
  stopAction?: ((focused: boolean, focusRow: () => void) => ReactNode) | undefined;
}

const cellSx = { minWidth: 0, alignSelf: "center", gridRow: "1" } as const;

function WorkKindGlyph({ item }: { item: BackgroundWorkItem }) {
  const Icon = WORK_KIND_ICONS[item.kind];
  return (
    <Icon
      aria-label={item.kind}
      sx={{ color: "text.secondary", fontSize: UI_ICON.sm, flexShrink: 0 }}
    />
  );
}

function WorkStatusGlyph({ item }: { item: BackgroundWorkItem }) {
  const status =
    item.status === "needs_you"
      ? "interrupted"
      : item.status === "queued"
        ? "waiting"
        : item.status;
  return <StatusGlyph status={status} label={item.status.replace("_", " ")} tooltip={false} />;
}

function ProviderMark({ item, desktop }: { item: BackgroundWorkItem; desktop: boolean }) {
  if (!item.provider) return null;
  const name = providerLabel(item.provider);
  return (
    <Box
      component="span"
      data-work-provider
      sx={{
        display: "inline-flex",
        alignItems: "center",
        flexShrink: 0,
        "& svg + [data-work-provider-fallback]": { display: "none" },
      }}
    >
      <ProviderIcon
        provider={item.provider}
        providerVersion={item.providerVersion}
        providerDigest={item.providerDigest}
        sx={{ fontSize: UI_ICON.sm, flexShrink: 0 }}
      />
      <Box
        component="span"
        data-work-provider-fallback
        aria-label={name}
        sx={{ fontSize: UI_TYPE.xs, fontWeight: UI_WEIGHT.medium }}
      >
        {desktop ? name.slice(0, 2) : name}
      </Box>
    </Box>
  );
}

function ModelLabel({ item }: { item: BackgroundWorkItem }) {
  const { model, reasoning } = workModelParts(item);
  return (
    <Text role="mono" truncate tone="secondary" sx={{ fontSize: UI_TYPE.sm }}>
      {model}
      {reasoning && (
        <span data-work-reasoning>
          {model && " · "}
          {reasoning}
        </span>
      )}
    </Text>
  );
}

function ActivityLine({
  item,
  activity,
  lastLine,
}: {
  item: BackgroundWorkItem;
  activity: string;
  lastLine?: string | undefined;
}) {
  return (
    <Text
      role={item.toolOnly ? "mono" : "caption"}
      truncate
      sx={{ fontSize: UI_TYPE.md }}
      tone={
        item.status === "failed"
          ? "error"
          : item.status === "needs_you" || item.status === "interrupted"
            ? "warning"
            : "muted"
      }
    >
      <span data-background-last-line={lastLine !== undefined ? "" : undefined}>{activity}</span>
    </Text>
  );
}

function DesktopDockFacts({
  item,
  title,
  activity,
  timer,
  lastLine,
}: {
  item: BackgroundWorkItem;
  title: string;
  activity: string;
  timer: string;
  lastLine?: string | undefined;
}) {
  return (
    <>
      <Box sx={{ ...cellSx, gridColumn: "status", display: "flex" }}>
        <WorkStatusGlyph item={item} />
      </Box>
      <Box
        data-work-identity
        sx={{
          ...cellSx,
          gridColumn: "identity",
          display: "flex",
          alignItems: "center",
          gap: uiSize(3),
        }}
      >
        <WorkKindGlyph item={item} />
        <ProviderMark item={item} desktop />
      </Box>
      <Box data-work-title sx={{ ...cellSx, gridColumn: "title" }}>
        <Text role={item.toolOnly ? "mono" : "body"} truncate weight={UI_WEIGHT.medium}>
          {title}
        </Text>
      </Box>
      <Box data-work-activity sx={{ ...cellSx, gridColumn: "activity" }}>
        <ActivityLine item={item} activity={activity} lastLine={lastLine} />
      </Box>
      <Box data-work-model sx={{ ...cellSx, gridColumn: "model" }}>
        <ModelLabel item={item} />
      </Box>
      <Box data-work-machine sx={{ ...cellSx, gridColumn: "machine" }}>
        <Text role="micro" truncate tone="muted">
          {item.route}
        </Text>
      </Box>
      <Box data-work-usage sx={{ ...cellSx, gridColumn: "usage" }}>
        <Text role="micro" tabular truncate tone="muted">
          {workUsageLabel(item)}
        </Text>
      </Box>
      <Box data-work-time sx={{ ...cellSx, gridColumn: "time", textAlign: "right" }}>
        <Text role="micro" tabular tone="secondary" sx={{ whiteSpace: "nowrap" }}>
          {timer || "—"}
        </Text>
      </Box>
    </>
  );
}

function MobileDockFacts({
  item,
  title,
  activity,
  timer,
  lastLine,
}: {
  item: BackgroundWorkItem;
  title: string;
  activity: string;
  timer: string;
  lastLine?: string | undefined;
}) {
  return (
    <>
      <Box
        sx={{ display: "flex", gap: uiSize(4), alignItems: "center", width: "100%", minWidth: 0 }}
      >
        <WorkStatusGlyph item={item} />
        <Box data-work-title sx={{ flex: 1, minWidth: 0 }}>
          <Text role={item.toolOnly ? "mono" : "body"} weight={UI_WEIGHT.medium} truncate>
            {title}
          </Text>
        </Box>
        <Box data-work-time sx={{ flexShrink: 0 }}>
          <Text role="micro" tabular tone="secondary">
            {timer || "—"}
          </Text>
        </Box>
      </Box>
      <Box
        sx={{ display: "flex", alignItems: "center", gap: uiSize(4), width: "100%", minWidth: 0 }}
      >
        <WorkKindGlyph item={item} />
        <ProviderMark item={item} desktop={false} />
        <Box data-work-model sx={{ minWidth: 0, flex: "0 1 auto" }}>
          <ModelLabel item={item} />
        </Box>
        {item.route && (
          <Box data-work-machine sx={{ minWidth: 0, flex: "0 1 auto" }}>
            <Text role="micro" truncate tone="muted">
              · {item.route}
            </Text>
          </Box>
        )}
      </Box>
      <Box data-work-activity sx={{ width: "100%", minWidth: 0 }}>
        <ActivityLine item={item} activity={activity} lastLine={lastLine} />
      </Box>
    </>
  );
}

function dockRowLabel(
  item: BackgroundWorkItem,
  fullTitle: string,
  timer: string,
  activity: string,
) {
  return [
    fullTitle,
    item.status.replace("_", " "),
    timer || "time not reported",
    item.provider,
    workModelLabel(item),
    item.route,
    workUsageLabel(item),
    activity,
  ]
    .filter(Boolean)
    .join(", ");
}

export function BackgroundDockRow({
  item,
  desktop,
  now,
  latest,
  lastLine,
  expanded,
  onOpen,
  stopAction,
}: DockRowProps) {
  const tokens = useUiTokens();
  const [focused, setFocused] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const title =
    item.kind === "command"
      ? commandDockLabel(fullCommandLabel(item))
      : item.toolOnly
        ? workPreview(item)
        : item.title;
  const fullTitle = item.kind === "command" ? fullCommandLabel(item) : title;
  const activity = workActivity(item, now, latest);
  const timer = workDockTime(item, now);
  const facts = { item, title, activity, timer, lastLine };
  const label = dockRowLabel(item, fullTitle, timer, activity);
  if (!desktop)
    return (
      <ButtonBase
        data-background-work-row={item.key}
        data-work-tier={workTier(item)}
        data-work-status={item.status}
        data-work-diagnostic={item.diagnostic}
        aria-label={label}
        aria-expanded={expanded}
        onClick={onOpen}
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          justifyContent: "center",
          width: "100%",
          minWidth: 0,
          minHeight: 44,
          gap: uiSize(2),
          px: uiSize(6),
          py: uiSize(4),
          border: UI_BORDER.subtle,
          borderRadius: `${UI_RADIUS.control}px`,
          bgcolor: tokens.surface.panel,
          textAlign: "left",
        }}
      >
        <MobileDockFacts {...facts} />
      </ButtonBase>
    );
  return (
    <Box
      data-background-dock-entry
      data-ui-row
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      sx={{
        "& [data-background-dock-actions]": { display: "none" },
        "&:focus-within [data-background-dock-actions]": { display: "flex" },
        "@media (hover: hover)": { "&:hover [data-background-dock-actions]": { display: "flex" } },
      }}
    >
      <HintTooltip
        title=""
        density="card"
        tooltipGroup="list"
        widget={
          <EntityTooltipWidget
            title={fullTitle}
            subtitle={item.kind}
            rows={[
              ...workMetadata(item),
              ...(activity && activity !== item.diagnostic
                ? [{ label: "Activity", value: activity }]
                : []),
            ]}
          />
        }
      >
        <ButtonBase
          ref={button}
          data-background-work-row={item.key}
          data-work-tier={workTier(item)}
          data-work-status={item.status}
          data-work-diagnostic={item.diagnostic}
          data-desktop-transcript-stop="background"
          aria-label={label}
          aria-expanded={expanded}
          onClick={onOpen}
          sx={{
            gridColumn: "1 / -1",
            gridRow: "1 / -1",
            display: "grid",
            gridTemplateColumns: "subgrid",
            gridTemplateRows: "subgrid",
            width: "100%",
            height: "100%",
            minWidth: 0,
            textAlign: "left",
            justifyContent: "stretch",
            borderRadius: `${UI_RADIUS.control}px`,
            ...uiHoverRow(tokens, false),
            "&:focus-visible, &.Mui-focusVisible": uiFocusItemSx(true),
          }}
        >
          <DesktopDockFacts {...facts} />
        </ButtonBase>
      </HintTooltip>
      <Box
        data-background-dock-actions
        sx={{
          gridColumn: "actions",
          gridRow: "1",
          justifyContent: "flex-end",
          alignItems: "center",
          minWidth: 0,
          zIndex: 1,
        }}
      >
        <KeyScope focused={focused}>
          <ChromeAction
            label="Open"
            icon={<OpenInNew />}
            appearance="ghost"
            shortcut="L"
            inScope={focused}
            onClick={() => {
              button.current?.focus({ preventScroll: true });
              button.current?.click();
            }}
          />
          {stopAction?.(focused, () => button.current?.focus({ preventScroll: true }))}
        </KeyScope>
      </Box>
    </Box>
  );
}
