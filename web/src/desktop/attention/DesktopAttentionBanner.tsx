import {
  ArrowForwardRounded,
  MoreHorizOutlined,
  SnoozeOutlined,
  UnfoldLessRounded,
  UnfoldMoreRounded,
  VerticalSplitOutlined,
} from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import {
  ChoiceMenu,
  Keycap,
  KeyClaim,
  KeyLayerGate,
  KeyScope,
  OpensChevron,
  Text,
  UI_CHIP_LABEL,
  UI_ICON,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "../../ui";
import { useDesktopAttention } from "./attentionContext";
import { RequestKindGlyph } from "./RequestKindGlyph";
import { isWidgetEscapeKey } from "../commands/widgetFormKeys";
import { regionClaimsKey } from "../commands/desktopKeyOwnership";
import { AttentionProviderMark, DesktopAttentionRequestCard } from "./DesktopAttentionRequestCard";
import { useAttentionBannerCommands, useBannerFold } from "./useAttentionBannerCommands";
import { useAttentionLayerLive } from "./useAttentionLayerLive";
import type { DesktopAttentionController } from "./useDesktopAttentionController";
import type { ChoiceMenuOption } from "../../ui/workbench/ChoiceMenu";

function BannerChip({
  action,
  label,
  icon,
  shortcut,
  text,
  active,
  available,
  opens,
  onClick,
}: {
  action: string;
  label: string;
  icon: ReactNode;
  shortcut: string;
  text?: string | undefined;
  active?: boolean | undefined;
  available: boolean;
  opens?: boolean | undefined;
  onClick: () => void;
}) {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      data-desktop-attention-action={action}
      data-ui-chrome-action="neutral"
      aria-label={`${label} (${shortcut})`}
      title={`${label} · ${shortcut}`}
      aria-pressed={active || undefined}
      onClick={onClick}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        flexShrink: 0,
        gap: uiSize(4),
        height: uiSize(24),
        pl: uiSize(6),
        pr: uiSize(3),
        borderRadius: `${UI_RADIUS.control}px`,
        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
        bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
        color: active ? tokens.accent.fg : tokens.text.secondary,
        ...UI_CHIP_LABEL,
        whiteSpace: "nowrap",
        "&:hover": { bgcolor: tokens.surface.hover, borderColor: tokens.border.strong },
      }}
    >
      {icon}
      {text ? <span>{text}</span> : null}
      <Keycap
        keys={shortcut}
        size="xs"
        state={available ? (active ? "active" : "available") : "inactive"}
      />
      {opens ? <OpensChevron /> : null}
    </ButtonBase>
  );
}

type MoreChoice = "snooze" | "pane" | "next" | "previous";

function BannerMore({ controller }: { controller: DesktopAttentionController }) {
  const options: ChoiceMenuOption<MoreChoice>[] = [
    {
      id: "snooze",
      title: "Snooze 10 min",
      detail: "Still counted in Answer",
      icon: <SnoozeOutlined fontSize="inherit" />,
      key: "Z",
    },
  ];
  if (controller.canOpenInPane)
    options.push({
      id: "pane",
      title: "Open in new pane",
      icon: <VerticalSplitOutlined fontSize="inherit" />,
      key: "P",
    });
  if (controller.partition.banner.length > 1)
    options.push(
      { id: "next", title: "Next waiting request", key: "J" },
      { id: "previous", title: "Previous waiting request", key: "K" },
    );
  return (
    <ChoiceMenu
      label="More for this request"
      chord="␣AM"
      triggerIcon={<MoreHorizOutlined fontSize="inherit" />}
      open={controller.moreOpen}
      onOpenChange={controller.setMoreOpen}
      align="end"
      options={options}
      onChange={(choice) => {
        controller.setMoreOpen(false);
        if (choice === "snooze") controller.snooze();
        else if (choice === "pane") controller.go(true);
        else controller.cycle(choice === "next" ? 1 : -1);
      }}
    />
  );
}

/** The connected banner paints in the shell's out-of-flow overlay host.
 * Peek uses the same request card as the dock without resizing the stage. */
export function DesktopAttentionBanner() {
  const controller = useDesktopAttention();
  return controller ? <DesktopAttentionBannerView controller={controller} /> : null;
}

export function DesktopAttentionBannerView({
  controller,
}: {
  controller: DesktopAttentionController;
}) {
  const tokens = useUiTokens();
  const { partition } = controller;
  const request = partition.currentBanner;
  const live = useAttentionBannerCommands(controller);
  // Only the non-empty banner needs a size observer.
  return request ? (
    <AttentionBannerLine
      key={request.key}
      controller={controller}
      live={live}
      tokens={tokens}
      request={request}
    />
  ) : null;
}

/** An unhandled Normal Escape bubbles out of the form's own-key region. A
 *  handled one stops propagating; `defaultPrevented` says nothing here,
 *  because Desktop's native fullscreen guard pre-cancels every plain Escape.
 *  Keys from portalled layers (menus) reach this React ancestor too: only an
 *  Escape from inside the banner's own DOM closes Peek. */
