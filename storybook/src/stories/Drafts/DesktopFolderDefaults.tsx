import React, { useEffect, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AccountCircleOutlined,
  AutoAwesomeOutlined,
  CodeOutlined,
  FolderOutlined,
  TuneOutlined,
  UndoOutlined,
  WorkspacesOutlined,
} from "@mui/icons-material";
import { Keycap, Overlay, StatusDot, Text, UI_RADIUS, uiSize, useUiTokens } from "@cowboy/web/ui";
import { DEMO_PROVIDER_IDS, isDemoProvider, type DemoProviderId } from "../../fixtures/providerFacts";
import {
  SIDEBAR_ACCOUNTS,
  SIDEBAR_FOLDER_DEFAULT_LABELS,
  SIDEBAR_MACHINES,
  SIDEBAR_PROJECTS,
  providerName,
  providerPresets,
  type SidebarFolderDefaultKey,
  type SidebarFolderDefaults,
} from "../../runtime/sidebarFlowFixtures";
import type { WorkspaceGroup } from "./cockpitFixtures";
import { resolveCreateDefaults } from "./DesktopCreateSession";
import { folderPath, sourceLabel, type FolderParents } from "./desktopSidebarModel";
import {
  KeyFormRow,
  keyFormLegendItems,
  useKeyForm,
  type ChoiceOption,
  type FormButtonSpec,
  type FormRowSpec,
  type KeyHandlerRef,
} from "./desktopFormRows";

/** Sentinel value for "not set here — inherit". */
const INHERIT = "__inherit__";

const ORDER: readonly SidebarFolderDefaultKey[] = [
  "project",
  "machine",
  "provider",
  "preset",
  "account",
  "language_servers",
];

export interface DesktopFolderDefaultsProps {
  folderId: string;
  folders: readonly WorkspaceGroup[];
  parents: FolderParents;
  defaults: Readonly<Record<string, SidebarFolderDefaults>>;
  keyRef: KeyHandlerRef;
  onSave: (folderId: string, next: SidebarFolderDefaults) => void;
  onClose: () => void;
}

/**
 * Folder defaults and project binding (production `FolderDefaultsEditor`):
 * each row is set on this folder or inherited (nearest ancestor, then the
 * global default) and says which. `H/L` cycle — the first choice is always
 * "Inherit" — `U` resets a row to inherit, `⌘↵` saves.
 */
