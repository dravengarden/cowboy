import React, { useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AutoAwesomeOutlined,
  CallSplitOutlined,
  CheckOutlined,
  CodeOutlined,
  CommentOutlined,
  DescriptionOutlined,
  FormatQuoteOutlined,
  NavigateNextOutlined,
  PlayArrowOutlined,
  StorageOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import {
  Action,
  AnnotationCard,
  Decision,
  Field,
  LoadingMark,
  MobileWorkbenchDock,
  Notice,
  ReviewTray,
  Row,
  Stack,
  StatusBadge,
  Surface,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
} from "@cowboy/web/ui";

export type MobileWorkbenchTab = "plan" | "diff" | "side" | "prod" | "stg";

export interface MobileWorkbenchPaneProps {
  wbTab: MobileWorkbenchTab;
  onSelectTab: (tab: MobileWorkbenchTab) => void;
  annotations: readonly DocAnnotation[];
  onAddAnnotation: (ann: DocAnnotation) => void;
  showApproval: boolean;
  approvalEpoch: number;
  onResolveApproval: () => void;
  onBackToAgent: () => void;
  onOpenDeck: () => void;
  onOpenLauncher: () => void;
  onSendToComposer: (text: string) => void;
  onNotify: (msg: string) => void;
  /** Compact single-row dock for iPhone Landscape short viewports. */
  compact?: boolean | undefined;
  /** Docked side-by-side pane on iPad Landscape / split view. */
  docked?: boolean | undefined;
}

export function MobileWorkbenchPane({
  wbTab,
  onSelectTab,
  annotations,
  onAddAnnotation,
  showApproval,
  approvalEpoch,
  onResolveApproval,
  onBackToAgent,
  onOpenDeck,
  onOpenLauncher,
  onSendToComposer,
  onNotify,
  compact = false,
  docked = false,
}: MobileWorkbenchPaneProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [selectedSnippet, setSelectedSnippet] = useState<string | null>(null);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentDraft, setCommentDraft] = useState("");

  const pendingNotes = annotations.filter((a) => a.status === "draft");
  const isProd = wbTab === "prod";

  const triggerConfig =
    selectedSnippet && wbTab === "plan"
      ? {
          label: "Comment",
          icon: <CommentOutlined sx={{ fontSize: "1.05rem" }} />,
          tone: "accent" as const,
        }
      : selectedSnippet
        ? {
            label: "Quote",
            icon: <FormatQuoteOutlined sx={{ fontSize: "1.05rem" }} />,
            tone: "accent" as const,
          }
        : wbTab === "plan"
          ? {
              label: "Appr",
              icon: <CheckOutlined sx={{ fontSize: "1.05rem" }} />,
              tone: "success" as const,
            }
          : wbTab === "diff"
            ? {
                label: "Next",
                icon: <NavigateNextOutlined sx={{ fontSize: "1.1rem" }} />,
                tone: "accent" as const,
              }
            : wbTab === "prod"
              ? {
                  label: "ARM",
                  icon: <PlayArrowOutlined sx={{ fontSize: "1.05rem" }} />,
                  tone: "error" as const,
                }
              : {
                  label: "Run",
                  icon: <PlayArrowOutlined sx={{ fontSize: "1.05rem" }} />,
                  tone: "accent" as const,
                };

  return (
    <Box
      data-ui-mobile-workbench-pane={docked ? "docked" : compact ? "compact" : "full"}
      sx={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        bgcolor: tokens.surface.canvas,
      }}
    >
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          pl: docked ? "14px" : "max(14px, var(--apple-safe-area-left, 0px))",
          pr: docked ? "14px" : "max(14px, var(--apple-safe-area-right, 0px))",
          pt: docked ? "14px" : compact ? "10px" : "calc(var(--apple-safe-area-top, 16px) + 10px)",
          pb: "12px",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        {wbTab === "plan" ? (
          <>
            <Stack direction="row" justify="space-between" align="center">
              <StatusBadge label="Lasso Artifact · v2" tone="info" />
              <StatusBadge label={`${String(pendingNotes.length)} notes`} tone="accent" dot />
            </Stack>
            <Text role="title" sx={{ fontFamily: UI_FONT_FAMILY.reading, fontSize: "1.18rem" }}>
              Cowboy Extensible Engine Decision
            </Text>
            <Text role="micro" tone="muted">
              Tap a paragraph — bottom-right Trigger morphs to Comment
            </Text>
            {[
              "Unify Fork, ephemeral BTW, Call, Subagent, and Swarm under Side Session.",
              "Remote Mode splits 80% Core (Keeper, ledger, fail-closed, anti-geo-leak) + 20% thin Provider bridge.",
              "All Mobile controls remain thumb-reachable at the bottom with ≥48px targets.",
            ].map((line, i) => {
              const picked = selectedSnippet === line;
              return (
                <ButtonBase
                  key={i}
                  onClick={() => setSelectedSnippet(picked ? null : line)}
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: "6px",
                    textAlign: "left",
                    p: "10px 12px",
                    borderRadius: `${String(UI_RADIUS.control)}px`,
                    bgcolor: picked ? tokens.accent.softBg : tokens.surface.panel,
                    border: `1px solid ${picked ? tokens.accent.softBorder : tokens.border.subtle}`,
                  }}
                >
                  {i === 0 ? <StatusBadge label="+ v2" tone="success" size="xs" /> : null}
                  <Text role="reading" sx={{ fontSize: "0.94rem" }}>
                    {line}
                  </Text>
                </ButtonBase>
              );
            })}
            {annotations.map((ann) => (
              <AnnotationCard key={ann.id} annotation={ann} />
            ))}
          </>
        ) : wbTab === "diff" ? (
          <>
            <Stack direction="row" justify="space-between" align="center">
              <Text role="mono" weight={650}>
                MobileProductShell.tsx
              </Text>
              <StatusBadge label="+18 -14" tone="success" mono size="xs" />
            </Stack>
            <Text role="micro" tone="muted">
              Tap any code line — Trigger morphs from Next → Quote
            </Text>
            {[
              "+ const wb = resolveWorkbenchSurface(activeSlot);",
              "+ return <MobileWorkbenchDock slots={slots} />;",
              "- return <MobileReviewPage />;",
            ].map((code, i) => {
              const picked = selectedSnippet === code;
              const isDel = code.startsWith("-");
              return (
                <ButtonBase
                  key={i}
                  onClick={() => setSelectedSnippet(picked ? null : code)}
                  sx={{
                    display: "block",
                    textAlign: "left",
                    px: "10px",
                    py: "8px",
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    fontFamily: UI_FONT_FAMILY.mono,
                    fontSize: "0.76rem",
                    bgcolor: picked
                      ? tokens.accent.softBg
                      : isDel
                        ? tokens.tones.error.bg
                        : tokens.tones.success.bg,
                    color: isDel ? tokens.tones.error.fg : tokens.tones.success.fg,
                    border: `1px solid ${picked ? tokens.accent.main : "transparent"}`,
                  }}
                >
                  {code}
                </ButtonBase>
              );
            })}
          </>
        ) : wbTab === "side" ? (
          <>
            <Text role="overline" tone="muted">
              Side Sessions · Unified Roster
            </Text>
            <Row
              density="touch"
              leading={<CallSplitOutlined sx={{ fontSize: "1.1rem" }} />}
              title="Fork #1 · db-audit"
              subtitle="Writable · Open in Center to compose"
              trailing={<StatusBadge label="Writable" tone="accent" size="xs" />}
              onClick={onBackToAgent}
            />
            <Row
              density="touch"
              leading={<TerminalOutlined sx={{ fontSize: "1.1rem" }} />}
              title="Call · Codex Astra Max"
              subtitle="Observed · Approved · 0 blocking"
              trailing={<StatusBadge label="Done" tone="success" size="xs" />}
              onClick={() => onNotify("Inspecting Astra Max observed transcript")}
            />
            <Row
              density="touch"
              leading={<LoadingMark tone="accent" size={14} />}
              title="Worker · Fable Max"
              subtitle="Running · 1m 24s · auditing touch math"
              trailing={<StatusBadge label="Live" tone="info" size="xs" />}
              onClick={() => onNotify("Promoted Fable worker to dedicated tab")}
            />
          </>
        ) : (
          <>
            {isProd ? (
              <Notice tone="error" compact title="ARMED · D1 Production (Crimson Rail Active)">
                Distinct tab from <code>stg</code>. Write statements require ARM → FIRE
                confirmation.
              </Notice>
            ) : (
              <Notice tone="success" compact title="Read-Only · D1 Staging">
                Multi-instance DB tabs share one Kind with differentiated environment labels.
              </Notice>
            )}
            <Surface variant="panel" radius="control">
              <Row
                kind="kv"
                divided
                title="sessions"
                trailing={<Text role="mono">{isProd ? "142 rows" : "18 rows"}</Text>}
              />
              <Row
                kind="kv"
                divided
                title="annotations"
                trailing={<Text role="mono">{isProd ? "39 rows" : "6 rows"}</Text>}
              />
              <Row
                kind="kv"
                title="latency"
                trailing={
                  <StatusBadge
                    label={isProd ? "14ms · OVH" : "3ms · Hawk"}
                    tone="info"
                    mono
                    size="xs"
                  />
                }
              />
            </Surface>
          </>
        )}
      </Box>

      {commentOpen ? (
        <Box sx={{ px: "10px", pb: "6px" }}>
          <Surface variant="elevated" radius="panel" padding="sm">
            <Stack gap="xs">
              <Text role="micro" tone="accent" weight={650}>
                Add inline comment (local Review Tray)
              </Text>
              <Field
                density="touch"
                value={commentDraft}
                onChange={setCommentDraft}
                placeholder="Write comment for Agent…"
              />
              <Stack direction="row" justify="flex-end" gap="xs">
                <Action variant="ghost" density="touch" onClick={() => setCommentOpen(false)}>
                  Cancel
                </Action>
                <Action
                  variant="primary"
                  density="touch"
                  onClick={() => {
                    if (!commentDraft.trim()) return;
                    onAddAnnotation({
                      id: `m-${String(Date.now())}`,
                      section: "Lasso v2",
                      quote: (selectedSnippet ?? "").slice(0, 60),
                      comment: commentDraft.trim(),
                      status: "draft",
                    });
                    setCommentDraft("");
                    setSelectedSnippet(null);
                    setCommentOpen(false);
                  }}
                >
                  Save note
                </Action>
              </Stack>
            </Stack>
          </Surface>
        </Box>
      ) : null}

      {wbTab === "plan" && pendingNotes.length > 0 && !commentOpen ? (
        <ReviewTray
          density="touch"
          pendingCount={pendingNotes.length}
          targetLabel="Main"
          onSendComments={() =>
            onSendToComposer(
              `[Plan Review · ${String(pendingNotes.length)} notes] Apply comments on decision.md.`,
            )
          }
        />
      ) : null}

      {showApproval ? (
        <Box sx={{ px: "10px", pb: "6px" }}>
          <Decision
            density="touch"
            requestId={`wb-req-${String(approvalEpoch)}`}
            sourceLabel="Side Session · Codex Worker"
            summary="nix develop -c bun run typecheck"
            onDeny={onResolveApproval}
            onAllowOnce={onResolveApproval}
          />
        </Box>
      ) : null}

      <MobileWorkbenchDock
        compact={compact}
        docked={docked}
        activeSlotId={wbTab}
        onSelectSlot={(id) => {
          setSelectedSnippet(null);
          onSelectTab(id as MobileWorkbenchTab);
        }}
        overflowCount={4}
        onOpenDeck={onOpenDeck}
        onAddSlot={onOpenLauncher}
        onBackToAgent={onBackToAgent}
        agentIcon={<AutoAwesomeOutlined sx={{ fontSize: "1.15rem", color: tokens.accent.main }} />}
        agentRunning
        identTitle={
          wbTab === "plan"
            ? "decision.md · Plan v2"
            : wbTab === "diff"
              ? "MobileProductShell.tsx"
              : wbTab === "side"
                ? "Side Sessions · 3"
                : wbTab === "prod"
                  ? "D1 · prod (ARMED)"
                  : "D1 · stg"
        }
        identBinding={
          wbTab === "prod"
            ? "ovh-prod · write guard"
            : wbTab === "plan"
              ? "lasso/work-items · 38% ctx"
              : "columbus/cowboy · hawk"
        }
        externalContext={isProd}
        armedWrite={isProd}
        onOpenNavigator={onOpenDeck}
        triggerLabel={triggerConfig.label}
        triggerIcon={triggerConfig.icon}
        triggerTone={triggerConfig.tone}
        onTrigger={() => {
          if (selectedSnippet && wbTab === "plan") setCommentOpen(true);
          else if (selectedSnippet) {
            onSendToComposer(`[Quote] ${selectedSnippet}`);
            setSelectedSnippet(null);
          } else {
            onNotify(`Trigger fired: ${triggerConfig.label} on ${wbTab}`);
          }
        }}
        slots={[
          {
            id: "plan",
            label: "Plan",
            icon: <DescriptionOutlined sx={{ fontSize: "1rem" }} />,
            lane: "pinned",
            statusTone: "accent",
          },
          {
            id: "diff",
            label: "Diff",
            icon: <CodeOutlined sx={{ fontSize: "1rem" }} />,
            lane: "live",
            dirty: true,
          },
          {
            id: "side",
            label: "Side",
            icon: <CallSplitOutlined sx={{ fontSize: "1rem" }} />,
            running: true,
          },
          {
            id: "prod",
            label: "prod",
            icon: <StorageOutlined sx={{ fontSize: "1rem" }} />,
            statusTone: "error",
          },
          {
            id: "stg",
            label: "stg",
            icon: <StorageOutlined sx={{ fontSize: "1rem" }} />,
            statusTone: "success",
          },
        ]}
      />
    </Box>
  );
}
