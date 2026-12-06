import React, { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import { CallSplitOutlined } from "@mui/icons-material";
import {
  ErrorDetails,
  MessageBubble,
  PermissionCard,
  ThoughtCard,
  ToolCard,
  TurnFailureRecovery,
} from "@cowboy/web/components";
import { Action, KeyScope, Stack, Surface, Text, useUiTokens, uiSize } from "@cowboy/web/ui";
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
import { OlderTurnsRow, ReaderMessage, useConversationReader } from "./DesktopConversationReader";
import { InteractiveWidgetCard, STAGING_DRY_RUN_WIDGET } from "./DesktopWidgets";
import { DesktopConfirmModal } from "./DesktopKeyboardModals";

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
  /** Sends a widget answer as the next user turn. */
  onWidgetSubmit?: ((message: string) => void) | undefined;
  onNotify?: ((msg: string) => void) | undefined;
};

/** Data-only adapter of ACP render items into the existing Cockpit transcript
 * primitives. It uses the same message/tool/permission/inspector presentation
 * as the handcrafted feed; it does not introduce a new transcript design. */
/**
 * A call, fork or other linked surface drawn exactly like a tool row (the
 * production ToolCard): leading glyph, title, status glyph and the trailing
 * chevron that opens its detail — not a free-floating full-width button.
 */
export function linkRowItem({
  key,
  title,
  status,
  link = key.startsWith("fork") ? "fork" : "call",
}: {
  key: string;
  title: string;
  status: "completed" | "failed" | "in_progress";
  /** Glyph family: a fork branches, a call/review/delegation hands off (toolIcon). */
  link?: "fork" | "call" | undefined;
}): Extract<RenderItem, { kind: "tool" }> {
  return {
    kind: "tool",
    key,
    id: key,
    toolName: link === "fork" ? "Fork" : "Call",
    toolKind: link,
    title,
    status,
    rawInput: { link: key },
  } as Extract<RenderItem, { kind: "tool" }>;
}

/**
 * A running task row's Stop. Its `x` only fires on the reader's selected task
 * row (`data-reader-selected`, painted outside React), so the cap is lit only
 * there (L-19, C-06); the click always works.
 */
function TaskStop({ onStop }: { onStop: () => void }): React.JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState(false);
  useEffect(() => {
    const row = ref.current?.closest<HTMLElement>("[data-reader-widget]");
    if (!row) return;
    const read = () => setSelected(row.dataset.readerSelected === "true");
    read();
    const mo = new MutationObserver(read);
    mo.observe(row, { attributes: true, attributeFilter: ["data-reader-selected"] });
    return () => mo.disconnect();
  }, []);
  return (
    <Box ref={ref} data-reader-stop="" sx={{ display: "flex", justifyContent: "flex-end", mt: uiSize(4) }}>
      <KeyScope focused={selected}>
        <Action variant="ghost" shortcut="x" shortcutScope="region" onClick={onStop}>
          Stop
        </Action>
      </KeyScope>
    </Box>
  );
}