export function DesktopFolderDefaults({
  folderId,
  folders,
  parents,
  defaults,
  keyRef,
  onSave,
  onClose,
}: DesktopFolderDefaultsProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [draft, setDraft] = useState<SidebarFolderDefaults>(() => ({ ...defaults[folderId] }));
  const folderName = (id: string) => folders.find((f) => f.id === id)?.name ?? id;
  const parentId = parents[folderId];

  // What this folder inherits: resolve the parent chain without this folder's own values.
  const inherited = resolveCreateDefaults(parentId ?? "", parents, defaults);
  const effective = resolveCreateDefaults(folderId, parents, { ...defaults, [folderId]: draft });
  const provider = (isDemoProvider(draft.provider) ? draft.provider : inherited.values.provider) as DemoProviderId;

  // Resolved from the parent, a value the parent sets is inherited from it here.
  const inheritedFrom = (key: SidebarFolderDefaultKey): string => {
    // An inherited preset/account that does not fit this folder's Agent falls back to the Agent's own.
    if (draft[key] === undefined && effective.sources[key].kind === "derived")
      return sourceLabel(effective.sources[key], folderName);
    const src = inherited.sources[key];
    return sourceLabel(src.kind === "folder" ? { kind: "inherited", folderId: src.folderId } : src, folderName);
  };
  const inheritOption = (key: SidebarFolderDefaultKey, show: string): ChoiceOption => ({
    value: INHERIT,
    label: `Inherit · ${show}`,
    glyph: <UndoOutlined />,
  });
  const showValue = (key: SidebarFolderDefaultKey, v: string): string => {
    if (key === "project") return SIDEBAR_PROJECTS.find((p) => p.id === v)?.label ?? v;
    if (key === "provider") return isDemoProvider(v) ? providerName(v) : v;
    if (key === "preset")
      return DEMO_PROVIDER_IDS.flatMap((p) => providerPresets(p)).find((p) => p.id === v)?.name ?? v;
    if (key === "account") return SIDEBAR_ACCOUNTS.find((a) => a.id === v)?.name ?? v;
    if (key === "language_servers") return v === "off" ? "Off" : "On";
    return v;
  };

  const optionsFor = (key: SidebarFolderDefaultKey): ChoiceOption[] => {
    const own: ChoiceOption[] =
      key === "project"
        ? SIDEBAR_PROJECTS.map((p) => ({ value: p.id, label: p.label, detail: p.path, glyph: <WorkspacesOutlined /> }))
        : key === "machine"
          ? SIDEBAR_MACHINES.map((m) => ({
              value: m.id,
              label: m.id,
              detail: m.online ? m.detail : `Offline — ${m.detail}`,
              glyph: <StatusDot tone={m.online ? "success" : "error"} size={7} />,
            }))
          : key === "provider"
            ? DEMO_PROVIDER_IDS.map((p) => ({ value: p, label: providerName(p), glyph: <AutoAwesomeOutlined /> }))
            : key === "preset"
              ? providerPresets(provider).map((p) => ({ value: p.id, label: p.name, detail: p.detail, glyph: <TuneOutlined /> }))
              : key === "account"
                ? SIDEBAR_ACCOUNTS.filter((a) => a.provider === provider).map((a) => ({
                    value: a.id,
                    label: a.name,
                    detail: `${a.plan} · ${providerName(a.provider)}`,
                    glyph: <AccountCircleOutlined />,
                  }))
                : [
                    { value: "on", label: "On", detail: "Review runs the worktree's configured language servers", glyph: <CodeOutlined /> },
                    { value: "off", label: "Off", detail: "Files and Git only; no project code runs", glyph: <CodeOutlined /> },
                  ];
    const shown = effective.sources[key].kind === "derived" ? effective.values[key] : inherited.values[key];
    return [inheritOption(key, showValue(key, shown)), ...own];
  };

  const rows: FormRowSpec[] = ORDER.map((key) => {
    const own = draft[key];
    return {
      kind: "choice",
      id: key,
      label: SIDEBAR_FOLDER_DEFAULT_LABELS[key],
      value: own ?? INHERIT,
      options: optionsFor(key),
      source: own !== undefined ? "This folder" : inheritedFrom(key),
      sourceTone: own !== undefined ? "accent" : "muted",
      resettable: own !== undefined,
    };
  });
  const buttons: FormButtonSpec[] = [
    { id: "save", label: "Save defaults", keys: "⌘↵", primary: true },
  ];
  const setKey = (key: string, value: string | undefined) =>
    setDraft((prev) => {
      const next: Record<string, string | undefined> = { ...prev, [key]: value === INHERIT ? undefined : value };
      if (key === "provider") {
        // A different agent invalidates a preset or account set here.
        next.preset = undefined;
        next.account = undefined;
      }
      return next as SidebarFolderDefaults;
    });

  const form = useKeyForm({
    rows,
    buttons,
    onText: () => undefined,
    onChoice: setKey,
    onReset: (id) => setKey(id, INHERIT),
    onButton: (id) => (id === "save" ? onSave(folderId, draft) : onClose()),
    onSubmit: () => onSave(folderId, draft),
    onClose,
  });
  keyRef.current = form.handleKey;
  useEffect(() => () => {
    keyRef.current = null;
  }, [keyRef]);

  const ev = effective.values;
  const evProvider = ev.provider as DemoProviderId;
  return (
    <Overlay
      intent="form"
      size="wide"
      title="Folder defaults"
      subtitle={folderPath(folderId, folders, parents)}
      onClose={onClose}
      bodyPadding={false}
      shortcuts={keyFormLegendItems(form, [{ keys: "U", label: "inherit" }])}
      footer={
        <Box sx={{ display: "flex", gap: uiSize(8) }}>
          {buttons.map((b, i) => (
            <ButtonBase
              key={b.id}
              onClick={() => (b.id === "save" ? onSave(folderId, draft) : onClose())}
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: uiSize(6),
                height: uiSize(28),
                px: uiSize(10),
                borderRadius: `${String(UI_RADIUS.control)}px`,
                color: b.primary ? tokens.accent.contrastText : tokens.text.primary,
                bgcolor: b.primary ? tokens.accent.main : tokens.surface.panel,
                border: `1px solid ${b.primary ? tokens.accent.main : tokens.border.strong}`,
                boxShadow: form.state.cursor === rows.length + i ? `0 0 0 2px ${tokens.accent.focusHalo}` : "none",
              }}
            >
              <Text role="caption" weight={640} sx={{ color: "inherit", whiteSpace: "nowrap" }}>
                {b.label}
              </Text>
              <Keycap keys={b.keys} size="xs" surface={b.primary ? "onSolid" : "default"} />
            </ButtonBase>
          ))}
        </Box>
      }
      sx={{ minWidth: uiSize(520) }}
    >
      <Box data-ui-folder-defaults={folderId} sx={{ display: "flex", flexDirection: "column", minHeight: 0, overflowY: "auto" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), px: uiSize(14), pt: uiSize(6), pb: uiSize(8), color: tokens.text.muted }}>
          <FolderOutlined sx={{ fontSize: uiSize(13.5), color: tokens.accent.main }} />
          <Text role="micro" tone="muted" sx={{ minWidth: 0 }}>
            {parentId
              ? `Unset rows inherit from ${folderName(parentId)}, then the global default. Subfolders inherit from here.`
              : "Unset rows use the global default. Subfolders inherit from here."}
          </Text>
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px", px: uiSize(6), pb: uiSize(8) }}>
          {rows.map((row, i) => (
            <KeyFormRow key={row.id} row={row} index={i} form={form} labelWidth={190} />
          ))}
        </Box>
        <Box
          sx={{
            mx: uiSize(14),
            mb: uiSize(12),
            px: uiSize(10),
            py: uiSize(8),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: tokens.surface.subtle,
            border: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <Text role="micro" tone="muted" as="div">
            Applies to new sessions — existing sessions here keep their Agent, model and account
          </Text>
          <Text role="caption" weight={600} sx={{ overflowWrap: "anywhere" }} as="div">
            {`${providerName(evProvider)} · ${providerPresets(evProvider).find((p) => p.id === ev.preset)?.name ?? ev.preset} as ${SIDEBAR_ACCOUNTS.find((a) => a.id === ev.account)?.name ?? ev.account} · files on ${ev.machine} in ${SIDEBAR_PROJECTS.find((p) => p.id === ev.project)?.label ?? ev.project}`}
          </Text>
        </Box>
      </Box>
    </Overlay>
  );
}
