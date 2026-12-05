import React, { useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  ArrowBackOutlined,
  CallSplitOutlined,
  ChevronRightOutlined,
  CodeOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  ExpandMoreOutlined,
  FolderOutlined,
  LanguageOutlined,
  PushPinOutlined,
  RestoreFromTrashOutlined,
  ScheduleOutlined,
  StorageOutlined,
  TuneOutlined,
} from "@mui/icons-material";
import {
  Action,
  Divider,
  LoadingMark,
  Overlay,
  Progress,
  Row,
  Stack,
  StatusBadge,
  StatusDot,
  Surface,
  Tag,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TOUCH_TARGET,
  useUiTokens,
} from "@cowboy/web/ui";
import {
  INITIAL_AUTOMATIONS,
  INITIAL_TRASH_ITEMS,
  INITIAL_WORKSPACES,
  QUOTA_ACCOUNT_FIXTURES,
  type TrashItemFixture,
  type WorkspaceGroup,
  type WorkspaceItem,
} from "./cockpitFixtures";
import type { SessionRunConfigState } from "./DesktopRunConfigModal";
import type { MobileWorkbenchTab } from "./MobileWorkbenchPane";

export type MobileRootKind = "session" | "draft" | "browser" | "automation";
export type MobileDrawerView = "workspaces" | "auto" | "trash";
export type MobilePinnedSlotId = "side" | "plan" | "diff" | "prod";

