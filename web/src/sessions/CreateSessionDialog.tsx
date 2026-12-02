import { DetentSheet } from "@cowboy/app-shell";
import {
  Alert,
  Box,
  Button,
  MenuItem,
  Stack,
  TextField,
  Typography,
  useTheme,
} from "@mui/material";
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AiInstallationPicker, installationCapacity } from "../AiInstallationPicker";
import { createDefaultsChanges, createDefaultsSummary } from "../createDefaultsSummary";
import {
  type CreateVariant,
  CreateVariantPicker,
  DraftCreationDirectory,
} from "../CreateVariantPicker";
import { desktopKeyIntent, installNativeCompositionTracker } from "../desktop/commands/keyIntent";
import { isModalTextField } from "../desktop/commands/modalNavigation";
import { DesktopModalKeyHint } from "../desktop/DesktopModalKeyHint";
import { isInputVimNormal, subscribeInputVimMode } from "../desktop/vim/inputVim";
import { defaultDraftTitle } from "../documents/defaultDraftTitle";
import { openDrafts } from "../documents/navigation";
import { draftRepository } from "../documents/store";
import { FolderCreationDefaults } from "../FolderCreationDefaults";
import {
  FOLDER_DEFAULT_FIELDS,
  type FolderDefaultKey,
  type FolderDefaults,
  resolveFolderDefaults,
} from "../folderDefaults";
import { folderSessionHints } from "../folderSessionHints";
import { isImeKeyEvent } from "../imeKey";
import { Kbd, useConfirmEnter } from "../Kbd";
import { useKeyboardOpen } from "../keyboardInset";
import { MobileDecisionActions } from "../MobileDecisionActions";
import { useNavbarAtBottom } from "../navbarSettings";
import { resolveCreateSessionPreset } from "../newSessionPreset";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import type { SessionMeta } from "../protocol";
import { useProviderCatalog } from "../providerCatalog";
import { SessionContextPicker } from "../SessionContextPicker";
import { sessionDirectoryChoices } from "../sessionDirectoryChoices";
import { normalizeSessionFolderName, sessionFolderById } from "../sessionFolders";
import { announceSessionFolderCreated } from "../SessionFolderUi";
import { SessionPresetPicker } from "../SessionPresetPicker";
import { SessionSubscription, useSessionSubscription } from "../SessionSubscription";
import { ConfirmSheet, Sheet } from "../Sheet";
import { useSheetKeyboardDiagnostics } from "../sheetKeyboardDiagnostics";
import {
  createSessionFolder,
  markSessionHydrated,
  renameSession,
  setSessionFolderDefaults,
  useStoreSelector,
} from "../store";
import { useSurfaceProfile } from "../surface/SurfaceProfile";
import { useProjectPlacement } from "../useProjectPlacement";
import { newUuid } from "../uuid";
import { WorkspacePicker } from "../WorkspacePicker";

import { postCreateSession, type WorkspaceChoice, type WorkspaceWorkItem } from "./createSessionSubmit";
export type { WorkspaceChoice, WorkspaceWorkItem };

export const NO_SESSIONS: readonly SessionMeta[] = [];

