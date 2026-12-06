import React from "react";
import { Box, Stack as MuiStack } from "@mui/material";
import { CallSplitOutlined, DescriptionOutlined, TerminalOutlined } from "@mui/icons-material";
import {
  ErrorDetails,
  MessageBubble,
  PermissionCard,
  ThoughtCard,
  ToolCard,
  TurnFailureRecovery,
} from "@cowboy/web/components";
import { Action, Divider, Stack, Surface, Text, useUiTokens, uiSize } from "@cowboy/web/ui";
import { derive, type RenderItem } from "@cowboy/web/derive";
import type { Envelope, SessionMeta } from "@cowboy/web/protocol";
import type { WidgetDocument } from "../../../../contracts/widget-v1";
import type { ManagedCallDetail } from "@cowboy/web/managedCalls";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import type { CockpitTranscriptCase } from "../../runtime/cockpitWireFixtures";
import type {
  InspectorPayload,
  ToolRenderItem,
  WidgetCheckItem,
} from "./DesktopToolInspectorModal";
import { ProviderThinkingIndicator, RedesignedWidgetCard } from "./RedesignedTranscriptParts";

export interface DesktopTranscriptData {
  session: SessionMeta;
  timeline: Envelope[];
  model: string;
  calls?: ManagedCallDetail[] | undefined;
}

type Props = {
  data: DesktopTranscriptData;
  activeCase: CockpitTranscriptCase;
  onInspect: (payload: InspectorPayload) => void;
  onOpenReplyDoc?: (() => void) | undefined;
  onOpenSideFork?: (() => void) | undefined;
  onOpenSideCall?: ((id: string) => void) | undefined;
  onContinue?: ((sessionId: string, prompt: string) => void) | undefined;
};

/** Data-only adapter of ACP render items into the existing Cockpit transcript
 * primitives. It uses the same message/tool/permission/inspector presentation
 * as the handcrafted feed; it does not introduce a new transcript design. */
