import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AddOutlined,
  AutoAwesomeOutlined,
  CallSplitOutlined,
  CodeOutlined,
  DashboardCustomizeOutlined,
  DescriptionOutlined,
  LanguageOutlined,
  MenuOutlined,
  OpenInFullOutlined,
  SendRounded,
  StorageOutlined,
  VerticalSplitOutlined,
  VisibilityOffOutlined,
  VisibilityOutlined,
} from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import {
  Action,
  Decision,
  LoadingMark,
  MobileAgentCapsuleRail,
  Notice,
  Progress,
  QuotaStrip,
  Row,
  RunConfigStrip,
  Stack,
  StatusBadge,
  Surface,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TOUCH_TARGET,
  useUiTokens,
  type DocAnnotation,
} from "@cowboy/web/ui";
import type { ConversationEmptyKind } from "@cowboy/web/components";
import { QUOTA_ACCOUNT_FIXTURES } from "./cockpitFixtures";
import {
  INITIAL_MAIN_RUN_CONFIG,
  toRunConfigSummary,
  type SessionRunConfigState,
} from "./DesktopRunConfigModal";
import { PrototypeDevWidget } from "./PrototypeDevWidget";
import { RealTranscriptFeed } from "./RealTranscriptFeed";
import type { TranscriptCaseId, TranscriptProviderId } from "./transcriptRichFixtures";
import {
  MobileBottomSheetHost,
  MobileNavigatorPane,
  type MobileDrawerView,
  type MobilePinnedSlotId,
  type MobileRootKind,
} from "./MobileCockpitSheets";
import { MobileWorkbenchPane, type MobileWorkbenchTab } from "./MobileWorkbenchPane";

type MobileStage = "drawer" | "center" | "workbench";
type LayoutMode = "phone-portrait" | "phone-landscape" | "tablet-portrait" | "tablet-landscape";

function classifyLayout(width: number, height: number): LayoutMode {
  if (width >= 960 && height >= 520) return "tablet-landscape";
  if (width >= 600 && height >= width) return "tablet-portrait";
  if (height < 520 && width > height) return "phone-landscape";
  return "phone-portrait";
}

function useContainerLayout(): {
  ref: React.RefObject<HTMLDivElement | null>;
  layout: LayoutMode;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 402, height: 874 });

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const sync = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return { ref, layout: classifyLayout(size.width, size.height) };
}

interface MobileCockpitProps {
  initialTopFloat?: boolean | undefined;
  initialStage?: MobileStage | undefined;
}

