import {
  ChatBubbleOutline,
  DescriptionOutlined,
  ErrorOutline,
  Schedule,
  PendingActionsOutlined,
  SettingsOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import { Box } from "@mui/material";
import type { SessionMeta } from "../../protocol";
import { ProviderIcon } from "../../ProviderIcon";
import { LoadingMark, StatusDot } from "../../ui/primitives/StatusBadge";
import { Keycap } from "../../ui/primitives/Keycap";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import { UI_ICON, uiSize } from "../../ui/tokens/designTokens";
import { FuzzyPickerPreview } from "../../ui/workbench/FuzzyPickerPreview";
import type {
  CompactPickerColumns,
  CompactPickerHintProps,
} from "../../ui/workbench/FuzzyPickerCompactRows";
import { LayerTTooltip } from "../../ui/tooltip/LayerTTooltip";
import { formatRecentAge } from "../../ui/workbench/fuzzyScore";
import { desktopShortcutCaps } from "./DesktopKeycap";
import type { DesktopPaletteItem } from "./desktopPaletteItems";
import { paletteSessionIdentity, paletteSessionState } from "./desktopPaletteMetadata";
import type { PaletteResult } from "./paletteResults";
import { usePaletteDocumentPreview, usePaletteSessionPreview } from "./usePalettePreview";

export function PaletteHint({ group, ...props }: CompactPickerHintProps) {
  return <LayerTTooltip tooltipGroup={group} {...props} />;
}

function PaletteIcon({ item }: { item: DesktopPaletteItem }) {
  if (item.session) {
    const session = item.session;
    // Preserve the provider's signed logo; the neutral conversation glyph
    // underneath it is only a fallback for uncatalogued legacy Providers.
    return (
      <Box
        data-palette-provider={session.provider}
        sx={{
          display: "inline-grid",
          placeItems: "center",
          width: UI_ICON.md,
          height: UI_ICON.md,
          "& > *": { gridArea: "1 / 1" },
          "&:has(> svg + svg) > svg:first-of-type": { visibility: "hidden" },
        }}
      >
        <ChatBubbleOutline sx={{ fontSize: UI_ICON.md }} />
        <ProviderIcon
          provider={session.provider}
          providerVersion={session.provider_version}
          providerDigest={session.provider_generation_digest}
          sx={{ fontSize: UI_ICON.md }}
        />
      </Box>
    );
  }
  const Icon =
    item.scope === "docs"
      ? DescriptionOutlined
      : item.scope === "settings"
        ? SettingsOutlined
        : TerminalOutlined;
  return <Icon sx={{ fontSize: UI_ICON.md }} />;
}

/** Same lifecycle tones as the sidebar, with one aggregate row tooltip
 * instead of a second nested tooltip just for the status. */
function PaletteStatus({ session }: { session: SessionMeta }) {
  const tokens = useUiTokens();
  const state = paletteSessionState(session);
  return (
    <Box data-palette-status={state} sx={{ display: "inline-flex" }}>
      {state === "Needs you" ? (
        <PendingActionsOutlined
          aria-label={state}
          sx={{ fontSize: UI_ICON.sm, color: tokens.tones.warning.fg }}
        />
      ) : state === "Failed to start" ? (
        <ErrorOutline aria-label={state} sx={{ fontSize: UI_ICON.sm, color: tokens.text.muted }} />
      ) : state === "Waiting for resources" ? (
        <Schedule
          aria-label={state}
          sx={{ fontSize: UI_ICON.sm, color: tokens.tones.warning.fg }}
        />
      ) : [
          "Running",
          "Starting",
          "Waiting for delegated tasks",
          "Waiting for background tasks",
        ].includes(state) ? (
        <LoadingMark tone="accent" size="sm" label={state} />
      ) : (
        <StatusDot
          label={state}
          size={6}
          tone={
            state === "Live"
              ? "success"
              : state === "Crashed"
                ? "error"
                : state === "Interrupted"
                  ? "warning"
                  : "neutral"
          }
        />
      )}
    </Box>
  );
}

function CommandSlot({ item }: { item: DesktopPaletteItem }) {
  if (!item.shortcut) return null;
  const caps = item.shortcut.startsWith("␣") ? [item.shortcut] : desktopShortcutCaps(item.shortcut);
  // The palette executes a row, not the underlying workspace chord.
  // The slot is reference material; unavailable commands still dim.
  return (
    <Box
      component="span"
      data-picker-column="shortcut"
      data-shortcut-reference=""
      sx={{ display: "inline-flex", gap: uiSize(2), flexShrink: 0 }}
    >
      {caps.map((cap, index) => (
        <Keycap
          key={index}
          keys={cap}
          size="xs"
          state={item.available ? "available" : "inactive"}
        />
      ))}
    </Box>
  );
}

function rowTooltip(item: DesktopPaletteItem, branch?: string | null): readonly string[] {
  if (item.session) {
    return [
      ...(item.previewMeta ?? []).map((meta) => `${meta.label}: ${meta.value}`),
      ...(branch ? [`Branch: ${branch}`] : []),
      ...(item.activityAt
        ? [`Latest known activity: ${new Date(item.activityAt).toLocaleString()}`]
        : []),
    ];
  }
  if (item.kind === "command") {
    return [
      item.command.description,
      item.shortcut ? `Workspace shortcut: ${item.shortcut}` : undefined,
      item.unavailableReason,
    ].filter((value): value is string => !!value);
  }
  return (item.previewMeta ?? []).map((meta) => `${meta.label}: ${meta.value}`);
}

export function paletteRowColumns(
  item: DesktopPaletteItem,
  now: number,
  branch?: string | null,
): CompactPickerColumns {
  const secondary =
    item.kind === "command" ? (item.unavailableReason ?? item.category) : item.subtitle;
  const age =
    item.activityAt && item.activityAt > 0
      ? formatRecentAge(item.activityAt, now)
      : item.kind === "command"
        ? undefined
        : "—";
  return {
    icon: <PaletteIcon item={item} />,
    subtitle: secondary,
    branch: branch ?? undefined,
    status: item.session ? <PaletteStatus session={item.session} /> : undefined,
    model: item.sessionOptions?.model,
    reasoning: item.sessionOptions?.reasoning,
    age,
    shortcut: item.shortcut ? <CommandSlot item={item} /> : undefined,
    tooltip: rowTooltip(item, branch),
  };
}

function withPreviewItem(result: PaletteResult, item: DesktopPaletteItem): PaletteResult {
  return {
    ...result,
    item: { ...result.item, payload: { ...item, icon: <PaletteIcon item={item} /> } },
  };
}

function SessionPreview({
  result,
  session,
  branch,
  now,
}: {
  result: PaletteResult;
  session: SessionMeta;
  branch: string | null | undefined;
  now: number;
}) {
  const tokens = useUiTokens();
  const reading = usePaletteSessionPreview(session);
  const item = result.item.payload;
  const preview = withPreviewItem(result, {
    ...item,
    previewMeta: [
      ...paletteSessionIdentity(session, reading.options),
      { label: "Branch", value: branch ?? (branch === null ? "Not available" : "Not loaded") },
      {
        label: "Queued",
        value: reading.queued === undefined ? "Not loaded" : String(reading.queued),
      },
      {
        label: "Drafts",
        value: reading.drafts === undefined ? "Not loaded" : String(reading.drafts),
      },
      ...(item.activityAt
        ? [{ label: "Activity", value: formatRecentAge(item.activityAt, now) }]
        : []),
    ],
  });
  const missing = reading.loading
    ? "Loading recent history…"
    : reading.historyKnown
      ? "No message in the loaded tail"
      : "History not available";
  return (
    <FuzzyPickerPreview
      result={preview}
      tokens={tokens}
      now={now}
      onSelect={() => {}}
      onSelectSplit={undefined}
      onInspectItem={undefined}
      normalKeysLive={false}
      compactDetails={{
        status: <PaletteStatus session={session} />,
        loading: reading.loading,
        sections: [
          { label: "Last user prompt", text: reading.excerpts.user ?? missing },
          { label: "Last agent line", text: reading.excerpts.agent ?? missing },
        ],
      }}
    />
  );
}

function DocumentPreview({ result, now }: { result: PaletteResult; now: number }) {
  const tokens = useUiTokens();
  const item = result.item.payload;
  const text = usePaletteDocumentPreview(item);
  return (
    <FuzzyPickerPreview
      result={withPreviewItem(result, item)}
      tokens={tokens}
      now={now}
      onSelect={() => {}}
      onSelectSplit={undefined}
      onInspectItem={undefined}
      normalKeysLive={false}
      compactDetails={{
        loading: text === undefined,
        sections: text != null ? [{ label: "Excerpt", text: text || "Empty document" }] : [],
        message:
          text === undefined
            ? "Loading document excerpt…"
            : text === null
              ? "Document excerpt unavailable"
              : undefined,
      }}
    />
  );
}

export function DesktopPalettePreview({
  result,
  now,
  branch,
}: {
  result: PaletteResult | undefined;
  now: number;
  branch?: string | null | undefined;
}) {
  const tokens = useUiTokens();
  const item = result?.item.payload;
  if (result && item?.session)
    return (
      <SessionPreview
        key={item.id}
        result={result}
        session={item.session}
        branch={branch}
        now={now}
      />
    );
  if (result && item?.document) return <DocumentPreview key={item.id} result={result} now={now} />;
  return (
    <FuzzyPickerPreview
      key={item?.id ?? "empty"}
      result={result && item ? withPreviewItem(result, item) : undefined}
      tokens={tokens}
      now={now}
      compactDetails={{}}
      onSelect={() => {}}
      onSelectSplit={undefined}
      onInspectItem={undefined}
      normalKeysLive={false}
    />
  );
}