export function DesktopTranscriptRows({
  data,
  activeCase,
  onInspect,
  onOpenReplyDoc,
  onOpenSideFork,
  onOpenSideCall,
  onContinue,
}: Props) {
  const tokens = useUiTokens();
  const { session, timeline, calls } = data;
  const provider = isDemoProvider(session.provider)
    ? DEMO_PROVIDERS[session.provider]
    : DEMO_PROVIDERS.antigravity;
  const manifest = provider.manifest;
  const items = derive(timeline);
  const tools = items.filter((item): item is ToolRenderItem => item.kind === "tool");
  const busy = session.status === "busy";
  const selected =
    activeCase === "tools"
      ? items.filter(
          (item) =>
            ["tool", "permission", "call", "lifecycle"].includes(item.kind) ||
            (item.kind === "notice" && Boolean(item.widget)),
        )
      : activeCase === "recovery"
        ? items.filter(
            (item) =>
              item.kind === "compaction" ||
              item.kind === "lifecycle" ||
              (["message", "tool", "permission", "thought"].includes(item.kind) &&
                Number(item.key) >=
                  Number(
                    items.find((row) => row.kind === "compaction")?.key ?? Number.POSITIVE_INFINITY,
                  )),
          )
        : items;
  const rows = selected.length ? selected : items;
  const inspectTool = (key: string) =>
    onInspect({
      kind: "tool",
      tools,
      initialIndex: Math.max(
        0,
        tools.findIndex((tool) => tool.key === key),
      ),
      provider: session.provider,
      sessionLabel: `${session.title} · ${data.model} · ${session.machine_id}`,
    });

  const renderItem = (item: RenderItem): React.ReactNode => {
    switch (item.kind) {
      case "message":
        return (
          <MessageBubble
            key={item.key}
            role={item.role}
            provider={session.provider}
            desktop
            chunks={item.chunks}
            origin={item.origin}
          />
        );
      case "thought":
        return (
          <ThoughtCard
            key={item.key}
            provider={session.provider}
            manifest={manifest}
            desktop
            streaming={busy && item === items.at(-1)}
            sections={item.sections}
          />
        );
      case "tool":
        return (
          <ToolCard key={item.key} item={item} desktop selected={false} onOpen={inspectTool} />
        );
      case "permission":
        return <PermissionCard key={item.key} item={item} />;
      case "lifecycle":
        return (
          <Surface key={item.key} variant="subtle" radius="control" padding="sm">
            <Stack gap="sm">
              <TurnFailureRecovery
                itemKey={`${session.id}-${item.key}`}
                detail={item.detail}
                sessionId={session.id}
                status={item.status}
                provider={session.provider}
                {...(onContinue ? { onContinue } : {})}
              />
              {item.detail ? <ErrorDetails detail={item.detail} /> : null}
            </Stack>
          </Surface>
        );
      case "compaction":
        return (
          <Stack key={item.key} gap="xs">
            <MessageBubble
              role="assistant"
              provider={session.provider}
              desktop
              chunks={[
                {
                  type: "text",
                  text: item.status === "completed" ? "Context compacted." : "Compacting context…",
                },
              ]}
            />
            {item.summary ? (
              <MessageBubble
                role="assistant"
                provider={session.provider}
                desktop
                chunks={[{ type: "text", text: item.summary }]}
              />
            ) : null}
          </Stack>
        );
      case "call": {
        const call = calls?.find((candidate) => candidate.call_id === item.callId);
        return call && onOpenSideCall ? (
          <Action
            key={item.key}
            variant="subtle"
            icon={<TerminalOutlined sx={{ fontSize: uiSize(13.5) }} />}
            onClick={() => onOpenSideCall(call.call_id)}
          >
            Inspect Call · {call.preset === "astra-max" ? "Astra" : "Opus"} (
            {call.state === "completed" ? "Done" : call.state})
          </Action>
        ) : null;
      }
      case "forked":
        return (
          <Box
            key={item.key}
            sx={{ display: "flex", alignItems: "center", gap: uiSize(10), py: "2px", minWidth: 0 }}
          >
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
            <Stack direction="row" gap="xs" align="center">
              <CallSplitOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
              <Text role="micro" tone="muted">
                Forked from {item.sourceTitle}
              </Text>
            </Stack>
            <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
          </Box>
        );
      case "cleared":
        return (
          <Text key={item.key} role="micro" tone="muted">
            Conversation cleared · prior context retained in history
          </Text>
        );
      case "notice": {
        const widget = item.widget;
        const document = widget?.document as WidgetDocument | undefined;
        if (widget && document?.schema === "cowboy.widget/1" && document.root.type === "steps") {
          const checks: WidgetCheckItem[] = document.root.steps.map((step) => ({
            label: step.label,
            scope: step.detail ?? step.state,
            value: step.state,
            tone: step.state === "done" ? "success" : step.state === "failed" ? "error" : "info",
          }));
          return (
            <RedesignedWidgetCard
              key={item.key}
              title={document.title}
              summary={document.summary ?? ""}
              handle={widget.handle}
              age="just now"
              open={false}
              checks={checks}
              onToggleOpen={() =>
                onInspect({
                  kind: "widget",
                  title: document.title,
                  summary: document.summary ?? "",
                  handle: widget.handle,
                  age: "just now",
                  checks,
                })
              }
            />
          );
        }
        return (
          <MessageBubble
            key={item.key}
            role="assistant"
            provider={session.provider}
            desktop
            chunks={[{ type: "text", text: `**${item.title}**\n\n${item.description ?? ""}` }]}
          />
        );
      }
      default:
        return null;
    }
  };

  // Existing compact tool clusters; preserve each tool's seq-derived key.
  const content: React.ReactNode[] = [];
  for (let index = 0; index < rows.length; ) {
    const item = rows[index]!;
    if (item.kind !== "tool") {
      content.push(renderItem(item));
      index += 1;
      continue;
    }
    const cluster = [];
    const start = index;
    while (rows[index]?.kind === "tool") cluster.push(renderItem(rows[index++]!));
    content.push(
      <MuiStack key={`tools-${rows[start]!.key}`} spacing={0.75} sx={{ minWidth: 0 }}>
        {cluster}
      </MuiStack>,
    );
  }

  const children = (
    <>
      {activeCase === "tools" ? (
        <Text role="overline" tone="muted">
          Tool Execution Rows (Click to Inspect in Modal)
        </Text>
      ) : null}
      {content}
      {onOpenReplyDoc &&
      rows.some((item) => item.kind === "message" && item.role === "assistant") ? (
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Action
            variant="ghost"
            icon={<DescriptionOutlined sx={{ fontSize: uiSize(12.5) }} />}
            onClick={onOpenReplyDoc}
          >
            Open reply as Document
          </Action>
        </Box>
      ) : null}
      {onOpenSideFork && calls?.length ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), flexWrap: "wrap" }}>
          <Action
            variant="subtle"
            icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
            onClick={onOpenSideFork}
          >
            Open Fork #1 (Writable)
          </Action>
        </Box>
      ) : null}
      {busy && !session.attention?.approvals ? (
        <ProviderThinkingIndicator
          manifest={manifest}
          activityKey={`live-${session.id}`}
          host={{
            provider_version: session.provider_version ?? manifest.version,
            installation_state: "active",
            authentication_state: "ready",
            distribution_state: "synced",
            error_detail: "",
            machine_name: session.machine_id ?? "hawk",
            installed: true,
            auth_ready: true,
            auth_required: true,
            machine_online: true,
            upgrade_available: false,
          }}
        />
      ) : null}
    </>
  );
  return activeCase === "full" || activeCase === "short" ? (
    <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), minWidth: 0 }}>
      {children}
    </Box>
  ) : (
    <Stack gap="md">{children}</Stack>
  );
}
