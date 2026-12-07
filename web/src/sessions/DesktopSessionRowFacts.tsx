import {
  AccountCircleOutlined,
  ArticleOutlined,
  CallSplitOutlined,
  CloudOffOutlined,
  CloudUploadOutlined,
  ErrorOutline,
  HistoryOutlined,
  HourglassTopOutlined,
  LanguageOutlined,
  LinkOutlined,
  PauseCircleOutlineOutlined,
  PauseOutlined,
  PendingActionsOutlined,
  ScheduleOutlined,
  SettingsOutlined,
  SubdirectoryArrowRightOutlined,
  UpgradeOutlined,
} from "@mui/icons-material";
import { Box, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { HintTooltip } from "../HintTooltip";
import type { SessionMeta } from "../protocol";
import { ProviderIcon } from "../ProviderIcon";
import { sessionProviderUpdate } from "../providerUpdateOffer";
import { LoadingMark, MicroBadgeLine, type MicroBadgeSpec } from "../ui";
import { UI_FONT_FAMILY, UI_TYPE, uiSize } from "../ui/tokens/designTokens";
import { tokenVar } from "../ui/themes/variables";
import type { DesktopSessionMetaPresentation } from "./desktopSessionMeta";
import type { DesktopSessionRowFacts } from "./useDesktopSessionRowFacts";

function updateFact(session: SessionMeta): MicroBadgeSpec | undefined {
  const offer = sessionProviderUpdate(session);
  const waiting = session.resource_wait;
  if (!offer && !waiting) return undefined;
  const queued = Boolean(waiting) || offer?.when_idle === true;
  return {
    id: "update",
    label: waiting
      ? `Waiting for resources: ${waiting}`
      : queued
        ? `Updates to ${offer?.version ?? ""} after the current turn`
        : `Provider update available: ${session.provider_version ?? ""} → ${offer?.version ?? ""}`,
    tone: "accent",
    icon: queued ? (
      <ScheduleOutlined data-session-update-badge data-session-update-queued="true" />
    ) : (
      <UpgradeOutlined data-session-update-badge />
    ),
  };
}

function attentionFact(facts: DesktopSessionRowFacts): MicroBadgeSpec | undefined {
  if (!facts.attention) return undefined;
  return {
    id: "attention",
    label: facts.attention,
    hint: "Open this session to respond",
    tone: "warning",
    count: facts.attentionCount || undefined,
    icon: (
      <Box
        component="span"
        data-session-action-needed
        sx={{ display: "inline-flex", alignItems: "center" }}
      >
        <PendingActionsOutlined />
        <Box
          component="span"
          sx={{
            position: "absolute",
            width: "1px",
            height: "1px",
            p: 0,
            overflow: "hidden",
            clipPath: "inset(50%)",
            whiteSpace: "nowrap",
          }}
        >
          {facts.attention}
        </Box>
      </Box>
    ),
  };
}

/** Preserve every row fact's meaning in the tooltip/accessibility label;
 * only actual data (counts, not status words) is printed on the micro badge. */
export function desktopSessionFacts(
  session: SessionMeta,
  facts: DesktopSessionRowFacts,
  handedOff: boolean,
): MicroBadgeSpec[] {
  const badges: MicroBadgeSpec[] = [];
  const attention = attentionFact(facts);
  if (attention) badges.push(attention);
  if (session.paused)
    badges.push({ id: "paused", label: "Queue paused", tone: "warning", icon: <PauseOutlined /> });
  if (session.status === "interrupted")
    badges.push({
      id: "interrupted",
      label: "Interrupted turn",
      tone: "warning",
      icon: <PauseCircleOutlineOutlined />,
    });
  if (session.status === "crashed")
    badges.push({ id: "crashed", label: "Crashed", tone: "error", icon: <ErrorOutline /> });
  if (facts.uncached)
    badges.push({
      id: "offline",
      label: "Not cached on this device",
      tone: "error",
      icon: <CloudOffOutlined />,
    });
  if (facts.pending)
    badges.push({
      id: "pending",
      label: `${facts.pending} ${facts.pending === 1 ? "message waits" : "messages wait"} to send`,
      count: facts.pending,
      tone: "info",
      icon: <CloudUploadOutlined />,
    });
  const update = updateFact(session);
  if (update) badges.push(update);
  if (facts.awaiting?.delegations)
    badges.push({
      id: "delegations",
      label: `${facts.awaiting.delegations} delegated`,
      count: facts.awaiting.delegations,
      tone: facts.awaiting.needs_owner ? "warning" : "info",
      icon: <SubdirectoryArrowRightOutlined />,
    });
  if (facts.runningCalls)
    badges.push({
      id: "calls",
      label: `${facts.runningCalls} managed call${facts.runningCalls === 1 ? "" : "s"} running`,
      count: facts.runningCalls,
      tone: "accent",
      hint: "Open the session and press ␣G to watch",
      icon: (
        <Box
          component="span"
          data-session-calls={facts.runningCalls}
          sx={{ display: "inline-flex" }}
        >
          <LoadingMark size={10} decorative />
        </Box>
      ),
    });
  if (session.background_tasks)
    badges.push({
      id: "background",
      label: "Background tasks",
      count: session.background_tasks,
      tone: "neutral",
      icon: <HourglassTopOutlined />,
    });
  const cue = facts.cue;
  if (cue?.kind === "pending_agent")
    badges.push({
      id: "next",
      label: `Your next message starts a new agent · ${cue.label}`,
      tone: "accent",
      icon: <ProviderIcon provider={cue.provider} data-session-next-message={cue.kind} />,
    });
  else if (cue?.kind === "pending_links")
    badges.push({
      id: "next",
      label: `Your next message links ${cue.count} session${cue.count === 1 ? "" : "s"} as context`,
      tone: "accent",
      count: cue.count,
      icon: <LinkOutlined data-session-next-message={cue.kind} />,
    });
  if (handedOff)
    badges.push({
      id: "history",
      label: "Continued in a new agent; this session is read-only",
      icon: <HistoryOutlined data-session-history />,
    });
  if (session.forked_from)
    badges.push({
      id: "fork",
      label: "Forks an earlier session's conversation with the same agent",
      tone: "warning",
      icon: <CallSplitOutlined data-session-forked />,
    });
  if (facts.schedule)
    badges.push({
      id: "schedule",
      label: "Scheduled",
      hint: facts.schedule,
      icon: <ScheduleOutlined />,
    });
  if (facts.account.named || !facts.account.available)
    badges.push({
      id: "account",
      label: facts.account.description,
      tone: facts.account.available ? "neutral" : "warning",
      icon: <AccountCircleOutlined data-account-badge={facts.account.id ?? "unknown"} />,
      count: facts.account.short,
    });
  if (facts.projection === "explore")
    badges.push({ id: "page", label: "Page view", tone: "accent", icon: <ArticleOutlined /> });
  if (session.system)
    badges.push({ id: "system", label: "System session", icon: <SettingsOutlined /> });
  else if ((session.origin ?? "api") !== "web")
    badges.push({ id: "external", label: "External session", icon: <LanguageOutlined /> });
  return badges;
}

/** The optional facts line is independent of the title and places badges,
 * child-fold controls, and compact machine+model metadata in one dense row.
 * Overflow stays inside the badge lane and never widens the Sessions list. */
export function DesktopSessionFactLine({
  badges,
  fold,
  meta,
}: {
  badges: readonly MicroBadgeSpec[];
  fold?: ReactNode;
  meta?: DesktopSessionMetaPresentation | null | undefined;
}) {
  if (badges.length === 0 && !fold && !meta) return null;
  return (
    <Box
      data-desktop-row-facts
      sx={{
        minWidth: 0,
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        pl: uiSize(21),
        "& [role='note']": {
          fontFamily: UI_FONT_FAMILY.mono,
          "& > span:last-child": {
            maxWidth: uiSize(72),
            overflow: "hidden",
            textOverflow: "ellipsis",
          },
        },
      }}
    >
      {badges.length > 0 && (
        <Box
          sx={{
            display: "flex",
            minWidth: 0,
            flex: "0 1 auto",
            "& > span": {
              overflowX: "auto",
              overflowY: "hidden",
              scrollbarWidth: "none",
              "&::-webkit-scrollbar": { display: "none" },
            },
          }}
        >
          <MicroBadgeLine badges={badges} max={fold ? 3 : 5} />
        </Box>
      )}
      {fold}
      {meta && (
        <Box sx={{ flex: "1 1 0", minWidth: 0, display: "flex", alignItems: "center" }}>
          <HintTooltip title={meta.tooltipTitle} detail={meta.tooltipDetail} enterDelay={500}>
            <Typography
              data-desktop-session-subtitle
              noWrap
              sx={{
                maxWidth: "100%",
                fontSize: UI_TYPE.xs,
                lineHeight: 1.25,
                color: meta.unavailable ? tokenVar("status.warning.fg") : tokenVar("text.muted"),
              }}
            >
              {meta.label}
            </Typography>
          </HintTooltip>
        </Box>
      )}
    </Box>
  );
}