export function DesktopTranscriptRows({
  data,
  activeCase,
  onInspect,
  onOpenReplyDoc,
  onOpenSideFork,
  onOpenSideCall,
  onContinue,
  onWidgetSubmit,
  onNotify,
}: Props) {
  const reader = useConversationReader();
  const tokens = useUiTokens();
  /** A running call the reader's `x` (or its Stop button) asked to stop: confirm first (L65). */
  const [stopCall, setStopCall] = useState<{ id: string; who: string } | null>(null);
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
  const allRows = selected.length ? selected : items;
  // History paging: the reader shows the latest turns; older ones page in at the top.
  const turnStarts = allRows
    .map((item, index) =>
      item.kind === "message" &&
      item.role === "user" &&
      (!item.origin || item.origin.actor === "human")
        ? index
        : -1,
    )
    .filter((index) => index >= 0);
  const paged =
    reader !== null &&
    (activeCase === "full" || activeCase === "short") &&
    reader.shownTurns < turnStarts.length;
  const hiddenTurns = paged ? turnStarts.length - reader.shownTurns : 0;
  const rows = paged ? allRows.slice(turnStarts[hiddenTurns]) : allRows;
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
          <ReaderMessage
            key={item.key}
            messageKey={item.key}
            role={item.role}
            hasImages={item.chunks.some((chunk) => chunk.type === "image")}
          >
            <MessageBubble
              role={item.role}
              provider={session.provider}
              desktop
              chunks={item.chunks}
              origin={item.origin}
            />
          </ReaderMessage>
        );
      // Every expandable / inspectable transcript block is a reader widget, so
      // Tab / ⇧Tab reach it and ↵ / l open it (FOCUS.md "Conversation reader").
      case "thought":
        return (
          <Box key={item.key} data-reader-widget="inspect">
            <ThoughtCard
              provider={session.provider}
              manifest={manifest}
              desktop
              streaming={busy && item === items.at(-1)}
              sections={item.sections}
            />
          </Box>
        );
      case "tool":
        return (
          <Box key={item.key} data-reader-widget="inspect">
            <ToolCard item={item} desktop selected={false} onOpen={inspectTool} />
          </Box>
        );
      case "permission":
        return (
          <Box key={item.key} data-reader-widget="inspect">
            <PermissionCard item={item} />
          </Box>
        );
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
        // Exactly COMPACTING_NOTICE ("Compacting...") so the bubble renders the
        // production compacting widget; both rows are reader messages (J/K, y).
        return (
          <Stack key={item.key} gap="xs">
            <ReaderMessage messageKey={item.key} role="assistant" hasImages={false}>
              <MessageBubble
                role="assistant"
                provider={session.provider}
                desktop
                chunks={[
                  {
                    type: "text",
                    text: item.status === "completed" ? "Context compacted." : "Compacting...",
                  },
                ]}
              />
            </ReaderMessage>
            {item.summary ? (
              <ReaderMessage messageKey={`${item.key}-summary`} role="assistant" hasImages={false}>
                <MessageBubble
                  role="assistant"
                  provider={session.provider}
                  desktop
                  chunks={[{ type: "text", text: item.summary }]}
                />
              </ReaderMessage>
            ) : null}
          </Stack>
        );
      case "call": {
        const call = calls?.find((candidate) => candidate.call_id === item.callId);
        if (!call || !onOpenSideCall) return null;
        // The preset's family names the reviewer (`astra-max` → Astra, `sol-6-2-max` → Sol).
        const family = (call.preset ?? "").split("-")[0] ?? "";
        const who = family ? family[0]!.toUpperCase() + family.slice(1) : "Review";
        const state =
          call.state === "completed"
            ? "completed"
            : call.state === "failed"
              ? "failed"
              : "in_progress";
        return (
          // A background-task row: Tab selects it, ↵ / l open it (status glyph carries failure).
          <Box key={item.key} data-reader-widget="task">
            <ToolCard
              item={linkRowItem({
                key: item.key,
                title: `Review call · ${who}`,
                status: state,
              })}
              desktop
              selected={false}
              onOpen={() => onOpenSideCall(call.call_id)}
            />
            {state === "in_progress" ? (
              // The reader's `x` on a selected task row clicks `[data-reader-stop]` (L-19).
              <TaskStop onStop={() => setStopCall({ id: call.call_id, who })} />
            ) : null}
          </Box>
        );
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
            <Box key={item.key} data-reader-widget="inspect">
              <RedesignedWidgetCard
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
            </Box>
          );
        }
        return (
          <ReaderMessage key={item.key} messageKey={item.key} role="assistant" hasImages={false}>
            <MessageBubble
              role="assistant"
              provider={session.provider}
              desktop
              chunks={[{ type: "text", text: `**${item.title}**\n\n${item.description ?? ""}` }]}
            />
          </ReaderMessage>
        );
      }
      default:
        return null;
    }
  };

  // The agent's staging dry-run question: an interactive widget right after the
  // last published widget of the full session (plan item 5 waits for the operator).
  const lastWidget =
    reader && (activeCase === "full" || activeCase === "short")
      ? rows.findLastIndex((item) => item.kind === "notice" && Boolean(item.widget))
      : -1;
  const dryRunWidget = reader ? (
    <InteractiveWidgetCard
      key="widget-dry-run"
      document={STAGING_DRY_RUN_WIDGET}
      handle="staging-dry-run"
      revision={1}
      age="12s ago"
      onSubmit={(message) => {
        onWidgetSubmit?.(message);
        onNotify?.("Answer sent to the agent as your next turn");
      }}
      onOpenImage={(images, index) => reader.openImages(images, index)}
      onNotify={onNotify}
      onExit={reader.focusReader}
    />
  ) : null;

  // Existing compact tool clusters; preserve each tool's seq-derived key.
  const content: React.ReactNode[] = [];
  if (hiddenTurns > 0) content.push(<OlderTurnsRow key="older-turns" hidden={hiddenTurns} />);
  for (let index = 0; index < rows.length; ) {
    const item = rows[index]!;
    if (item.kind !== "tool") {
      content.push(renderItem(item));
      if (index === lastWidget) content.push(dryRunWidget);
      index += 1;
      continue;
    }
    const cluster = [];
    const start = index;
    while (rows[index]?.kind === "tool") cluster.push(renderItem(rows[index++]!));
    content.push(
      <Box
        key={`tools-${rows[start]!.key}`}
        sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}
      >
        {cluster}
      </Box>,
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
      {/* "Open reply as Document" is the message bar's L action (reader). */}
      {onOpenSideFork && calls?.length ? (
        <Box data-reader-widget="inspect">
          <ToolCard
            item={linkRowItem({ key: "fork-1", title: "Fork #1 · writable", status: "completed" })}
            desktop
            selected={false}
            onOpen={() => onOpenSideFork()}
          />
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
      {stopCall ? (
        <DesktopConfirmModal
          spec={{
            title: `Stop the ${stopCall.who} review call?`,
            subtitle: stopCall.id,
            facts: [
              { label: "Stops", value: "The managed call and its fork's turn", tone: "warning" },
              { label: "Keeps", value: "Findings already reported" },
            ],
            confirmLabel: "Stop",
            danger: true,
          }}
          onCancel={() => setStopCall(null)}
          onConfirm={() => {
            onNotify?.(`Stopped the ${stopCall.who} review call`);
            setStopCall(null);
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