function handlePeekEscape(
  event: React.KeyboardEvent<HTMLElement>,
  controller: DesktopAttentionController,
): void {
  if (
    !controller.partition.peek ||
    !isWidgetEscapeKey(event.nativeEvent) ||
    !(event.target instanceof Node && event.currentTarget.contains(event.target)) ||
    regionClaimsKey(event.target, "Esc")
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  controller.closePeek();
}

function AttentionBannerLine({
  controller,
  request,
  live,
  tokens,
}: {
  controller: DesktopAttentionController;
  request: NonNullable<DesktopAttentionController["partition"]["currentBanner"]>;
  live: boolean;
  tokens: ReturnType<typeof useUiTokens>;
}) {
  const { partition } = controller;
  const { ref, fold } = useBannerFold();
  const layerLive = useAttentionLayerLive(ref);
  const target = partition.target?.key === request.key;
  const position = partition.banner.indexOf(request) + 1;
  const total = partition.banner.length;
  const glyph = { fontSize: UI_ICON.sm };
  return (
    <KeyLayerGate live={layerLive}>
      <KeyClaim keys={["Esc"]} active={partition.peek && layerLive}>
        <KeyScope focused={partition.peek}>
          <Box
            ref={ref}
            role="region"
            aria-label={`Waiting elsewhere: ${request.owner.who}`}
            data-desktop-attention-banner={partition.peek ? "peek" : "line"}
            data-desktop-attention-request={request.key}
            data-desktop-attention-fold={fold}
            onKeyDown={(event) => handlePeekEscape(event, controller)}
            sx={{
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${UI_RADIUS.control}px`,
              boxShadow: tokens.shadow.overlay,
              boxSizing: "border-box",
              flexShrink: 0,
              minWidth: 0,
              width: "100%",
              maxWidth: uiSize(920),
              mx: "auto",
              pointerEvents: "auto",
              overflow: "hidden",
              fontFamily: UI_FONT_FAMILY.ui,
            }}
          >
            <Box
              sx={{
                height: uiSize(32),
                px: uiSize(6),
                display: "flex",
                gap: uiSize(6),
                minWidth: 0,
                alignItems: "center",
              }}
            >
              <RequestKindGlyph kind={request.kind} risk={request.risk} />
              {fold < 3 ? <AttentionProviderMark request={request} /> : null}
              <Text
                role="caption"
                weight={UI_WEIGHT.strong}
                truncate
                sx={{ flex: "0 1 auto", minWidth: 0, maxWidth: "42%" }}
              >
                {request.owner.who}
              </Text>
              <Box
                component="span"
                data-desktop-attention-subject=""
                title={request.subject}
                sx={{
                  flex: "1 1 0",
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: tokens.text.secondary,
                  fontFamily:
                    request.kind === "permission" ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
                  fontSize: UI_TYPE.md,
                }}
              >
                {request.subject.replace(/\s+/g, " ")}
              </Box>
              {total > 1 && fold < 3 ? (
                <ButtonBase
                  data-desktop-attention-position=""
                  title="Next request (␣AJ / ␣AK)"
                  aria-label={`${position} of ${total} waiting elsewhere; next request`}
                  onClick={() => controller.cycle(1)}
                  sx={{ flexShrink: 0, color: tokens.text.secondary, fontSize: UI_TYPE.sm }}
                >
                  {position}/{total}
                </ButtonBase>
              ) : null}
              <Box sx={{ display: "flex", gap: uiSize(4), alignItems: "center", flexShrink: 0 }}>
                <BannerChip
                  action="peek"
                  label={partition.peek ? "Collapse request" : "Peek: answer here"}
                  shortcut={partition.peek ? "Esc" : "␣A"}
                  active={partition.peek}
                  icon={
                    partition.peek ? (
                      <UnfoldLessRounded sx={glyph} />
                    ) : (
                      <UnfoldMoreRounded sx={glyph} />
                    )
                  }
                  text={fold < 1 ? (partition.peek ? "Collapse" : "Peek") : undefined}
                  available={partition.peek || target}
                  onClick={controller.togglePeek}
                />
                <BannerChip
                  action="go"
                  label={`Go to ${request.owner.sessionLabel}`}
                  shortcut="␣AG"
                  icon={<ArrowForwardRounded sx={glyph} />}
                  text={fold < 2 ? "Go" : undefined}
                  available={live}
                  onClick={() => controller.go()}
                  opens
                />
                <KeyLayerGate live={live}>
                  <BannerMore controller={controller} />
                </KeyLayerGate>
              </Box>
            </Box>
            <Box data-desktop-attention-peek={partition.peek ? "" : undefined} sx={{ minWidth: 0 }}>
              <DesktopAttentionRequestCard
                request={request}
                answers={controller.answers}
                waiting={total}
                position={position}
                framing="peek"
                hidden={!partition.peek}
                commandsActive={target}
                onOpenTask={() => controller.go()}
              />
            </Box>
          </Box>
        </KeyScope>
      </KeyClaim>
    </KeyLayerGate>
  );
}
