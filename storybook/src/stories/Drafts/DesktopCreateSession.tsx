import React, { useEffect, useMemo, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AccountCircleOutlined,
  AutoAwesomeOutlined,
  CreateNewFolderOutlined,
  DescriptionOutlined,
  DnsOutlined,
  FolderOutlined,
  LanguageOutlined,
  TuneOutlined,
  WorkspacesOutlined,
} from "@mui/icons-material";
import {
  Keycap,
  Overlay,
  StatusDot,
  Text,
  UI_RADIUS,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import { DEMO_PROVIDER_IDS, isDemoProvider, type DemoProviderId } from "../../fixtures/providerFacts";
import {
  SIDEBAR_ACCOUNTS,
  SIDEBAR_MACHINES,
  SIDEBAR_PROJECTS,
  defaultPresetId,
  providerName,
  providerPresets,
  type SidebarFolderDefaults,
  type SidebarMachineId,
} from "../../runtime/sidebarFlowFixtures";
import type { WorkspaceGroup } from "./cockpitFixtures";
import {
  folderPath,
  folderTreeOrder,
  resolveFolderDefaults,
  sourceLabel,
  type DefaultSource,
  type FolderParents,
} from "./desktopSidebarModel";
import {
  KeyFormRow,
  keyFormLegendItems,
  useKeyForm,
  type ChoiceOption,
  type FormButtonSpec,
  type FormRowSpec,
  type KeyHandlerRef,
} from "./desktopFormRows";

export type CreateKind = "session" | "draft" | "folder" | "browser";

export const CREATE_KINDS: readonly { id: CreateKind; title: string; key: string; digit: number; icon: React.JSX.Element }[] = [
  { id: "session", title: "Session", key: "S", digit: 1, icon: <AutoAwesomeOutlined /> },
  { id: "draft", title: "Draft", key: "D", digit: 2, icon: <DescriptionOutlined /> },
  { id: "folder", title: "Folder", key: "F", digit: 3, icon: <CreateNewFolderOutlined /> },
  { id: "browser", title: "Remote browser", key: "B", digit: 4, icon: <LanguageOutlined /> },
];

export type CreateResult =
  | {
      kind: "session";
      title: string;
      folderId: string;
      project: string;
      machine: SidebarMachineId;
      provider: DemoProviderId;
      preset: string;
      account: string;
    }
  | { kind: "draft"; title: string; folderId: string }
  | { kind: "folder"; title: string; parentId: string | undefined; project: string | undefined }
  | { kind: "browser"; title: string; folderId: string; machine: SidebarMachineId; account: string; url: string };

export interface DesktopCreateDialogProps {
  initialKind: CreateKind;
  folderId: string;
  folders: readonly WorkspaceGroup[];
  parents: FolderParents;
  folderDefaults: Readonly<Record<string, SidebarFolderDefaults>>;
  keyRef: KeyHandlerRef;
  onCreate: (result: CreateResult) => void;
  onClose: () => void;
}

const TOP_LEVEL = "__top__";

function accountForProvider(provider: DemoProviderId): string {
  return SIDEBAR_ACCOUNTS.find((a) => a.provider === provider)?.id ?? "";
}

function presetBelongs(provider: DemoProviderId, presetId: string): boolean {
  return providerPresets(provider).some((p) => p.id === presetId);
}

export function resolveCreateDefaults(
  folderId: string,
  parents: FolderParents,
  defaults: Readonly<Record<string, SidebarFolderDefaults>>,
) {
  return resolveFolderDefaults(
    folderId,
    parents,
    defaults,
    accountForProvider,
    defaultPresetId,
    presetBelongs,
  );
}

/**
 * Create (FOCUS.md "Create", L41): `1`–`4` pick the kind, the title field
 * opens in Insert, `Esc` leaves it for Normal; every other row is a choice
 * preselected from the folder's defaults chain (nearest folder → ancestors →
 * global) and shows where its value came from.
 */
export function DesktopCreateDialog({
  initialKind,
  folderId: initialFolder,
  folders,
  parents,
  folderDefaults,
  keyRef,
  onCreate,
  onClose,
}: DesktopCreateDialogProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [kind, setKind] = useState<CreateKind>(initialKind);
  const [title, setTitle] = useState("");
  const [folderId, setFolderId] = useState(initialFolder);
  const [chosen, setChosen] = useState<Partial<Record<string, string>>>({});
  const [url, setUrl] = useState("https://dash.cloudflare.com/");

  const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? id;
  const resolved = useMemo(
    () => resolveCreateDefaults(folderId === TOP_LEVEL ? "" : folderId, parents, folderDefaults),
    [folderId, parents, folderDefaults],
  );

  // Chosen values win; a provider change re-derives preset and account.
  const provider = (isDemoProvider(chosen.provider) ? chosen.provider : resolved.values.provider) as DemoProviderId;
  const providerChanged = chosen.provider !== undefined && chosen.provider !== resolved.values.provider;
  const preset =
    chosen.preset && presetBelongs(provider, chosen.preset)
      ? chosen.preset
      : providerChanged
        ? defaultPresetId(provider)
        : resolved.values.preset;
  const agentAccount =
    chosen.account && SIDEBAR_ACCOUNTS.some((a) => a.id === chosen.account && a.provider === provider)
      ? chosen.account
      : providerChanged
        ? accountForProvider(provider)
        : resolved.values.account;
  // L-12: a remote browser signs in with a browser-enabled profile of any
  // Provider; never fall back to a raw id that is not one.
  const browserAccounts = SIDEBAR_ACCOUNTS.filter((a) => a.browserEnabled);
  const browserAccount =
    [chosen.account, agentAccount].find((id) => browserAccounts.some((a) => a.id === id)) ??
    browserAccounts[0]?.id ??
    agentAccount;
  const account = kind === "browser" ? browserAccount : agentAccount;
  const project = chosen.project ?? resolved.values.project;
  const projectInfo = SIDEBAR_PROJECTS.find((p) => p.id === project);
  const machineRaw = (chosen.machine ?? resolved.values.machine) as SidebarMachineId;
  // Only a Session works in a project: the project clamps its machine; a
  // remote browser runs on any machine (L-12).
  const machine =
    kind === "session" && projectInfo && !projectInfo.machines.includes(machineRaw)
      ? projectInfo.machines[0]!
      : machineRaw;

  const src = (key: "project" | "machine" | "provider" | "preset" | "account"): DefaultSource => {
    if (chosen[key] !== undefined) return { kind: "chosen" };
    if ((key === "preset" || key === "account") && providerChanged)
      return { kind: "derived", reason: key === "preset" ? "Agent default" : "Agent's account" };
    return resolved.sources[key];
  };
  const srcText = (key: Parameters<typeof src>[0]) => sourceLabel(src(key), folderName);
  const srcTone = (key: Parameters<typeof src>[0]) => {
    const s = src(key);
    return s.kind === "folder" || s.kind === "chosen" ? ("accent" as const) : ("muted" as const);
  };

  const tree = folderTreeOrder(folders, parents);
  const folderOptions: ChoiceOption[] = [
    ...(kind === "folder"
      ? [{ value: TOP_LEVEL, label: "Top level", detail: "No parent folder", glyph: <WorkspacesOutlined /> }]
      : []),
    ...tree.map((n) => ({
      value: n.folder.id,
      label: n.folder.name,
      detail: `${String(n.folder.items.length)} ${n.folder.items.length === 1 ? "item" : "items"}`,
      glyph: <FolderOutlined />,
      depth: n.depth,
    })),
  ];
  const projectOptions: ChoiceOption[] = SIDEBAR_PROJECTS.map((p) => ({
    value: p.id,
    label: p.label,
    detail: `${p.machines.join(" · ")} — ${p.path}`,
    glyph: <WorkspacesOutlined />,
  }));
  const machineOptions: ChoiceOption[] = SIDEBAR_MACHINES.map((m) => {
    const hosts = !projectInfo || projectInfo.machines.includes(m.id);
    return {
      value: m.id,
      label: m.id,
      detail: hosts ? (m.online ? m.detail : `Offline — ${m.detail}`) : `${projectInfo?.label ?? "Project"} is not on ${m.id}`,
      glyph: <StatusDot tone={m.online ? "success" : "error"} size={7} />,
      disabled: !hosts,
    };
  });
  const providerOptions: ChoiceOption[] = DEMO_PROVIDER_IDS.map((p) => ({
    value: p,
    label: providerName(p),
    detail: SIDEBAR_ACCOUNTS.filter((a) => a.provider === p)
      .map((a) => a.name)
      .join(", "),
    glyph: <AutoAwesomeOutlined />,
  }));
  const presetOptions: ChoiceOption[] = providerPresets(provider).map((p) => ({
    value: p.id,
    label: p.name,
    detail: p.detail,
    glyph: <TuneOutlined />,
  }));
  const accountOptions: ChoiceOption[] = SIDEBAR_ACCOUNTS.filter((a) =>
    kind === "browser" ? a.browserEnabled : a.provider === provider,
  ).map((a) => ({
    value: a.id,
    label: a.name,
    detail: kind === "browser" ? `${providerName(a.provider)} browser profile` : `${a.plan} · ${providerName(a.provider)}`,
    glyph: <AccountCircleOutlined />,
  }));

  const titleRow: FormRowSpec = {
    kind: "text",
    id: "title",
    label: kind === "folder" ? "Name" : kind === "browser" ? "Name" : "Title",
    value: title,
    placeholder:
      kind === "session"
        ? "Untitled — named from the first prompt"
        : kind === "draft"
          ? "Untitled draft"
          : kind === "folder"
            ? "Folder name"
            : "Remote browser",
  };
  const folderRow: FormRowSpec = {
    kind: "choice",
    id: "folder",
    label: kind === "folder" ? "Inside" : "Folder",
    value: kind === "folder" && folderId === TOP_LEVEL ? TOP_LEVEL : folderId,
    options: folderOptions,
  };
  const rows: FormRowSpec[] =
    kind === "session"
      ? [
          titleRow,
          folderRow,
          { kind: "choice", id: "project", label: "Project", value: project, options: projectOptions, source: srcText("project"), sourceTone: srcTone("project") },
          { kind: "choice", id: "machine", label: "Files and commands on", value: machine, options: machineOptions, source: machine !== machineRaw ? "Where the project lives" : srcText("machine"), sourceTone: srcTone("machine") },
          { kind: "choice", id: "provider", label: "Agent", value: provider, options: providerOptions, source: srcText("provider"), sourceTone: srcTone("provider") },
          { kind: "choice", id: "preset", label: "Model and reasoning", value: preset, options: presetOptions, source: srcText("preset"), sourceTone: srcTone("preset") },
          { kind: "choice", id: "account", label: "Account", value: account, options: accountOptions, source: srcText("account"), sourceTone: srcTone("account") },
        ]
      : kind === "draft"
        ? [titleRow, folderRow]
        : kind === "folder"
          ? [
              titleRow,
              folderRow,
              {
                kind: "choice",
                id: "project",
                label: "Bind project",
                value: chosen.project ?? "__none__",
                options: [
                  { value: "__none__", label: "No binding", detail: "Inherit from the parent folder", glyph: <WorkspacesOutlined /> },
                  ...projectOptions,
                ],
              },
            ]
          : [
              titleRow,
              folderRow,
              { kind: "choice", id: "machine", label: "Runs on", value: machine, options: SIDEBAR_MACHINES.map((m) => ({ value: m.id, label: m.id, detail: m.online ? m.detail : `Offline — ${m.detail}`, glyph: <StatusDot tone={m.online ? "success" : "error"} size={7} /> })), source: srcText("machine"), sourceTone: srcTone("machine") },
              { kind: "choice", id: "account", label: "Signed-in profile", value: account, options: accountOptions, source: "Account browser profile" },
              { kind: "text", id: "url", label: "Start page", value: url, placeholder: "https://" },
            ];
  const buttons: FormButtonSpec[] = [
    { id: "create", label: `Create ${CREATE_KINDS.find((c) => c.id === kind)?.title.toLowerCase() ?? ""}`, keys: "⌘↵", primary: true },
  ];

  const submit = () => {
    const fid = folderId === TOP_LEVEL ? (tree[0]?.folder.id ?? "") : folderId;
    if (kind === "session")
      onCreate({ kind, title: title.trim(), folderId: fid, project, machine, provider, preset, account });
    else if (kind === "draft") onCreate({ kind, title: title.trim(), folderId: fid });
    else if (kind === "folder")
      onCreate({
        kind,
        title: title.trim() || "New folder",
        parentId: folderId === TOP_LEVEL ? undefined : folderId,
        project: chosen.project && chosen.project !== "__none__" ? chosen.project : undefined,
      });
    else onCreate({ kind, title: title.trim(), folderId: fid, machine, account, url });
  };

  /** L-12: "Top level" exists only for a folder; other kinds fall back to a real folder. */
  const changeKind = (next: CreateKind) => {
    setKind(next);
    if (next !== "folder" && folderId === TOP_LEVEL) {
      const fallback = initialFolder !== TOP_LEVEL && initialFolder ? initialFolder : (tree[0]?.folder.id ?? "");
      setFolderId(fallback);
    }
  };
  const stepKind = (dir: -1 | 1) => {
    const idx = CREATE_KINDS.findIndex((c) => c.id === kind);
    const next = CREATE_KINDS[(idx + dir + CREATE_KINDS.length) % CREATE_KINDS.length];
    if (next) changeKind(next.id);
  };

  const form = useKeyForm({
    rows,
    buttons,
    hasTabRow: true,
    initialEditing: "title",
    onText: (id, v) => (id === "url" ? setUrl(v) : setTitle(v)),
    onChoice: (id, v) => {
      if (id === "folder") {
        setFolderId(v);
        // A new folder re-resolves every value the user has not changed here.
        return;
      }
      setChosen((prev) => {
        const next = { ...prev, [id]: v };
        if (id === "provider") {
          delete next.preset;
          delete next.account;
        }
        return next;
      });
    },
    onButton: (id) => (id === "create" ? submit() : onClose()),
    onSubmit: submit,
    onClose,
    onTabStep: stepKind,
    onTabDigit: (d) => {
      const k = CREATE_KINDS.find((c) => c.digit === d);
      if (k) changeKind(k.id);
    },
  });
  // L-12: switching kind changes the row count; the cursor stays on a real row.
  const lastCursor = rows.length + buttons.length - 1;
  useEffect(() => {
    form.setState((prev) =>
      prev.cursor > lastCursor ? { ...prev, cursor: lastCursor, picker: null, editing: null } : prev,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCursor]);
  keyRef.current = form.handleKey;
  useEffect(() => () => {
    keyRef.current = null;
  }, [keyRef]);

  const kindInfo = CREATE_KINDS.find((c) => c.id === kind)!;
  const where = folderId === TOP_LEVEL ? "top level" : folderPath(folderId, folders, parents);
  const summary =
    kind === "session"
      ? `${providerName(provider)} · ${providerPresets(provider).find((p) => p.id === preset)?.name ?? preset} as ${SIDEBAR_ACCOUNTS.find((a) => a.id === account)?.name ?? account} · files on ${machine} in ${projectInfo?.label ?? project}. Applies to this new session only — existing sessions keep their settings.`
      : kind === "draft"
        ? "A Markdown draft — no agent, opens full-stage"
        : kind === "folder"
          ? "New sessions inside inherit this folder's defaults"
          : `Isolated Chromium on ${machine} · ${SIDEBAR_ACCOUNTS.find((a) => a.id === account)?.name ?? ""} profile`;

  return (
    <Overlay
      intent="form"
      size="wide"
      title={`New ${kindInfo.title.toLowerCase()}`}
      subtitle={`in ${where}`}
      onClose={onClose}
      bodyPadding={false}
      shortcuts={keyFormLegendItems(form, [{ keys: "1–4", label: "kind" }])}
      footer={
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8) }}>
          {buttons.map((b, i) => {
            const cursor = form.state.cursor === rows.length + i;
            return (
              <ButtonBase
                key={b.id}
                onClick={() => (b.id === "create" ? submit() : onClose())}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(6),
                  height: uiSize(28),
                  px: uiSize(10),
                  flexShrink: 0,
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  fontSize: "inherit",
                  fontWeight: 640,
                  color: b.primary ? tokens.accent.contrastText : tokens.text.primary,
                  bgcolor: b.primary ? tokens.accent.main : tokens.surface.panel,
                  border: `1px solid ${b.primary ? tokens.accent.main : tokens.border.strong}`,
                  boxShadow: cursor ? `0 0 0 2px ${tokens.accent.focusHalo}` : "none",
                }}
              >
                <Text role="caption" weight={640} sx={{ color: "inherit" }}>
                  {b.label}
                </Text>
                <Keycap
                  keys={b.keys}
                  size="xs"
                  surface={b.primary ? "onSolid" : "default"}
                  state={b.id === "cancel" && form.state.editing ? "inactive" : "available"}
                />
              </ButtonBase>
            );
          })}
        </Box>
      }
      sx={{ minWidth: uiSize(520) }}
    >
      <Box data-ui-create-dialog={kind} sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflowY: "auto" }}>
        {/* Kind tabs: digits light in Normal; `[`/`]` step. */}
        <Box
          role="tablist"
          data-ui-cursor={form.state.cursor === -1 ? "true" : undefined}
          sx={{
            display: "flex",
            gap: uiSize(4),
            px: uiSize(14),
            pt: uiSize(2),
            pb: uiSize(8),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            flexWrap: "wrap",
          }}
        >
          {CREATE_KINDS.map((c) => {
            const active = c.id === kind;
            return (
              <ButtonBase
                key={c.id}
                role="tab"
                aria-selected={active}
                onClick={() => changeKind(c.id)}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(6),
                  height: uiSize(28),
                  px: uiSize(8),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  color: active ? tokens.text.primary : tokens.text.secondary,
                  bgcolor: active ? tokens.accent.softBg : "transparent",
                  boxShadow:
                    form.state.cursor === -1 && active ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                  "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
                  "& svg": { fontSize: uiSize(13.5), color: active ? tokens.accent.main : "inherit" },
                }}
              >
                {c.icon}
                <Text role="caption" weight={active ? 660 : 540} sx={{ color: "inherit", whiteSpace: "nowrap" }}>
                  {c.title}
                </Text>
                <Keycap keys={String(c.digit)} size="xs" state={form.state.editing ? "inactive" : "active"} />
              </ButtonBase>
            );
          })}
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px", px: uiSize(6), py: uiSize(8) }}>
          {rows.map((row, i) => (
            <KeyFormRow key={`${kind}:${row.id}`} row={row} index={i} form={form} />
          ))}
        </Box>
        <Box
          sx={{
            mx: uiSize(14),
            mb: uiSize(12),
            px: uiSize(10),
            py: uiSize(8),
            display: "flex",
            alignItems: "flex-start",
            gap: uiSize(8),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: tokens.surface.subtle,
            border: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <Box sx={{ color: tokens.accent.main, display: "inline-flex", pt: "1px", "& svg": { fontSize: uiSize(13.5) } }}>
            {kind === "session" ? <DnsOutlined /> : kindInfo.icon}
          </Box>
          <Text role="caption" tone="secondary" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
            {summary}
          </Text>
        </Box>
      </Box>
    </Overlay>
  );
}