export function MobileNavigatorPane({
  docked,
  isPhoneLandscape,
  rootKind,
  drawerView,
  onChangeDrawerView,
  onSelectSession,
  onSelectApproval,
  onSelectRootKind,
  onCloseDrawer,
  onNotify,
}: {
  docked: boolean;
  isPhoneLandscape: boolean;
  rootKind: MobileRootKind;
  drawerView: MobileDrawerView;
  onChangeDrawerView: (v: MobileDrawerView) => void;
  onSelectSession: () => void;
  onSelectApproval: () => void;
  onSelectRootKind: (kind: MobileRootKind) => void;
  onCloseDrawer: () => void;
  onNotify: (msg: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const rowDensity = docked ? "comfortable" : "touch";
  const [workspaces, setWorkspaces] = useState<WorkspaceGroup[]>(() =>
    INITIAL_WORKSPACES.map((ws) => ({ ...ws, items: [...ws.items] })),
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [trash, setTrash] = useState<TrashItemFixture[]>([...INITIAL_TRASH_ITEMS]);

  const handleSelectWorkspaceItem = (item: WorkspaceItem) => {
    if (item.kind === "session") {
      if (item.id === "ws-auth") onSelectApproval();
      else onSelectSession();
    } else if (item.kind === "draft") {
      onSelectRootKind("draft");
    } else if (item.kind === "remote") {
      onSelectRootKind("browser");
    } else {
      onNotify(`Opened ${item.title} inside Workbench`);
      onSelectSession();
    }
  };

  return (
    <Box
      data-ui-mobile-navigator={docked ? "docked" : "stage"}
      sx={{
        flex: docked ? undefined : 1,
        width: docked ? "248px" : "100%",
        flexShrink: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        bgcolor: docked ? tokens.surface.subtle : tokens.surface.canvas,
        borderRight: docked ? `1px solid ${tokens.border.subtle}` : "none",
        pt: docked
          ? "12px"
          : isPhoneLandscape
            ? "10px"
            : "calc(var(--apple-safe-area-top, 16px) + 8px)",
        pl: docked ? 0 : "var(--apple-safe-area-left, 0px)",
        pr: docked ? 0 : "var(--apple-safe-area-right, 0px)",
      }}
    >
      <Box
        sx={{
          px: "12px",
          pb: "8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Text role="section">
            {drawerView === "workspaces"
              ? "Workspaces"
              : drawerView === "auto"
                ? "Automations"
                : "Trash"}
          </Text>
          <Text role="micro" tone="muted" as="div" truncate>
            {drawerView === "workspaces"
              ? "Sessions · Docs · Remote · DB per workspace"
              : drawerView === "auto"
                ? "Cross-workspace scheduler & triggers"
                : "Collapsed by default · restores to origin"}
          </Text>
        </Box>
        {drawerView !== "workspaces" ? (
          <Action
            variant="ghost"
            icon={<ArrowBackOutlined sx={{ fontSize: "0.9rem" }} />}
            onClick={() => onChangeDrawerView("workspaces")}
          >
            Back
          </Action>
        ) : !docked ? (
          <Action variant="ghost" onClick={onCloseDrawer}>
            Done
          </Action>
        ) : null}
      </Box>

      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          px: "8px",
          pb: "8px",
          display: "flex",
          flexDirection: "column",
          gap: "8px",
        }}
      >
        {drawerView === "workspaces"
          ? workspaces.map((ws) => {
              const isFolded = Boolean(collapsed[ws.id]);
              const liveCount = ws.items.filter((i) => i.running).length;
              return (
                <Box
                  key={ws.id}
                  data-ui-mobile-workspace={ws.id}
                  sx={{ display: "flex", flexDirection: "column", gap: "2px" }}
                >
                  <ButtonBase
                    onClick={() => setCollapsed((p) => ({ ...p, [ws.id]: !p[ws.id] }))}
                    sx={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      px: "6px",
                      minHeight: "30px",
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      color: tokens.text.secondary,
                    }}
                  >
                    <Stack direction="row" gap="xs" align="center">
                      {isFolded ? (
                        <ChevronRightOutlined sx={{ fontSize: "0.95rem" }} />
                      ) : (
                        <ExpandMoreOutlined sx={{ fontSize: "0.95rem" }} />
                      )}
                      <FolderOutlined sx={{ fontSize: "0.9rem", color: tokens.accent.main }} />
                      <Text role="caption" weight={680}>
                        {ws.name}
                      </Text>
                      <Text role="mono" tone="muted" sx={{ fontSize: "0.66rem" }}>
                        {String(ws.items.length)}
                      </Text>
                    </Stack>
                    {isFolded && liveCount > 0 ? (
                      <StatusBadge
                        label={`${String(liveCount)} live`}
                        tone="accent"
                        dot
                        size="xs"
                      />
                    ) : null}
                  </ButtonBase>
                  {!isFolded ? (
                    <Box sx={{ pl: "6px", display: "flex", flexDirection: "column", gap: "2px" }}>
                      {ws.items.map((item) => (
                        <Row
                          key={item.id}
                          density={rowDensity}
                          selected={
                            (item.id === "ws-main" && rootKind === "session") ||
                            (item.id === "doc-spec" && rootKind === "draft") ||
                            (item.id === "rem-husky" && rootKind === "browser")
                          }
                          leading={
                            item.kind === "session" ? (
                              item.running ? (
                                <LoadingMark tone="accent" size={13} />
                              ) : (
                                <StatusDot tone={item.tone ?? "neutral"} size={7} />
                              )
                            ) : item.kind === "draft" ? (
                              <DescriptionOutlined sx={{ fontSize: "0.95rem" }} />
                            ) : item.kind === "remote" ? (
                              <LanguageOutlined sx={{ fontSize: "0.95rem" }} />
                            ) : (
                              <StorageOutlined sx={{ fontSize: "0.95rem" }} />
                            )
                          }
                          title={item.title}
                          subtitle={item.subtitle}
                          trailing={
                            item.badge ? (
                              <StatusBadge label={item.badge} tone={item.tone} size="xs" />
                            ) : undefined
                          }
                          onClick={() => handleSelectWorkspaceItem(item)}
                        />
                      ))}
                    </Box>
                  ) : null}
                </Box>
              );
            })
          : drawerView === "auto"
            ? INITIAL_AUTOMATIONS.map((rule) => (
                <Row
                  key={rule.id}
                  density={rowDensity}
                  selected={rootKind === "automation"}
                  leading={<ScheduleOutlined sx={{ fontSize: "1rem" }} />}
                  title={rule.title}
                  subtitle={`${rule.workspaceName} · ${rule.schedule}`}
                  trailing={<StatusBadge label={rule.status} tone={rule.tone} size="xs" />}
                  onClick={() => onSelectRootKind("automation")}
                />
              ))
            : trash.map((item) => (
                <Row
                  key={item.id}
                  data-ui-mobile-trash-item={item.id}
                  density={rowDensity}
                  leading={<RestoreFromTrashOutlined sx={{ fontSize: "1rem" }} />}
                  title={item.title}
                  subtitle={`From ${item.originalWorkspaceName} · ${item.meta}`}
                  trailing={<StatusBadge label="Restore" tone="warning" size="xs" />}
                  onClick={() => {
                    setTrash((prev) => prev.filter((x) => x.id !== item.id));
                    setWorkspaces((prev) =>
                      prev.map((ws) =>
                        ws.id === item.originalWorkspaceId
                          ? {
                              ...ws,
                              items: [
                                ...ws.items,
                                {
                                  id: `restored-${item.id}`,
                                  kind: item.kind,
                                  title: item.title,
                                  subtitle: `Restored to ${ws.name}`,
                                  badge: "Restored",
                                  tone: "success",
                                },
                              ],
                            }
                          : ws,
                      ),
                    );
                    onNotify(`Restored "${item.title}" back to ${item.originalWorkspaceName}`);
                  }}
                />
              ))}
      </Box>

      {/* Bottom Fixed Global Utility Bar (Workspaces · Automations · Trash) */}
      <Box
        data-ui-mobile-utility-bar="true"
        sx={{
          px: "8px",
          pt: "6px",
          pb: docked ? "10px" : "calc(var(--apple-safe-area-bottom, 12px) + 6px)",
          borderTop: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          display: "flex",
          gap: "4px",
        }}
      >
        {(
          [
            [
              "workspaces",
              docked ? "Spaces" : "Workspaces",
              <FolderOutlined key="w" sx={{ fontSize: "0.95rem", flexShrink: 0 }} />,
            ],
            [
              "auto",
              `Auto ${String(INITIAL_AUTOMATIONS.length)}`,
              <ScheduleOutlined key="a" sx={{ fontSize: "0.95rem", flexShrink: 0 }} />,
            ],
            [
              "trash",
              `Trash ${String(trash.length)}`,
              <DeleteOutlineOutlined key="t" sx={{ fontSize: "0.95rem", flexShrink: 0 }} />,
            ],
          ] as const
        ).map(([id, label, icon]) => {
          const active = drawerView === id;
          return (
            <ButtonBase
              key={id}
              data-ui-mobile-utility-btn={id}
              onClick={() => onChangeDrawerView(id)}
              sx={{
                flex: 1,
                minWidth: 0,
                px: "4px",
                minHeight: `${String(UI_TOUCH_TARGET.frequent)}px`,
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: active ? tokens.accent.softBg : "transparent",
                border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
                color: active ? tokens.accent.main : tokens.text.secondary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "4px",
                fontSize: "0.68rem",
                fontWeight: active ? 700 : 540,
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              {icon}
              <span>{label}</span>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}

function MobileRunConfigSheet({
  savedConfig,
  onApply,
  onOpenFork,
  onClose,
}: {
  savedConfig: SessionRunConfigState;
  onApply: (next: SessionRunConfigState) => void;
  onOpenFork: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [draft, setDraft] = useState<SessionRunConfigState>(savedConfig);
  const [instantTools, setInstantTools] = useState([
    { id: "mcp", label: "Cowboy MCP", enabled: true },
    { id: "mem", label: "Matrix Memory", enabled: true },
    { id: "web", label: "Web Search", enabled: true },
  ]);

  const dirtyCount = (["access", "model", "effort", "fast", "suggestions"] as const).filter(
    (k) => draft[k] !== savedConfig[k],
  ).length;

  return (
    <Overlay
      intent="inspector"
      surface="mobile"
      title="Session Run Configuration"
      subtitle="Agent edits stage locally until Apply; Tools save immediately"
      footer={
        dirtyCount > 0 ? (
          <>
            <Action variant="ghost" density="touch" onClick={() => setDraft(savedConfig)}>
              Discard
            </Action>
            <Action
              variant="primary"
              density="touch"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
            >
              {`Apply (${String(dirtyCount)})`}
            </Action>
          </>
        ) : (
          <Action variant="primary" density="touch" fullWidth onClick={onClose}>
            Done
          </Action>
        )
      }
    >
      <Stack gap="sm" data-ui-mobile-run-config-sheet="true">
        <Text role="overline" tone="muted">
          Presets
        </Text>
        <Stack direction="row" gap="xs" wrap>
          <Tag
            label="Sol Max (Full)"
            selected={draft.model === "6.2 Sol" && draft.effort === "Max"}
            onClick={() =>
              setDraft((p) => ({
                ...p,
                access: "Full access",
                model: "6.2 Sol",
                effort: "Max",
                fast: "Fast off",
              }))
            }
          />
          <Tag
            label="Neon Fast"
            selected={draft.model === "Gemini 4 Neon" && draft.fast === "Fast on"}
            onClick={() =>
              setDraft((p) => ({
                ...p,
                access: "Accept edits",
                model: "Gemini 4 Neon",
                effort: "High",
                fast: "Fast on",
              }))
            }
          />
          <Tag
            label="Safe Plan"
            selected={draft.access === "Plan only"}
            onClick={() =>
              setDraft((p) => ({
                ...p,
                access: "Plan only",
                model: "Opus 4.6",
                effort: "High",
                fast: "Fast off",
              }))
            }
          />
        </Stack>

        <Divider />

        {(
          [
            {
              key: "access" as const,
              label: "Access",
              choices: ["Plan only", "Accept edits", "Full access"] as const,
            },
            {
              key: "model" as const,
              label: "Model",
              choices: ["6.2 Sol", "Gemini 4 Neon", "Opus 4.6", "Astra Max"] as const,
            },
            {
              key: "effort" as const,
              label: "Effort",
              choices: ["Low", "Medium", "High", "Max"] as const,
            },
            { key: "fast" as const, label: "Fast", choices: ["Fast off", "Fast on"] as const },
          ] as const
        ).map((field) => {
          const changed = draft[field.key] !== savedConfig[field.key];
          return (
            <Stack key={field.key} gap="xxs">
              <Stack direction="row" justify="space-between" align="center">
                <Text role="caption" weight={640}>
                  {field.label}
                </Text>
                {changed ? (
                  <Text role="micro" tone="warning">{`was ${savedConfig[field.key]}`}</Text>
                ) : null}
              </Stack>
              <Stack direction="row" gap="xxs" wrap>
                {field.choices.map((c) => {
                  const active = draft[field.key] === c;
                  return (
                    <ButtonBase
                      key={c}
                      data-mobile-config-choice={c}
                      onClick={() => setDraft((prev) => ({ ...prev, [field.key]: c }))}
                      sx={{
                        minHeight: "32px",
                        px: "10px",
                        borderRadius: `${String(UI_RADIUS.inset)}px`,
                        bgcolor: active ? tokens.accent.softBg : tokens.surface.subtle,
                        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
                        color: active ? tokens.accent.main : tokens.text.secondary,
                        fontFamily: field.key === "model" ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
                        fontSize: "0.74rem",
                        fontWeight: active ? 660 : 520,
                      }}
                    >
                      {c}
                    </ButtonBase>
                  );
                })}
              </Stack>
            </Stack>
          );
        })}

        <Divider />

        <Text role="overline" tone="muted">
          Tools (Instant Save)
        </Text>
        <Stack direction="row" gap="xs" wrap>
          {instantTools.map((t, idx) => (
            <Tag
              key={t.id}
              label={`${t.label} · ${t.enabled ? "On" : "Off"}`}
              selected={t.enabled}
              onClick={() =>
                setInstantTools((prev) =>
                  prev.map((x, i) => (i === idx ? { ...x, enabled: !x.enabled } : x)),
                )
              }
            />
          ))}
        </Stack>

        <Row
          density="touch"
          leading={<CallSplitOutlined sx={{ fontSize: "1rem", color: tokens.accent.main }} />}
          title="Replace or Fork Session"
          subtitle="Open isolated side thread with custom machine & carryover"
          onClick={() => {
            onOpenFork();
            onClose();
          }}
        />
      </Stack>
    </Overlay>
  );
}

export function MobileBottomSheetHost({
  activeSheet,
  isTablet,
  pinnedSlot,
  runConfig,
  onClose,
  onOpenRunConfig,
  onSelectPin,
  onApplyRunConfig,
  onOpenWorkbenchTab,
  onOpenBrowser,
}: {
  activeSheet: "none" | "tools" | "runconfig" | "quota" | "deck" | "launcher";
  isTablet: boolean;
  pinnedSlot: MobilePinnedSlotId;
  runConfig: SessionRunConfigState;
  onClose: () => void;
  onOpenRunConfig: () => void;
  onSelectPin: (id: MobilePinnedSlotId) => void;
  onApplyRunConfig: (next: SessionRunConfigState) => void;
  onOpenWorkbenchTab: (tab: MobileWorkbenchTab) => void;
  onOpenBrowser: () => void;
}): React.JSX.Element | null {
  const tokens = useUiTokens();
  if (activeSheet === "none") return null;

  const pinLabels: Record<MobilePinnedSlotId, string> = {
    side: "Side · 2",
    plan: "Plan",
    diff: "Diff",
    prod: "D1 prod",
  };

  return (
    <Box
      onClick={onClose}
      sx={{
        position: "absolute",
        inset: 0,
        bgcolor: tokens.surface.scrim,
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
        zIndex: 40,
      }}
    >
      <Box
        onClick={(e) => e.stopPropagation()}
        sx={{ width: "100%", maxWidth: isTablet ? "520px" : "100%" }}
      >
        {activeSheet === "tools" ? (
          <Overlay
            intent="picker"
            surface="mobile"
            title="Tools & Bottom Dock Pinning"
            subtitle="Launch a surface or choose which shortcut stays pinned in your bottom bar"
            footer={
              <Action variant="secondary" density="touch" fullWidth onClick={onClose}>
                Close
              </Action>
            }
          >
            <Stack gap="sm">
              <Text role="overline" tone="muted">
                Pin 3rd Bottom Dock Slot (ChatGPT-style)
              </Text>
              <Stack direction="row" gap="xs" wrap>
                {(["side", "plan", "diff", "prod"] as const).map((id) => (
                  <Tag
                    key={id}
                    label={pinLabels[id]}
                    leading={<PushPinOutlined sx={{ fontSize: "0.8rem" }} />}
                    selected={pinnedSlot === id}
                    onClick={() => onSelectPin(id)}
                  />
                ))}
              </Stack>
              <Row
                density="touch"
                leading={<TuneOutlined sx={{ fontSize: "1rem", color: tokens.accent.main }} />}
                title="Session Run Configuration"
                subtitle={`${runConfig.access} · ${runConfig.model} · ${runConfig.effort} · ${runConfig.fast}`}
                trailing={<StatusBadge label="Edit" tone="accent" size="xs" />}
                onClick={onOpenRunConfig}
              />
              <Row
                density="touch"
                leading={<DescriptionOutlined sx={{ fontSize: "1rem" }} />}
                title="Open Plan Review"
                subtitle="Lasso artifact + inline notes"
                onClick={() => {
                  onClose();
                  onOpenWorkbenchTab("plan");
                }}
              />
              <Row
                density="touch"
                leading={<CallSplitOutlined sx={{ fontSize: "1rem" }} />}
                title="Start Ephemeral Fork (BTW)"
                subtitle="Isolated side thread"
                onClick={() => {
                  onClose();
                  onOpenWorkbenchTab("side");
                }}
              />
              <Row
                density="touch"
                leading={<LanguageOutlined sx={{ fontSize: "1rem" }} />}
                title="OVH Remote Browser"
                subtitle="Account-isolated Chromium"
                onClick={() => {
                  onClose();
                  onOpenBrowser();
                }}
              />
            </Stack>
          </Overlay>
        ) : activeSheet === "quota" ? (
          <Overlay
            intent="inspector"
            surface="mobile"
            title="Account Quotas · Husky · Lark · Pika"
            subtitle="Always-visible telemetry from floating top pill (5h & Weekly windows)"
            footer={
              <Action variant="primary" density="touch" fullWidth onClick={onClose}>
                Done
              </Action>
            }
          >
            <Stack gap="sm">
              {QUOTA_ACCOUNT_FIXTURES.map((acc) => (
                <Surface key={acc.id} variant="subtle" radius="control" padding="sm">
                  <Stack gap="xs">
                    <Text role="caption" weight={660}>
                      {acc.accountName}
                    </Text>
                    {acc.groups ? (
                      acc.groups.map((g) => (
                        <Stack key={g.label} gap="xxs">
                          <Text role="micro" tone="muted">
                            {g.label}
                          </Text>
                          {g.windows.map((w) => (
                            <Progress
                              key={`${g.label}-${w.windowLabel}`}
                              label={`${w.windowLabel}${w.resetIn ? ` · ${w.resetIn}` : ""}`}
                              value={w.remaining}
                              tone={
                                w.remaining <= 10
                                  ? "error"
                                  : w.remaining <= 30
                                    ? "warning"
                                    : "success"
                              }
                              showPercent
                            />
                          ))}
                        </Stack>
                      ))
                    ) : acc.summary ? (
                      <Progress
                        label={`${acc.summary.windowLabel}${acc.summary.resetIn ? ` · ${acc.summary.resetIn}` : ""}`}
                        value={acc.summary.remaining}
                        tone={acc.summary.remaining <= 30 ? "warning" : "success"}
                        showPercent
                      />
                    ) : null}
                  </Stack>
                </Surface>
              ))}
            </Stack>
          </Overlay>
        ) : activeSheet === "runconfig" ? (
          <MobileRunConfigSheet
            savedConfig={runConfig}
            onApply={onApplyRunConfig}
            onOpenFork={() => onOpenWorkbenchTab("side")}
            onClose={onClose}
          />
        ) : activeSheet === "deck" ? (
          <Overlay
            intent="inspector"
            surface="mobile"
            title="Tab Deck · 3-Lane Governance"
            subtitle="Pinned · Live Agent Cursor · Open (MRU 12)"
            footer={
              <>
                <Action variant="ghost" density="touch" onClick={onClose}>
                  Clean up read
                </Action>
                <Action variant="primary" density="touch" onClick={onClose}>
                  Done
                </Action>
              </>
            }
          >
            <Stack gap="xs">
              <Row
                density="touch"
                leading={<DescriptionOutlined sx={{ fontSize: "1rem" }} />}
                title="Plan · decision.md"
                subtitle="Pinned · Lasso artifact"
                trailing={<StatusBadge label="Pinned" tone="accent" size="xs" />}
                onClick={() => {
                  onOpenWorkbenchTab("plan");
                  onClose();
                }}
              />
              <Row
                density="touch"
                leading={<CodeOutlined sx={{ fontSize: "1rem" }} />}
                title="Diff · MobileProductShell.tsx"
                subtitle="Live cursor · updates in place"
                trailing={<StatusBadge label="Live" tone="info" size="xs" />}
                onClick={() => {
                  onOpenWorkbenchTab("diff");
                  onClose();
                }}
              />
              <Row
                density="touch"
                leading={<StorageOutlined sx={{ fontSize: "1rem" }} />}
                title="D1 · prod & stg"
                subtitle="2 independent DB instances"
                trailing={<StatusBadge label="Open" tone="neutral" size="xs" />}
                onClick={() => {
                  onOpenWorkbenchTab("prod");
                  onClose();
                }}
              />
            </Stack>
          </Overlay>
        ) : (
          <Overlay
            intent="picker"
            surface="mobile"
            title="Add Workbench Tab"
            subtitle="Compose any built-in surface, signed plugin, or sandboxed app"
            footer={
              <Action variant="secondary" density="touch" fullWidth onClick={onClose}>
                Close
              </Action>
            }
          >
            <Stack gap="xs">
              <Row
                density="touch"
                leading={<DescriptionOutlined sx={{ fontSize: "1rem" }} />}
                title="Plan / Lasso Artifact Review"
                subtitle="Google Docs comments + v1↔v2 diff"
                onClick={() => {
                  onOpenWorkbenchTab("plan");
                  onClose();
                }}
              />
              <Row
                density="touch"
                leading={<CallSplitOutlined sx={{ fontSize: "1rem" }} />}
                title="New Ephemeral Side Thread (Fork)"
                subtitle="Isolated scratch thread"
                onClick={() => {
                  onOpenWorkbenchTab("side");
                  onClose();
                }}
              />
              <Row
                density="touch"
                leading={<StorageOutlined sx={{ fontSize: "1rem" }} />}
                title="New DB Explorer Tab"
                subtitle="Open additional environment instance"
                onClick={() => {
                  onOpenWorkbenchTab("stg");
                  onClose();
                }}
              />
              <Row
                density="touch"
                leading={<LanguageOutlined sx={{ fontSize: "1rem" }} />}
                title="Remote Browser · Husky"
                subtitle="Account-isolated OVH Chromium"
                onClick={() => {
                  onOpenBrowser();
                  onClose();
                }}
              />
            </Stack>
          </Overlay>
        )}
      </Box>
    </Box>
  );
}
