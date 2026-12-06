import { uiSize } from "@cowboy/web/ui";
import React from "react";
import {
  CallSplitOutlined,
  CodeOutlined,
  DescriptionOutlined,
  LanguageOutlined,
  SettingsOutlined,
  StorageOutlined,
  TuneOutlined,
} from "@mui/icons-material";
import type { FuzzyPickerItem } from "@cowboy/web/ui";
import {
  COCKPIT_IDS,
  COCKPIT_BRANCH,
  CODEC_FILE,
  MAIN_PROMPT,
} from "../../runtime/cockpitWireFixtures";
import { DEMO_NOW, type LiveScenarioState } from "../../runtime/mockCowboyFixtures";
import {
  DESKTOP_TARGET_IDS,
  projectTargetMeta,
  sessionAccount,
  sessionModel,
} from "./desktopCockpitData";

export function desktopPickerItems(snapshot: LiveScenarioState): FuzzyPickerItem[] {
  const metas = projectTargetMeta(snapshot, COCKPIT_IDS.main);
  const sessionItems: FuzzyPickerItem[] = snapshot.sessions.flatMap((s, index) => {
    if (s.trashed_at_ms !== undefined || s.system) return [];
    const target = Object.entries(DESKTOP_TARGET_IDS).find(
      ([key, id]) => key !== "conv" && id === s.id,
    );
    const id = target?.[0] ?? s.id;
    const meta = target ? metas[target[0] as keyof typeof metas] : undefined;
    const running = s.status === "busy";
    const badge = s.attention?.approvals
      ? "Approval"
      : s.status === "interrupted"
        ? "Interrupted"
        : (meta?.status ?? (running ? "Doing" : "Ready"));
    const prompt = snapshot.timelines
      .get(s.id)
      ?.find(
        (e) =>
          e.kind === "update" &&
          e.update.sessionUpdate === "user_message_chunk" &&
          e.update.content?.type === "text",
      );
    const body = prompt?.kind === "update" ? prompt.update.content?.text : undefined;
    return [
      {
        id,
        scope: target ? "surfaces" : "sessions",
        category: target ? "Side Sessions" : "Sessions",
        title: meta?.label ?? s.title,
        subtitle: `${s.workspace_name} · ${s.machine_id} · ${sessionModel(snapshot, s)} · ${sessionAccount(s)}`,
        keywords: [s.provider, s.workspace_name ?? "", s.cwd],
        facets: {
          provider: s.provider,
          machine: s.machine_id ?? "",
          folder: s.workspace_name ?? "",
          model: sessionModel(snapshot, s),
        },
        lastUsedAt: DEMO_NOW - (index + 1) * 60_000,
        running,
        badge,
        badgeTone:
          s.attention?.approvals || s.status === "interrupted"
            ? "warning"
            : running
              ? "info"
              : "success",
        ...(target ? { icon: <CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} /> } : {}),
        previewMeta: [
          { label: "Session", value: s.id },
          { label: "Account", value: sessionAccount(s) },
          { label: "Worktree", value: s.cwd },
          ...(s.id === COCKPIT_IDS.main ? [{ label: "Branch", value: COCKPIT_BRANCH }] : []),
        ],
        previewBody:
          s.id === COCKPIT_IDS.main && body
            ? MAIN_PROMPT
            : (body ?? "Fresh isolated conversation — no prompt sent yet."),
      },
    ];
  });
  const call = snapshot.managedCalls?.[0];
  return [
    ...sessionItems,
    {
      id: "plan",
      scope: "docs",
      category: "Docs · Lasso",
      title: "decision.md · Cardea v3 Cutover Plan",
      subtitle: "work-items/active/cardea-v3/decision.md · 2 pending comments",
      keywords: ["plan", "lasso", "cardea"],
      lastUsedAt: DEMO_NOW - 3 * 60_000,
      icon: <DescriptionOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "v2",
      badgeTone: "info",
      previewBody:
        "Keep legacy compatibility until strict mode is enabled; record terminal 410 once, and gate staging.",
    },
    {
      id: "db-prod",
      scope: "surfaces",
      category: "Surfaces · D1",
      title: "D1 · cardea-prod (fixture snapshot)",
      subtitle: "14 tables · local snapshot · write-guarded",
      keywords: ["database", "sqlite", "outbox"],
      lastUsedAt: DEMO_NOW - 7 * 60_000,
      icon: <StorageOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "ARMED",
      badgeTone: "error",
      previewBody: "SELECT state, count(*) FROM cardea_apns_badge_sync_outbox GROUP BY state;",
    },
    {
      id: "cmd-runconfig",
      scope: "commands",
      category: "Commands",
      title: "Session Run Configuration",
      subtitle: "Access · Model · Effort · Fast · Tools · Linked Sessions · Replace/Fork",
      keywords: ["run", "config", "model", "access", "effort", "fast"],
      lastUsedAt: DEMO_NOW - 9 * 60_000,
      icon: <TuneOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "␣TR",
      badgeTone: "accent",
      previewMeta: [{ label: "Active", value: `${metas.conv.model} · ${metas.conv.host}` }],
      previewBody: "Opens Run Configuration for the active prompt target.",
    },
    {
      id: "cmd-usage",
      scope: "commands",
      category: "Commands",
      title: "Inspect Account Quotas & Usage",
      subtitle: "Husky · Lark · Pika · Finch — real collector window shapes",
      keywords: ["quota", "usage", "limits"],
      lastUsedAt: DEMO_NOW - 12 * 60_000,
      icon: <SettingsOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "␣TU",
      badgeTone: "warning",
      previewBody:
        "Inspect remaining 5h and weekly windows, scheduled resets and observed cache usage.",
    },
    ...(call
      ? [
          {
            id: "call-astra",
            scope: "surfaces",
            category: "Managed Calls",
            title: "Call · Astra · Cardea v3 regression review",
            subtitle: `${call.call_id} · ${call.state}`,
            lastUsedAt: call.updated_at_ms,
            icon: <CodeOutlined sx={{ fontSize: uiSize(13.5) }} />,
            badge: "Done",
            badgeTone: "success" as const,
            previewMeta: [
              { label: "Parent", value: call.placement.parent_session_id },
              { label: "Preset", value: call.preset ?? "—" },
            ],
            previewBody: call.result?.text ?? "Review in progress.",
          } satisfies FuzzyPickerItem,
        ]
      : []),
    ...(snapshot.codeFiles.size
      ? [
          {
            id: "review",
            scope: "surfaces",
            category: "Surfaces · Review",
            title: `Code Review · ${CODEC_FILE}`,
            subtitle: `${snapshot.codeFiles.size} changed files · quote any line directly to Prompt`,
            keywords: ["diff", "git", "review"],
            lastUsedAt: DEMO_NOW - 42 * 60_000,
            icon: <CodeOutlined sx={{ fontSize: uiSize(13.5) }} />,
            badge: String(snapshot.codeFiles.size),
            badgeTone: "info" as const,
            previewBody: snapshot.codeFiles.get(CODEC_FILE)?.diff ?? "",
          } satisfies FuzzyPickerItem,
        ]
      : []),
    {
      id: "browser",
      scope: "surfaces",
      category: "Remote Runtimes",
      title: "OVH Remote Browser · Husky",
      subtitle: "Account-isolated Chromium",
      keywords: ["chrome", "remote", "browser"],
      lastUsedAt: DEMO_NOW - 95 * 60_000,
      icon: <LanguageOutlined sx={{ fontSize: uiSize(13.5) }} />,
      badge: "Live",
      badgeTone: "success",
      previewBody: "Isolated browser stream with host release controls.",
    },
  ];
}