export function CreateDialog({
    open,
    onClose,
    onCreated,
    initialFolder = null,
    initialVariant = "session",
    folderOnly = false,
    onFolderCreated,
    onDraftCreated,
}: {
    open: boolean;
    onClose: () => void;
    /** Called with a local projection so the UI can focus it before the WS list catches up. */
    onCreated: (session: SessionMeta, folder: string | null) => void;
    initialFolder?: string | null;
    initialVariant?: CreateVariant;
    /** Folder-tree shortcuts keep one focused task; Create still offers all types. */
    folderOnly?: boolean;
    onFolderCreated?: (id: string, parent: string | null) => void;
    onDraftCreated?: (id: string) => void;
}): React.JSX.Element {
    const keyboardOpen = useKeyboardOpen();
    const [variant, setVariant] = useState<CreateVariant>(folderOnly ? "folder" : initialVariant);
    const [draftTitle, setDraftTitle] = useState("");
    const selectDraftTitleOnFocus = useRef(true);
    const creatingRef = useRef(false);
    // One key per opened sheet: a repeated submit of the same Create names the
    // same session to the daemon instead of creating a second one.
    const createKeyRef = useRef("");
    const machines = useStoreSelector((snapshot) => snapshot.machines);
    const sessionDirectories = useStoreSelector((snapshot) => snapshot.sessionFolders);
    const [directory, setDirectory] = useState(initialFolder ?? "");
    const directoryDefaults = resolveFolderDefaults(sessionDirectories, directory || null);
    // The sheet stays mounted: a closed one must not re-render on session frames.
    const allSessions = useStoreSelector((snapshot) => open ? snapshot.sessions : NO_SESSIONS);
    // Fields the directory leaves unset follow its most recent session, so a
    // directory used for one project needs no configuration to stay consistent.
    const sessionHints = useMemo(
        () => folderSessionHints(allSessions, sessionDirectories, directory || null),
        [allSessions, sessionDirectories, directory],
    );
    const placement = useProjectPlacement(open && !folderOnly, machines, directoryDefaults.values, sessionHints);
    const [presetOverride, setPresetOverride] = useState<string | undefined>();
    const fullInstallation = placement.installations.find((installation) => installation.full);
    const machineId = placement.machineId;
    const cwd = placement.project?.projectId ?? "";
    const provider = placement.installation?.provider ?? "";
    const subscription = useSessionSubscription(
        open && variant === "session",
        provider,
        sessionHints?.provider === provider ? sessionHints.account : undefined,
    );
    const desktop = useSurfaceProfile().kind === "desktop";
    // Desktop keyboard layer (FOCUS.md "Modals"): a text field is Insert,
    // everything else is Normal, where the shared modal grammar runs (digits
    // and H/L pick the type, J/K move, I edits). Drives the visible slots.
    const [focusZone, setFocusZone] = useState<"tabs" | "text" | "other">("text");
    // Session and Folder share one Sessions-tree location: both place an
    // item in the same tree, so switching between them keeps the choice.
    const directoryChoices = useMemo(() => sessionDirectoryChoices(sessionDirectories, true), [sessionDirectories]);
    const [folderName, setFolderName] = useState("");
    const [folderDefaults, setFolderDefaults] = useState<FolderDefaults>({});
    const [folderDefaultsExpanded, setFolderDefaultsExpanded] = useState(false);
    const [folderDefaultField, setFolderDefaultField] = useState<FolderDefaultKey | null>(null);
    const editingFolderDefault = variant === "folder" && folderDefaultField !== null;
    const folderEffective = { ...directoryDefaults.values, ...folderDefaults };
    const folderPresetMismatch = Boolean(folderEffective.preset && !folderEffective.preset.startsWith(`${folderEffective.provider ?? "claude-code"}/`));
    const { catalog: folderCatalog, error: folderCatalogError } = useProviderCatalog(open && variant === "folder");
    // Cancel, Esc, backdrop and swipe-down ask before throwing away input.
    // Captured at open, so the generated default titles do not count as edits.
    const openedDefaults = useRef({ title: "", draftTitle: "" });
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const requestClose = (): void => {
        if (!formDirty()) { onClose(); return; }
        // Open after the initiating Escape finishes bubbling, or the new
        // confirmation's own escape listener would close it at once.
        globalThis.requestAnimationFrame(() => setConfirmDiscard(true));
    };
    const discardAndClose = (): void => { setConfirmDiscard(false); onClose(); };
    const closeLevel = (): void => { if (editingFolderDefault) setFolderDefaultField(null); else requestClose(); };
    const [workItemId, setWorkItemId] = useState("");
    const [contextSources, setContextSources] = useState<string[]>([]);
    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState("");
    const selectedWorkspace: WorkspaceChoice | undefined = placement.project ? {
        value: placement.project.projectId,
        label: placement.project.name,
        help: machines.find((m) => m.id === machineId)?.workspaces.find((w) => w.id === cwd)?.canonical_path ?? "",
        active_work_items: [],
    } : undefined;
    const selectedProviderEntry = placement.installation?.entry;
    const presetState = resolveCreateSessionPreset(provider, selectedProviderEntry?.manifest.configuration.presets ?? [], directoryDefaults.values, placement.installationChosen, presetOverride);
    const selectedInstalledProvider = placement.installation?.installed;
    const { inherited: inheritedPreset, override: effectivePresetOverride, selected: selectedPreset, available: presetAvailable } = presetState;
    const providerAvailable = (candidate: string): boolean => Boolean(candidate && placement.ready && candidate === provider);
    const selectedWorkItem = selectedWorkspace?.active_work_items.find((item) => item.id === workItemId);
    // Editable session title. Empty on Create → renameSession no-ops → the
    // daemon's default + first-prompt auto-title apply. RESET to a fresh default
    // on every open (below): the sheet stays mounted, so this state would
    // otherwise survive and show the last-typed value.
    const [title, setTitle] = useState<string>("");
    const titleRef = useRef<HTMLInputElement>(null);
    const createPaperRef = useRef<HTMLDivElement>(null);
    const titleFocusTimer = useRef<ReturnType<typeof globalThis.setTimeout> | undefined>(undefined);
    // Session count, captured in a ref so its default name is computed at open
    // time WITHOUT a session arriving mid-edit clobbering what you're typing.
    const sessionCount = useStoreSelector((snapshot) => snapshot.sessions.length);
    const sessionCountRef = useRef(sessionCount);
    sessionCountRef.current = sessionCount;
    // A fresh Create selects its default title for immediate replacement.
    // Touch transfers the opener's in-gesture keyboard claim after mounting.
    useEffect(() => {
        if (!open) return undefined;
        installNativeCompositionTracker();
        setFocusZone("text");
        setVariant(folderOnly ? "folder" : initialVariant);
        const initialDraftTitle = defaultDraftTitle();
        const initialTitle = `New session ${sessionCountRef.current + 1}`;
        openedDefaults.current = { title: initialTitle, draftTitle: initialDraftTitle };
        setConfirmDiscard(false);
        setDraftTitle(initialDraftTitle);
        selectDraftTitleOnFocus.current = true;
        creatingRef.current = false;
        createKeyRef.current = newUuid();
        setTitle(initialTitle);
        setDirectory(initialFolder ?? "");
        setPresetOverride(undefined);
        setFolderName("");
        setFolderDefaults({});
        setFolderDefaultsExpanded(false);
        setFolderDefaultField(null);
        setWorkItemId("");
        setContextSources([]);
        setCreating(false);
        setCreateError("");
        const unsubscribeVim = subscribeInputVimMode(() => {
            const active = document.activeElement;
            if (!(active instanceof Element) || !active.closest("[role='dialog']")) return;
            setFocusZone(
                active.closest("[role='tablist']")
                    ? "tabs"
                    : isModalTextField(active) && !isInputVimNormal(active) ? "text" : "other",
            );
        });
        const t = globalThis.setTimeout(() => {
            titleRef.current?.focus({ preventScroll: true });
            titleRef.current?.select();
        }, 120);
        titleFocusTimer.current = t;
        return () => {
            unsubscribeVim();
            globalThis.clearTimeout(t);
            if (titleFocusTimer.current === t) titleFocusTimer.current = undefined;
        };
    }, [open]);
    function formDirty(): boolean {
        return folderName.trim() !== "" || Object.keys(folderDefaults).length > 0 ||
            title !== openedDefaults.current.title || draftTitle !== openedDefaults.current.draftTitle ||
            directory !== (initialFolder ?? "") || effectivePresetOverride !== undefined ||
            workItemId !== "" || contextSources.length > 0 ||
            placement.chosen || subscription.chosen;
    }
    const navbarAtBottom = useNavbarAtBottom();
    // Field geometry for the touch Create cover, whose sheet a phone has
    // shown stranded part-way down above the keyboard (sheetKeyboardDiagnostics).
    useSheetKeyboardDiagnostics(
        "create",
        open && !desktop,
        () => titleRef.current?.closest("[role='dialog']") ?? null,
    );
    const theme = useTheme();
    const create = (): void => {
        if (creatingRef.current) return;
        if (editingFolderDefault) { setFolderDefaultField(null); return; }
        if (variant === "folder") {
            if (folderPresetMismatch) return;
            const name = normalizeSessionFolderName(folderName);
            if (name === null) return;
            if (directory && !sessionDirectories.folders.some((folder) => folder.id === directory)) {
                setCreateError("The Sessions directory was removed. Choose another directory or Global.");
                return;
            }
            // Folders are synced presentation state: the create is optimistic
            // and local, so the sheet closes at once and the Sessions list
            // reveals the new row.
            creatingRef.current = true;
            const id = createSessionFolder(name, directory || null, null, folderDefaults);
            if (id) {
                announceSessionFolderCreated(id, directory || null);
                onFolderCreated?.(id, directory || null);
            }
            onClose();
            return;
        }
        if (variant === "draft") {
            const repository = draftRepository();
            if (directory && !sessionDirectories.folders.some((entry) => entry.id === directory)) {
                setCreateError("The Draft directory was removed. Choose another directory or clear it for the top level.");
                return;
            }
            creatingRef.current = true;
            setCreating(true);
            setCreateError("");
            void repository.create(draftTitle.trim() || defaultDraftTitle(), directory || null)
                .then((id): void => {
                    onClose();
                    if (onDraftCreated) onDraftCreated(id);
                    else openDrafts(id);
                })
                .catch((error: unknown): void => {
                    setCreateError(error instanceof Error ? error.message : "Draft creation failed");
                    creatingRef.current = false;
                    setCreating(false);
                });
            return;
        }
        if (creating || !placement.ready || !providerAvailable(provider) || !presetAvailable || !machineId || !cwd) return;
        if (directory && !sessionDirectories.folders.some((folder) => folder.id === directory)) {
            setCreateError("The Sessions directory was removed. Choose another directory or Global.");
            return;
        }
        if (!subscription.allowed) {
            setCreateError("Choose an available subscription before creating this session.");
            return;
        }
        // POST (not the fire-and-forget WS `new_session`) so we get the assigned
        // id back synchronously and can focus the new session the moment it's
        // created.
        creatingRef.current = true;
        setCreating(true);
        setCreateError("");
        void (async (): Promise<void> => {
            let created = false;
            try {
                const data = await postCreateSession({
                    separate: placement.separate,
                    idempotencyKey: createKeyRef.current,
                    payload: {
                        provider,
                        provider_account_id: subscription.value || undefined,
                        context_sources: contextSources,
                        machine_id: machineId,
                        runtime_machine_id: placement.runtimeMachineId,
                        cwd,
                        folder_id: directory,
                        preset: selectedPreset,
                        initial_prompt: selectedWorkItem
                            ? `Resume Columbus work item ${selectedWorkItem.id}. Read its durable metadata and relevant artifact, then set the native agent goal when supported. Keep plan, progress, review, and session state in the active agent runtime.`
                            : undefined,
                    },
                });

                // Known-empty: no history is coming (the agent only starts on the
                // first prompt, and OpenSession doesn't snapshot), so mark it
                // hydrated now — otherwise the transcript skeleton spins forever.
                markSessionHydrated(data.session_id);
                // Apply the title set in the modal. renameSession trims +
                // no-ops on empty, so a cleared title falls back to the
                // daemon default + first-prompt auto-title.
                renameSession(data.session_id, title);
                const sourcePath = selectedWorkspace?.help ?? cwd;
                const trimmedTitle = title.trim();
                onCreated({
                    id: data.session_id,
                    provider,
                    ...(selectedProviderEntry
                        ? {
                            provider_version:
                                data.provider_version || selectedProviderEntry.provider_version,
                            provider_generation_digest:
                                data.provider_generation_digest ||
                                (selectedInstalledProvider?.generation_digest ??
                                    selectedProviderEntry.artifact_digest ?? ""),
                            ...(data.provider_auth_generation !== undefined
                                ? { provider_auth_generation: data.provider_auth_generation }
                                : selectedInstalledProvider?.auth_generation !== undefined
                                ? { provider_auth_generation: selectedInstalledProvider.auth_generation }
                                : {}),
                        }
                        : {}),
                    machine_id: data.machine_id ?? placement.runtimeMachineId,
                    ...(data.provider_account_id ? { provider_account_id: data.provider_account_id } : {}),
                    cwd: data.cwd ?? sourcePath,
                    ...(Object.hasOwn(data, "execution_binding") ? { execution_binding: data.execution_binding } : {}),
                    title: trimmedTitle || `${provider} · ${sourcePath}`,
                    status: "starting",
                    origin: "web",
                    ...(selectedWorkspace
                        ? {
                            workspace_id: selectedWorkspace.value,
                            workspace_name: selectedWorkspace.label,
                            workspace_source_path: selectedWorkspace.help,
                        }
                        : {}),
                }, directory || null);
                created = true;
                onClose();
            } catch (error) {
                // Creating a session is live-only (docs/offline-first-sync.md,
                // class C): a network failure says so in place instead of
                // surfacing the browser's "Failed to fetch".
                const unreachable = error instanceof TypeError ||
                    globalThis.navigator?.onLine === false;
                setCreateError(
                    unreachable
                        ? "Needs a connection. A new session prepares its workspace on the Machine, so try again when Cowboy is reachable."
                        : error instanceof Error
                        ? error.message
                        : "Session creation failed",
                );
            } finally {
                // A created session keeps the sheet submitted while it closes;
                // the next open resets it. Releasing here would let a second
                // activation during the close animation create a duplicate.
                if (!created) {
                    creatingRef.current = false;
                    setCreating(false);
                }
            }
        })();
    };
    // Desktop confirmations consistently require Mod+Enter. Keep bare Enter
    // available to the Select controls in this form; the title field and
    // focused Create button suppress their own native bare-Enter activation.
    // Mobile retains its established single-Enter form behaviour.
    useConfirmEnter(open && desktop && !confirmDiscard, create, {
        suppressBareEnter: false,
        owner: createPaperRef,
    });
    // The shared modal grammar (modalNavigation) owns Insert/Normal and hjkl.
    // A composing IME keeps every key: its Esc cancels the marked text, never
    // the modal.
    const onDesktopFormKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
        if (!desktop || e.defaultPrevented) return;
        if (desktopKeyIntent(e.nativeEvent).owner === "ime" && e.key === "Escape") {
            e.stopPropagation();
        }
    };
    const directoryName = sessionFolderById(sessionDirectories, directory)?.name ?? "directory";
    const projectFromDirectory = placement.hinted.project ||
        Boolean(directoryDefaults.sources.project || directoryDefaults.sources.machine);
    const defaultsSummary = createDefaultsSummary({
        directoryName,
        explicitSources: Object.values(directoryDefaults.sources).map((id) => sessionFolderById(sessionDirectories, id)?.name ?? "directory"),
        hintSession: placement.hinted.project || placement.hinted.installation || subscription.hinted ? sessionHints?.session.title : undefined,
    });
    const saveableDefaults = variant === "session" && directory && placement.ready && placement.project && placement.installation
        ? createDefaultsChanges(directoryDefaults.values, {
            project: placement.project.projectId,
            projectName: placement.project.name,
            machine: placement.project.machineId,
            runtime_machine: placement.installation.runtime_machine_id,
            provider: placement.installation.provider,
            // Only a picked preset is pinned; the agent default stays live.
            preset: effectivePresetOverride || undefined,
        })
        : undefined;
    const form = (
            <Stack
                spacing={2}
                sx={{ mt: 1 }}
                onKeyDown={onDesktopFormKeyDown}
                onFocus={(e): void => {
                    setFocusZone(
                        e.target instanceof Element && e.target.closest("[role='tablist']")
                            ? "tabs"
                            : e.target instanceof Element && isModalTextField(e.target) && !isInputVimNormal(e.target) ? "text" : "other",
                    );
                }}
                onBlur={(e): void => {
                    if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) {
                        setFocusZone("other");
                    }
                }}
            >
                {createError ? <Alert severity="error">{createError}</Alert> : null}
                {variant === "session" && !presetAvailable && <Alert severity="warning">The inherited preset is unavailable for this agent. Choose a compatible preset or Agent default.</Alert>}
                {!editingFolderDefault && <>
                {!folderOnly && <CreateVariantPicker
                    value={variant}
                    disabled={creating}
                    keyboard={desktop}
                    digitsAvailable={focusZone !== "text"}
                    onChange={(next, source): void => {
                        if (source === "roving") {
                            // A keyboard pick (digit, H/L) keeps the Normal
                            // cursor where it is; I edits the title.
                            setVariant(next);
                            setCreateError("");
                            return;
                        }
                        // Flush the new title while still inside the tap gesture:
                        // WebKit can raise the keyboard only for this synchronous focus.
                        globalThis.clearTimeout(titleFocusTimer.current);
                        const select = next === "session" || (next === "draft" && selectDraftTitleOnFocus.current);
                        flushSync(() => {
                            setVariant(next);
                            setCreateError("");
                        });
                        const input = titleRef.current;
                        input?.focus({ preventScroll: true });
                        if (input && select) {
                            if (next === "draft") selectDraftTitleOnFocus.current = false;
                            input.select();
                            requestAnimationFrame(() => {
                                if (document.activeElement === input) input.select();
                            });
                        }
                    }}
                />}
                {desktop ? (
                    // The tablist's status line: it names only the keys of the
                    // current layer and keeps its height so focus never shifts
                    // the form.
                    <Stack
                        data-create-key-hint={focusZone}
                        direction="row"
                        alignItems="center"
                        flexWrap="wrap"
                        sx={{ mt: "4px !important", minHeight: 20, px: 1, color: "text.secondary", typography: "caption" }}
                    >
                        <DesktopModalKeyHint mode={focusZone === "text" ? "insert" : "normal"} tabs={folderOnly ? 0 : 3} />
                    </Stack>
                ) : null}
                </>}
                <Stack spacing={1.5} id="create-variant-panel" role="tabpanel" aria-labelledby={folderOnly || editingFolderDefault ? undefined : `create-${variant}-tab`} aria-label={folderOnly || editingFolderDefault ? "Folder settings" : undefined}>
                    <Stack spacing={1.5} sx={{ display: editingFolderDefault ? "none" : "flex" }}>
                    {variant === "session" && placement.error ? <Alert severity="error">{placement.error}</Alert> : null}
                    <TextField
                        size={desktop ? "small" : "medium"}
                        label={variant === "folder" ? "Folder name" : "Title"}
                        value={variant === "draft" ? draftTitle : variant === "folder" ? folderName : title}
                        onChange={(e): void => {
                            if (variant === "draft") {
                                selectDraftTitleOnFocus.current = false;
                                setDraftTitle(e.target.value);
                            } else if (variant === "folder") setFolderName(e.target.value);
                            else setTitle(e.target.value);
                        }}
                        // A folder is not a contact: without this iOS reads
                        // "name" and raises the AutoFill Contact bar
                        // (FolderNameShell, physical iPad 2026-09-17).
                        autoComplete={variant === "folder" ? "off" : undefined}
                        name={variant === "folder" ? "cowboy-session-folder" : undefined}
                        disabled={creating}
                        inputRef={titleRef}
                        autoFocus
                        onFocus={(e): void => {
                            // Select the whole default ("New session N") on EVERY focus, so
                            // tapping the field replaces it in one go. Deferred a frame — iOS
                            // collapses a synchronous select() back to a caret. Same logic as
                            // the session-rename field (Composer.tsx).
                            const input = e.target as HTMLInputElement;
                            if (variant === "session" || (variant === "draft" && selectDraftTitleOnFocus.current)) {
                                if (variant === "draft") selectDraftTitleOnFocus.current = false;
                                requestAnimationFrame(() => {
                                    if (document.activeElement === input) input.select();
                                });
                            }
                        }}
                        onKeyDown={(e): void => {
                            // Mobile keeps its touch-form Enter behaviour. Desktop uses the
                            // modal-wide Mod+Enter handler; bare Enter must never confirm.
                            if (
                                e.key === "Enter" && !e.shiftKey &&
                                !isImeKeyEvent(e.nativeEvent)
                            ) {
                                e.preventDefault();
                                if (!desktop) create();
                            }
                        }}
                        placeholder={variant === "draft" ? "Untitled" : variant === "folder" ? "Name this folder" : "Name this session"}
                        helperText={variant === "draft"
                            ? "Device local time · replace this name or rename it while editing"
                            : variant === "folder"
                            ? "A shared home for sessions and drafts."
                            : "Clear to auto-name from the first message"}
                    />
                    {variant === "draft" ? (
                        <DraftCreationDirectory value={directory} onChange={setDirectory} />
                    ) : variant === "folder" ? <>
                        <WorkspacePicker
                            label="Inside folder (optional)"
                            clearable
                            hierarchyPreferenceKey="cowboy.sessionDirectoryHierarchy"
                            entries={directoryChoices}
                            value={directory}
                            onChange={setDirectory}
                        />
                    </> : (
                        <Box
                            data-create-session-grid
                            sx={desktop
                                ? {
                                    display: "grid",
                                    gap: 2,
                                    gridTemplateColumns: "minmax(0, 1fr)",
                                    "@media (min-width: 780px)": {
                                        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                                        alignItems: "start",
                                    },
                                }
                                : { display: "flex", flexDirection: "column", gap: 1.5 }}
                        >
                            <Stack spacing={1.5} sx={{ minWidth: 0 }}>
                                {/* The directory decides every default below, so it is chosen first. */}
                                <WorkspacePicker
                                    label="Directory (optional)"
                                    clearable
                                    hierarchyPreferenceKey="cowboy.sessionDirectoryHierarchy"
                                    entries={directoryChoices}
                                    value={directory}
                                    onChange={(next): void => { setDirectory(next); setPresetOverride(undefined); }}
                                />
                                {directory && (
                                    <Stack direction="row" alignItems="center" flexWrap="wrap" data-create-defaults-summary sx={{ gap: 1, mt: "4px !important" }}>
                                        <Typography variant="caption" color="text.secondary" sx={{ mr: "auto" }}>
                                            {defaultsSummary}
                                        </Typography>
                                        {saveableDefaults && (
                                            <Button size="small" disabled={creating} onClick={(): void => setSessionFolderDefaults(directory, saveableDefaults)}>
                                                Save as {directoryName} defaults
                                            </Button>
                                        )}
                                    </Stack>
                                )}
                                <WorkspacePicker
                                    label="Project"
                                    entries={placement.projects}
                                    value={placement.project?.value ?? ""}
                                    defaultValue={placement.defaultProjectValue}
                                    configuredDefault={placement.configuredDefaultProject}
                                    // A directory-supplied project is not this device's default.
                                    onDefaultChange={projectFromDirectory ? undefined : placement.setDefaultProject}
                                    onChange={(value): void => {
                                        placement.selectProject(value);
                                        setWorkItemId("");
                                    }}
                                />
                                {selectedWorkspace && selectedWorkspace.active_work_items.length > 0 ? (
                                    <TextField
                                        select
                                        label="Durable work item"
                                        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
                                        value={workItemId}
                                        onChange={(e): void => setWorkItemId(e.target.value)}
                                        helperText="Optional · resumes durable context in the selected Provider runtime"
                                    >
                                        <MenuItem value="">New task</MenuItem>
                                        {selectedWorkspace.active_work_items.map((item) => (
                                            <MenuItem key={item.id} value={item.id}>
                                                {item.title}{item.blocked ? " · blocked" : ""}
                                            </MenuItem>
                                        ))}
                                    </TextField>
                                ) : null}
                            </Stack>
                            <Stack spacing={1.5} sx={{ minWidth: 0 }}>
                                <AiInstallationPicker
                                    installations={placement.installations}
                                    value={placement.installation?.value ?? ""}
                                    onChange={(value): void => {
                                        placement.selectInstallation(value);
                                        if (placement.installations.find((i) => i.value === value)?.provider !== provider) setPresetOverride(undefined);
                                    }}
                                    helperText={placement.loading ? "Checking available AI installations…" : placement.installation
                                        ? `${placement.separate ? "Remote" : "Local"} · AI on ${placement.installation.machine.display_name} · Files and commands on ${machines.find((m) => m.id === machineId)?.display_name ?? machineId}`
                                        : fullInstallation
                                        ? `${fullInstallation.machine.display_name} is full (${installationCapacity(fullInstallation)}). Choose another AI installation.`
                                        : placement.installations.length ? "Choose an available AI installation; the preferred Machine is unavailable."
                                        : "No ready AI installation can use this project. Check Machines in Settings."}
                                />
                                <SessionSubscription state={subscription} disabled={creating} desktop={desktop} helperText={subscription.hinted ? `Same as “${sessionHints?.session.title ?? "latest session"}”` : undefined} />
                                <SessionPresetPicker provider={provider} presets={selectedProviderEntry?.manifest.configuration.presets ?? []} value={selectedPreset} onChange={setPresetOverride} helperText={effectivePresetOverride === undefined && inheritedPreset && directoryDefaults.sources.preset ? `Inherited from ${sessionFolderById(sessionDirectories, directoryDefaults.sources.preset)?.name ?? "directory"}` : "Applied before the first prompt"} />
                                <SessionContextPicker value={contextSources} onChange={setContextSources} disabled={creating} />
                                <Typography variant="caption" color="text.secondary">
                                    Git projects open in a session worktree. Other directories are shared in place.
                                </Typography>
                            </Stack>
                        </Box>
                    )}
                    </Stack>
                    {variant === "folder" && <>
                        {!editingFolderDefault && folderPresetMismatch && <Alert severity="warning" action={<Button onClick={(): void => { setFolderDefaultsExpanded(true); setFolderDefaultField("preset"); }}>Choose preset</Button>}>The preset belongs to another agent. Choose a compatible preset or use the agent default.</Alert>}
                        <FolderCreationDefaults
                            name={folderName}
                            parent={directory || null}
                            defaults={folderDefaults}
                            onChange={setFolderDefaults}
                            field={folderDefaultField}
                            onFieldChange={setFolderDefaultField}
                            expanded={folderDefaultsExpanded}
                            onExpandedChange={setFolderDefaultsExpanded}
                            tree={sessionDirectories}
                            machines={machines}
                            catalog={folderCatalog}
                            error={folderCatalogError}
                        />
                    </>}
                </Stack>
            </Stack>
    );
    const canCreate = !creating && (editingFolderDefault || variant === "draft" ||
        (variant === "folder" ? normalizeSessionFolderName(folderName) !== null && !folderPresetMismatch
            : subscription.allowed && placement.ready && providerAvailable(provider) && presetAvailable && Boolean(provider && machineId && cwd)));
    const createLabel = editingFolderDefault ? "Back to folder" : variant === "draft" ? "Create draft" : variant === "folder" ? "Create folder" : "Create session";
    const dialogTitle = editingFolderDefault ? FOLDER_DEFAULT_FIELDS[folderDefaultField!] : folderOnly ? "New folder" : "Create";
    // The cover sheet is the touch presentation. A Desktop window below the
    // lg breakpoint is still Desktop: it keeps the dialog whose Esc, Mod+Enter
    // and leader layers the keyboard contract relies on.
    const discardSheet = (
        <ConfirmSheet
            open={confirmDiscard}
            onClose={(): void => setConfirmDiscard(false)}
            title={variant === "folder" ? "Discard this folder?" : variant === "draft" ? "Discard this draft?" : "Discard this session?"}
            confirm={{ label: "Discard", cancelLabel: "Keep editing", color: "error", onConfirm: discardAndClose }}
        >
            <Typography variant="body2" color="text.secondary">Your changes will be lost.</Typography>
        </ConfirmSheet>
    );
    if (navbarAtBottom && !desktop) {
        return (
            <>
            <DetentSheet
                open={open}
                onClose={creating ? (): void => {} : closeLevel}
                cover
                frosted
                ariaLabel={dialogTitle}
                keyboardOpen={keyboardOpen}
                surfaceColor={theme.palette.background.default}
                footer={
                    <Box data-new-session-footer-actions sx={{ width: "100%" }}>
                        <MobileDecisionActions
                            shelf
                            flat
                            onCancel={creating ? (): void => {} : requestClose}
                            cancelDisabled={creating}
                            confirmLabel={creating ? "Creating…" : createLabel}
                            onConfirm={create}
                            confirmDisabled={!canCreate}
                            confirmBusy={creating}
                            keyboardOpen={keyboardOpen}
                            preserveFocus
                        />
                    </Box>
                }
                header={
                    <Box sx={{ pl: 2, pr: 2, pb: 1 }}>
                        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                            {dialogTitle}
                        </Typography>
                    </Box>
                }
            >
                <Box sx={{ px: 2 }}>
                    {form}
                </Box>
            </DetentSheet>
            {discardSheet}
            </>
        );
    }
    return (
        <>
        <Sheet
            open={open}
            onClose={creating ? (): void => {} : closeLevel}
            title={dialogTitle}
            wide={desktop}
            desktopPaperRef={createPaperRef}
            desktopDialogWidth={desktop && variant === "session" && !editingFolderDefault ? 860 : undefined}
            actions={
                <>
                    <Button onClick={requestClose} color="inherit" disabled={creating}>
                        Cancel
                        {!editingFolderDefault && <Kbd keys="Esc" availability={focusZone === "text" ? "inactive" : "available"} />}
                    </Button>
                    <Button
                        onClick={create}
                        onKeyDown={(e): void => {
                            if (
                                desktop &&
                                (e.key === "Enter" || e.code === "Enter" || e.code === "NumpadEnter")
                            ) {
                                e.preventDefault();
                            }
                        }}
                        variant="contained"
                        disabled={!canCreate}
                    >
                        {creating ? "Creating…" : createLabel}
                        <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
                    </Button>
                </>
            }
        >
            {form}
        </Sheet>
        {discardSheet}
        </>
    );
}

// Prefills the textfield with the current title; Save is disabled while empty
// or unchanged (server-side also rejects empty). The real Title input is mounted
// and focused synchronously inside the rename tap below.

// The connecting/loading placeholder — SKELETONS that mirror the real layout
// (a settling list of items in the sidebar, a settling transcript in the main
// pane) instead of a bare spinner: it reads as "content arriving", not "stuck".
// If the WS snapshot still hasn't landed after a stall (a wedged socket / SW), it
// reveals a manual reload so a session never sits dead forever. NOT auto-reload:
// an auto-loop could spin if the reload also stalls.