function MobileCockpitPrototype({
  initialTopFloat = true,
  initialStage = "center",
}: MobileCockpitProps) {
  const tokens = useUiTokens();
  const { ref, layout } = useContainerLayout();

  const isPhoneLandscape = layout === "phone-landscape";
  const isTabletPortrait = layout === "tablet-portrait";
  const isTabletLandscape = layout === "tablet-landscape";
  const isTablet = isTabletPortrait || isTabletLandscape;

  const [stage, setStage] = useState<MobileStage>(initialStage);
  const [rootKind, setRootKind] = useState<MobileRootKind>("session");
  const [drawerView, setDrawerView] = useState<MobileDrawerView>("workspaces");
  const [transcriptCase, setTranscriptCase] = useState<TranscriptCaseId>("full");
  const [providerId, setProviderId] = useState<TranscriptProviderId>("antigravity");
  const [emptyKind, setEmptyKind] = useState<ConversationEmptyKind>("ready");

  const [showTopFloat, setShowTopFloat] = useState(initialTopFloat);
  const [tabletNavOpen, setTabletNavOpen] = useState(true);
  const [tabletWorkbenchOpen, setTabletWorkbenchOpen] = useState(true);
  const [tabletPortraitSplit, setTabletPortraitSplit] = useState(false);

  const [pinnedSlot, setPinnedSlot] = useState<MobilePinnedSlotId>("side");
  const [activeSheet, setActiveSheet] = useState<
    "none" | "tools" | "runconfig" | "quota" | "deck" | "launcher"
  >("none");
  const [runConfig, setRunConfig] = useState<SessionRunConfigState>(INITIAL_MAIN_RUN_CONFIG);

  const [expandedCapsule, setExpandedCapsule] = useState<"plan" | "queue" | null>(null);
  const [composerText, setComposerText] = useState("");
  const [showApproval, setShowApproval] = useState(false);
  const [approvalEpoch, setApprovalEpoch] = useState(1);
  const [messages, setMessages] = useState<string[]>([]);

  const [wbTab, setWbTab] = useState<MobileWorkbenchTab>("plan");
  const [annotations, setAnnotations] = useState<DocAnnotation[]>([
    {
      id: "m1",
      section: "§2.2 Side Sessions",
      quote: "Unify Fork, ephemeral BTW, Call, Subagent, and Swarm under Side Session.",
      comment: "Keeps the mobile bottom HUD super clean and predictable.",
      status: "draft",
    },
  ]);
  const [toast, setToast] = useState<string | null>(null);

  const handleSendCenter = () => {
    const trimmed = composerText.trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, trimmed]);
    setComposerText("");
  };

  const openWorkbenchTab = (tab: MobileWorkbenchTab) => {
    setWbTab(tab);
    if (isTabletLandscape) setTabletWorkbenchOpen(true);
    else if (isTabletPortrait && tabletPortraitSplit) return;
    else setStage("workbench");
  };

  const pinnedMeta: Record<
    MobilePinnedSlotId,
    { label: string; icon: React.ReactNode; tab: MobileWorkbenchTab; running?: boolean }
  > = {
    side: {
      label: "Side · 2",
      icon: <CallSplitOutlined sx={{ fontSize: "1.05rem" }} />,
      tab: "side",
      running: true,
    },
    plan: {
      label: "Plan",
      icon: <DescriptionOutlined sx={{ fontSize: "1.05rem" }} />,
      tab: "plan",
    },
    diff: { label: "Diff", icon: <CodeOutlined sx={{ fontSize: "1.05rem" }} />, tab: "diff" },
    prod: { label: "D1 prod", icon: <StorageOutlined sx={{ fontSize: "1.05rem" }} />, tab: "prod" },
  };
  const currentPinned = pinnedMeta[pinnedSlot];

  const columnMeasureSx = isTablet
    ? { width: "100%", maxWidth: isTabletLandscape ? "620px" : "660px", mx: "auto" }
    : { width: "100%" };

  const renderFloatingTopChrome = () => {
    if (isPhoneLandscape) return null;
    if (!showTopFloat) {
      return (
        <Box
          sx={{
            position: "absolute",
            top: isTablet ? "10px" : "calc(var(--apple-safe-area-top, 16px) + 4px)",
            right: "10px",
            zIndex: 15,
          }}
        >
          <ButtonBase
            aria-label="Show floating top pills"
            onClick={() => setShowTopFloat(true)}
            sx={{
              height: "28px",
              px: "8px",
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              color: tokens.text.muted,
              fontSize: "0.68rem",
              display: "inline-flex",
              alignItems: "center",
              gap: "4px",
              opacity: 0.78,
            }}
          >
            <VisibilityOutlined sx={{ fontSize: "0.85rem" }} />
            <span>Top</span>
          </ButtonBase>
        </Box>
      );
    }

    return (
      <Box
        data-ui-mobile-floating-top="visible"
        sx={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          pt: isTablet ? "10px" : "calc(var(--apple-safe-area-top, 16px) + 6px)",
          pb: "14px",
          px: "12px",
          background: `linear-gradient(to bottom, ${tokens.surface.canvas} 55%, transparent 100%)`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          pointerEvents: "none",
          zIndex: 15,
        }}
      >
        <RunConfigStrip
          items={toRunConfigSummary(runConfig)}
          density="pill"
          onOpen={() => setActiveSheet("runconfig")}
          sx={{ pointerEvents: "auto" }}
        />

        <Box
          sx={{ display: "inline-flex", alignItems: "center", gap: "6px", pointerEvents: "auto" }}
        >
          {isTabletPortrait ? (
            <ButtonBase
              aria-label="Toggle Split Workbench"
              onClick={() => setTabletPortraitSplit((v) => !v)}
              sx={{
                height: "34px",
                px: "9px",
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tabletPortraitSplit ? tokens.accent.softBg : tokens.surface.panel,
                border: `1px solid ${tabletPortraitSplit ? tokens.accent.softBorder : tokens.border.strong}`,
                color: tabletPortraitSplit ? tokens.accent.main : tokens.text.secondary,
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                fontSize: "0.74rem",
                fontWeight: 620,
              }}
            >
              <VerticalSplitOutlined sx={{ fontSize: "0.95rem" }} />
              <span>Split</span>
            </ButtonBase>
          ) : null}
          <QuotaStrip
            accounts={QUOTA_ACCOUNT_FIXTURES}
            density="pill"
            onInspect={() => setActiveSheet("quota")}
          />
          {isTablet ? (
            <Box
              sx={{
                height: "34px",
                px: "9px",
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tokens.surface.panel,
                border: `1px solid ${tokens.border.strong}`,
                boxShadow: tokens.shadow.control,
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <Progress variant="ring" value={38} showPercent size={15} />
            </Box>
          ) : null}
          <ButtonBase
            aria-label="Hide floating top bar"
            onClick={() => setShowTopFloat(false)}
            sx={{
              width: "34px",
              height: "34px",
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              color: tokens.text.muted,
            }}
          >
            <VisibilityOffOutlined sx={{ fontSize: "0.95rem" }} />
          </ButtonBase>
        </Box>
      </Box>
    );
  };

  const renderCenterStage = () => {
    if (rootKind === "browser") {
      return (
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            bgcolor: tokens.surface.canvas,
          }}
        >
          <Box sx={{ flex: 1, display: "grid", placeItems: "center", p: "16px" }}>
            <Surface
              variant="subtle"
              radius="panel"
              padding="lg"
              sx={{ textAlign: "center", maxWidth: "420px" }}
            >
              <Stack align="center" gap="sm">
                <LanguageOutlined sx={{ fontSize: "2rem", color: tokens.accent.main }} />
                <Text role="section">OVH Remote Chromium · Husky</Text>
                <Text role="caption" tone="muted">
                  Edge-to-edge stream with bottom-only trusted release controls.
                </Text>
              </Stack>
            </Surface>
          </Box>
          <Box
            sx={{
              pl: "max(10px, var(--apple-safe-area-left, 0px))",
              pr: "max(10px, var(--apple-safe-area-right, 0px))",
              pt: "6px",
              pb: "calc(var(--apple-safe-area-bottom, 12px) + 6px)",
              borderTop: `1px solid ${tokens.border.subtle}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <Action variant="secondary" density="touch" onClick={() => setRootKind("session")}>
              Back to Session
            </Action>
            <StatusBadge label="OVH · Husky" tone="success" dot />
            <Action
              variant="danger"
              density="touch"
              onClick={() => setToast("Released remote input")}
            >
              Release
            </Action>
          </Box>
        </Box>
      );
    }

    const composerCard = (
      <Surface
        data-ui-mobile-composer={layout}
        variant="panel"
        radius="bubble"
        sx={{
          display: "flex",
          alignItems: "center",
          gap: "4px",
          px: "6px",
          minHeight: isPhoneLandscape ? "44px" : "46px",
          borderColor: composerText.trim() ? tokens.accent.softBorder : tokens.border.strong,
          boxShadow: tokens.shadow.control,
          flex: isPhoneLandscape ? 1 : undefined,
        }}
      >
        <ButtonBase
          aria-label="Open tool & attachment launcher"
          onClick={() => setActiveSheet("tools")}
          sx={{
            width: "36px",
            height: "36px",
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: tokens.surface.subtle,
            border: `1px solid ${tokens.border.subtle}`,
            color: tokens.text.primary,
            flexShrink: 0,
          }}
        >
          <AddOutlined sx={{ fontSize: "1.15rem" }} />
        </ButtonBase>
        <input
          type="text"
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleSendCenter();
          }}
          placeholder="Message cowboy-ui-redesign…"
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            outline: "none",
            background: "transparent",
            color: tokens.text.primary,
            fontSize: "1rem",
            fontFamily: UI_FONT_FAMILY.ui,
            padding: "0 6px",
          }}
        />
        {!isPhoneLandscape ? (
          <ButtonBase
            aria-label="Expand fullscreen composer"
            onClick={() => setToast("Fullscreen composer keeps ⤡ at bottom thumb reach")}
            sx={{
              width: "36px",
              height: "36px",
              borderRadius: `${String(UI_RADIUS.control)}px`,
              color: tokens.text.secondary,
              flexShrink: 0,
            }}
          >
            <OpenInFullOutlined sx={{ fontSize: "1.05rem" }} />
          </ButtonBase>
        ) : null}
        <ButtonBase
          aria-label="Send message"
          onClick={handleSendCenter}
          sx={{
            width: "36px",
            height: "36px",
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: composerText.trim() ? tokens.accent.main : tokens.surface.subtle,
            color: composerText.trim() ? tokens.accent.contrastText : tokens.text.muted,
            flexShrink: 0,
          }}
        >
          <SendRounded sx={{ fontSize: "1.1rem" }} />
        </ButtonBase>
      </Surface>
    );

    const dockItems = [
      {
        id: "sessions",
        label: "Sessions",
        icon: <MenuOutlined sx={{ fontSize: "1.05rem" }} />,
        active: isTabletLandscape && tabletNavOpen,
        onClick: () => {
          if (isTabletLandscape) setTabletNavOpen((v) => !v);
          else setStage("drawer");
        },
      },
      {
        id: "chat",
        label: "Chat",
        icon: <AutoAwesomeOutlined sx={{ fontSize: "1.05rem" }} />,
        active: stage === "center",
        onClick: () => setStage("center"),
      },
      {
        id: "pinned",
        label: currentPinned.label,
        icon: currentPinned.running ? <LoadingMark tone="accent" size={14} /> : currentPinned.icon,
        active: false,
        onClick: () => openWorkbenchTab(currentPinned.tab),
      },
      {
        id: "workbench",
        label: "Workbench",
        icon: <DashboardCustomizeOutlined sx={{ fontSize: "1.05rem" }} />,
        active:
          (isTabletLandscape && tabletWorkbenchOpen) || (isTabletPortrait && tabletPortraitSplit),
        onClick: () => {
          if (isTabletLandscape) setTabletWorkbenchOpen((v) => !v);
          else if (isTabletPortrait) setTabletPortraitSplit((v) => !v);
          else setStage("workbench");
        },
      },
    ];

    return (
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          position: "relative",
        }}
      >
        {renderFloatingTopChrome()}

        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            pl: isTablet ? "20px" : "max(14px, var(--apple-safe-area-left, 0px))",
            pr: isTablet ? "20px" : "max(14px, var(--apple-safe-area-right, 0px))",
            pt: isPhoneLandscape
              ? "10px"
              : showTopFloat
                ? isTablet
                  ? "54px"
                  : "calc(var(--apple-safe-area-top, 16px) + 50px)"
                : isTablet
                  ? "20px"
                  : "calc(var(--apple-safe-area-top, 16px) + 12px)",
            pb: "12px",
          }}
        >
          <Box sx={{ ...columnMeasureSx, display: "flex", flexDirection: "column", gap: "10px" }}>
            {toast ? (
              <Notice
                tone="info"
                compact
                action={
                  <Action variant="ghost" onClick={() => setToast(null)}>
                    OK
                  </Action>
                }
              >
                {toast}
              </Notice>
            ) : null}

            <RealTranscriptFeed
              desktop={false}
              activeCase={transcriptCase}
              providerId={providerId}
              emptyKind={emptyKind}
              sentMessages={messages}
              onOpenSideFork={() => openWorkbenchTab("side")}
              onOpenSideCall={() => openWorkbenchTab("side")}
              onOpenRunConfig={() => setActiveSheet("runconfig")}
              onNotify={setToast}
            />
          </Box>
        </Box>

        <Box
          sx={{
            pl: isTablet ? "20px" : "max(10px, var(--apple-safe-area-left, 0px))",
            pr: isTablet ? "20px" : "max(10px, var(--apple-safe-area-right, 0px))",
            pb: "calc(var(--apple-safe-area-bottom, 10px) + 6px)",
            pt: "4px",
            background: `linear-gradient(to top, ${tokens.surface.canvas} 82%, transparent 100%)`,
          }}
        >
          <Box sx={{ ...columnMeasureSx, display: "flex", flexDirection: "column", gap: "6px" }}>
            {showApproval ? (
              <Decision
                density="touch"
                requestId={`mob-req-${String(approvalEpoch)}`}
                sourceLabel="Side Session · Codex Worker"
                summary="nix develop -c bun run typecheck"
                onDeny={() => {
                  setShowApproval(false);
                  setToast("Denied (one-shot)");
                }}
                onAllowOnce={() => {
                  setShowApproval(false);
                  setToast("Allowed once");
                }}
              />
            ) : null}

            {expandedCapsule ? (
              <Surface variant="elevated" radius="panel" padding="sm">
                <Stack gap="xs">
                  <Stack direction="row" justify="space-between" align="center">
                    <Text role="overline" tone="accent">
                      {expandedCapsule === "plan"
                        ? "Plan · 3 / 5 Steps"
                        : "Queue · 2 Pending (Steer)"}
                    </Text>
                    <Action variant="ghost" onClick={() => setExpandedCapsule(null)}>
                      Hide
                    </Action>
                  </Stack>
                  {expandedCapsule === "plan" ? (
                    <>
                      <Row
                        kind="kv"
                        title="✓ Tightened 0–12px Radii + 12 Themes"
                        trailing={<StatusBadge label="Done" tone="success" size="xs" />}
                      />
                      <Row
                        kind="kv"
                        title="● Adaptive iPhone/iPad Portrait & Landscape"
                        trailing={<StatusBadge label="Active" tone="accent" size="xs" />}
                      />
                    </>
                  ) : (
                    <Row
                      kind="kv"
                      title="1. Review iPad Portrait composer measure"
                      trailing={<StatusBadge label="Steer" tone="info" size="xs" />}
                    />
                  )}
                </Stack>
              </Surface>
            ) : null}

            {isPhoneLandscape ? (
              <Box sx={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <Action
                  variant="secondary"
                  density="touch"
                  iconOnly
                  ariaLabel="Sessions"
                  icon={<MenuOutlined sx={{ fontSize: "1.1rem" }} />}
                  onClick={() => setStage("drawer")}
                />
                {composerCard}
                <Action
                  variant="subtle"
                  density="touch"
                  icon={<LoadingMark tone="accent" size={12} />}
                  onClick={() => openWorkbenchTab("side")}
                >
                  Side·2
                </Action>
                <Action
                  variant="secondary"
                  density="touch"
                  iconOnly
                  ariaLabel="Workbench"
                  icon={
                    <DashboardCustomizeOutlined
                      sx={{ fontSize: "1.1rem", color: tokens.accent.main }}
                    />
                  }
                  onClick={() => setStage("workbench")}
                />
              </Box>
            ) : (
              <>
                <MobileAgentCapsuleRail
                  sx={{ px: 0 }}
                  capsules={[
                    {
                      id: "plan",
                      label: "Plan 3/5",
                      kind: "in_place",
                      active: expandedCapsule === "plan",
                    },
                    {
                      id: "queue",
                      label: "Q:2",
                      kind: "in_place",
                      tone: "info",
                      active: expandedCapsule === "queue",
                    },
                    {
                      id: "swarm",
                      label: "Side · 2",
                      kind: "workbench",
                      tone: "accent",
                      running: true,
                    },
                  ]}
                  onPress={(id) => {
                    if (id === "swarm") openWorkbenchTab("side");
                    else if (id === "plan" || id === "queue")
                      setExpandedCapsule((prev) => (prev === id ? null : id));
                  }}
                />
                {composerCard}
                <Surface
                  data-ui-mobile-bottom-dock={layout}
                  variant="subtle"
                  radius={isTablet ? "panel" : "control"}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                    p: "4px",
                    ...(isTablet
                      ? { width: "100%", maxWidth: "480px", mx: "auto" }
                      : { width: "100%" }),
                  }}
                >
                  {dockItems.map((item) => (
                    <ButtonBase
                      key={item.id}
                      aria-label={item.label}
                      onClick={item.onClick}
                      sx={{
                        flex: 1,
                        minHeight: `${String(UI_TOUCH_TARGET.frequent)}px`,
                        borderRadius: `${String(UI_RADIUS.inset)}px`,
                        bgcolor: item.active ? tokens.accent.softBg : "transparent",
                        border: `1px solid ${item.active ? tokens.accent.softBorder : "transparent"}`,
                        color: item.active ? tokens.accent.main : tokens.text.secondary,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: "2px",
                        fontSize: "0.66rem",
                        fontWeight: item.active ? 700 : 580,
                      }}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </ButtonBase>
                  ))}
                </Surface>
              </>
            )}
          </Box>
        </Box>
      </Box>
    );
  };

  const renderWorkbench = (docked = false) => (
    <Box
      sx={{
        flex: docked ? undefined : 1,
        width: docked ? (isTabletLandscape ? "390px" : "330px") : "100%",
        flexShrink: 0,
        minHeight: 0,
        display: "flex",
        borderLeft: docked ? `1px solid ${tokens.border.subtle}` : "none",
      }}
    >
      <MobileWorkbenchPane
        compact={isPhoneLandscape}
        docked={docked}
        wbTab={wbTab}
        onSelectTab={setWbTab}
        annotations={annotations}
        onAddAnnotation={(ann) => setAnnotations((prev) => [ann, ...prev])}
        showApproval={showApproval}
        approvalEpoch={approvalEpoch}
        onResolveApproval={() => setShowApproval(false)}
        onBackToAgent={() => setStage("center")}
        onOpenDeck={() => setActiveSheet("deck")}
        onOpenLauncher={() => setActiveSheet("launcher")}
        onSendToComposer={(text) => {
          setComposerText(text);
          if (!docked) setStage("center");
        }}
        onNotify={setToast}
      />
    </Box>
  );

  const navigatorNode = (docked: boolean) => (
    <MobileNavigatorPane
      docked={docked}
      isPhoneLandscape={isPhoneLandscape}
      rootKind={rootKind}
      drawerView={drawerView}
      onChangeDrawerView={setDrawerView}
      onSelectSession={() => {
        setRootKind("session");
        if (!docked) setStage("center");
      }}
      onSelectApproval={() => {
        setRootKind("session");
        setShowApproval(true);
        setApprovalEpoch((e) => e + 1);
        if (!docked) setStage("center");
      }}
      onSelectRootKind={(kind) => {
        setRootKind(kind);
        if (!docked) setStage("center");
      }}
      onCloseDrawer={() => setStage("center")}
      onNotify={setToast}
    />
  );

  return (
    <Box
      ref={ref}
      data-ui-mobile-layout={layout}
      sx={{
        height: "100vh",
        minHeight: "360px",
        display: "flex",
        flexDirection: "row",
        position: "relative",
        overflow: "hidden",
        bgcolor: tokens.surface.canvas,
      }}
    >
      {isTabletLandscape ? (
        <>
          {tabletNavOpen ? navigatorNode(true) : null}
          {renderCenterStage()}
          {tabletWorkbenchOpen ? renderWorkbench(true) : null}
        </>
      ) : isTabletPortrait && stage === "center" && tabletPortraitSplit ? (
        <>
          {renderCenterStage()}
          {renderWorkbench(true)}
        </>
      ) : stage === "drawer" ? (
        navigatorNode(false)
      ) : stage === "center" ? (
        renderCenterStage()
      ) : (
        renderWorkbench(false)
      )}

      <MobileBottomSheetHost
        activeSheet={activeSheet}
        isTablet={isTablet}
        pinnedSlot={pinnedSlot}
        runConfig={runConfig}
        onClose={() => setActiveSheet("none")}
        onOpenRunConfig={() => setActiveSheet("runconfig")}
        onSelectPin={(id) => {
          setPinnedSlot(id);
          setToast(`Pinned "${pinnedMeta[id].label}" to bottom dock`);
        }}
        onApplyRunConfig={(next) => {
          setRunConfig(next);
          setToast(`Applied Run Config: ${next.access} · ${next.model} · ${next.effort}`);
        }}
        onOpenWorkbenchTab={openWorkbenchTab}
        onOpenBrowser={() => {
          setRootKind("browser");
          setStage("center");
        }}
      />

      <PrototypeDevWidget
        desktop={false}
        transcriptCase={transcriptCase}
        onChangeTranscriptCase={(next) => {
          setTranscriptCase(next);
          setRootKind("session");
          setStage("center");
        }}
        providerId={providerId}
        onChangeProviderId={(next) => {
          setProviderId(next);
          setRootKind("session");
          setStage("center");
        }}
        emptyKind={emptyKind}
        onChangeEmptyKind={(next) => {
          setEmptyKind(next);
          setTranscriptCase("empty");
          setRootKind("session");
          setStage("center");
        }}
        showApproval={showApproval}
        onToggleApproval={() => {
          setApprovalEpoch((e) => e + 1);
          setShowApproval((v) => !v);
        }}
      />
    </Box>
  );
}

/** Story Bar arg edits remount the prototype from the new initial state. */
function MobileCockpitStory(props: MobileCockpitProps) {
  return (
    <MobileCockpitPrototype
      key={`${String(props.initialTopFloat)}|${props.initialStage ?? ""}`}
      {...props}
    />
  );
}

const meta = preview.meta({
  title: "Drafts/Mobile Cockpit v4 (Adaptive iPhone & iPad)",
  component: MobileCockpitStory,
  parameters: {
    layout: "fullscreen",
    appleDevice: {
      defaults: { device: "iphone18Pro", isRotated: false, appearance: "dark" },
    },
    review: {
      question: "Does one adaptive cockpit hold up across iPhone and iPad orientations?",
      bar: [
        { id: "bar", type: "Bar", children: ["stage", "topFloat"] },
        { id: "stage", type: "Segmented", label: "Stage", bind: "args.initialStage", priority: 1 },
        {
          id: "topFloat",
          type: "Toggle",
          label: "Floating top bar",
          bind: "args.initialTopFloat",
          priority: 2,
        },
      ],
    },
  },
  argTypes: {
    initialStage: { control: "inline-radio", options: ["drawer", "center", "workbench"] },
    initialTopFloat: { control: "boolean" },
  },
});

export const IPhonePortrait = meta.story({
  name: "iPhone 18 Pro · Portrait",
  args: { initialTopFloat: true, initialStage: "center" },
  parameters: {
    appleDevice: {
      defaults: { device: "iphone18Pro", isRotated: false, appearance: "dark" },
    },
  },
});

export const IPhoneLandscape = meta.story({
  name: "iPhone 18 Pro · Landscape",
  args: { initialTopFloat: false, initialStage: "center" },
  parameters: {
    appleDevice: {
      defaults: { device: "iphone18Pro", isRotated: true, appearance: "dark" },
    },
  },
});

export const IPadPortrait = meta.story({
  name: "iPad Pro 11 · Portrait (Bounded Measure)",
  args: { initialTopFloat: true, initialStage: "center" },
  parameters: {
    appleDevice: {
      defaults: { device: "ipadPro11", isRotated: false, appearance: "dark" },
    },
  },
});

export const IPadLandscape = meta.story({
  name: "iPad Pro 11 · Landscape (3-Zone Cockpit)",
  args: { initialTopFloat: true, initialStage: "center" },
  parameters: {
    appleDevice: {
      defaults: { device: "ipadPro11", isRotated: true, appearance: "dark" },
    },
  },
});

export const IPhoneCleanTop = meta.story({
  name: "iPhone 18 Pro · Clean Top (Zero Top Chrome)",
  args: { initialTopFloat: false, initialStage: "center" },
  parameters: {
    appleDevice: {
      defaults: { device: "iphone18Pro", isRotated: false, appearance: "dark" },
    },
  },
});
