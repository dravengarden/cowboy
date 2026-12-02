import {
  DeleteOutline,
  ExpandLess,
  ExpandMore,
  Refresh as RefreshIcon,
} from "@mui/icons-material";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  IconButton,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { HintTooltip } from "../HintTooltip";
import { Kbd, useConfirmEnter } from "../Kbd";
import { machineCommandResultPresentation } from "../machineCommandResult";
import { machinePresencePresentation } from "../machinePresence";
import { MachineProjects } from "../MachineProjects";
import {
  machineConvergencePresentation,
  machineSupersessionPresentation,
  machineVersionPresentation,
} from "../machineVersions";
import { DelayedNetworkProgress, NetworkIconButton } from "../NetworkActionFeedback";
import { desktopSize } from "../surface/desktopSize";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import {
  MachineProviderManagement,
  ProviderAuthenticationManagement,
} from "../ProviderManagement";
import { StatusDot } from "../SessionStatusDot";
import { ConfirmSheet } from "../Sheet";
import { useStoreSelector } from "../store";
import {
  type MachineChoice,
  machineComponentName,
  MachineNpmUpdateButton,
  type ProviderSettingsIntent,
} from "./DesktopSettingsPrimitives";

export function ProvidersContent({
    embedded = false,
    providerIntent,
}: {
    embedded?: boolean;
    providerIntent?: ProviderSettingsIntent | undefined;
} = {}): React.JSX.Element {
    return (
        <Stack spacing={2}>
            {!embedded && <Box>
                <Typography fontWeight={760}>Providers</Typography>
                <Typography variant="caption" color="text.secondary">
                    Sign in and manage provider accounts
                </Typography>
            </Box>}
            <ProviderAuthenticationManagement
                focusProviderId={providerIntent?.providerId}
                autoBeginAuthentication={providerIntent?.autoBeginAuthentication}
                authenticationRequestId={providerIntent?.requestId}
            />
        </Stack>
    );
}

export function MachinesContent({ embedded = false }: { embedded?: boolean } = {}): React.JSX.Element {
    const machines = useStoreSelector((snapshot) => snapshot.machines);
    const [commandFeedback, setCommandFeedback] = useState<Record<string, ReturnType<typeof machineCommandResultPresentation>>>({});
    const commandFeedbackTimers = useRef<Record<string, number>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [busy, setBusy] = useState<Record<string, boolean>>({});
    const [componentErrors, setComponentErrors] = useState<Record<string, string>>({});
    const [deleteTarget, setDeleteTarget] = useState<MachineChoice | null>(null);
    const [deleteError, setDeleteError] = useState("");
    const [deleting, setDeleting] = useState(false);
    const deletingLastMachine = deleteTarget !== null &&
        machines.length === 1 && machines[0]?.id === deleteTarget.id;
    const [updateConfirmation, setUpdateConfirmation] = useState<{
        machineId: string;
        components: readonly MachineChoice["components"][number][];
        action: "npm" | "reconcile-one";
    } | null>(null);
    const showCommandFeedback = useCallback((machineId: string, accepted: boolean): void => {
        setCommandFeedback((current) => ({
            ...current,
            [machineId]: machineCommandResultPresentation(accepted),
        }));
        const previous = commandFeedbackTimers.current[machineId];
        if (previous !== undefined) globalThis.clearTimeout(previous);
        commandFeedbackTimers.current[machineId] = globalThis.setTimeout(() => {
            setCommandFeedback((current) => {
                const next = { ...current };
                delete next[machineId];
                return next;
            });
            delete commandFeedbackTimers.current[machineId];
        }, 4_500);
    }, []);
    useEffect(() => () => {
        Object.values(commandFeedbackTimers.current).forEach((timer) => globalThis.clearTimeout(timer));
    }, []);
    const refreshMachine = useCallback(async (machineId: string): Promise<void> => {
        const response = await fetch(`/api/machines/${encodeURIComponent(machineId)}/refresh`, { method: "POST" });
        if (!response.ok) throw new Error(await response.text() || "Could not refresh Machine inventory");
        showCommandFeedback(machineId, true);
    }, [showCommandFeedback]);
    const updateOne = (machineId: string, component: MachineChoice["components"][number]): void => {
        const key = `${machineId}:component:${component.id.kind}:${component.id.slot ?? ""}`;
        setBusy((current) => ({ ...current, [key]: true }));
        setComponentErrors((current) => ({ ...current, [key]: "" }));
        void (async () => {
            try {
                const response = await fetch(`/api/machines/${encodeURIComponent(machineId)}/components/reconcile-one`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ kind: component.id.kind, slot: component.id.slot ?? "" }),
                });
                if (!response.ok) throw new Error(await response.text() || "Could not update component");
                showCommandFeedback(machineId, true);
            } catch (error) {
                showCommandFeedback(machineId, false);
                setComponentErrors((current) => ({
                    ...current,
                    [key]: error instanceof Error ? error.message : "Update failed",
                }));
            } finally {
                setBusy((current) => ({ ...current, [key]: false }));
            }
        })();
    };
    const updateNpm = (machineId: string, component: MachineChoice["components"][number]): void => {
        const key = `${machineId}:npm:${component.id.kind}:${component.id.slot ?? ""}`;
        setBusy((current) => ({ ...current, [key]: true }));
        setComponentErrors((current) => ({ ...current, [key]: "" }));
        void (async () => {
            try {
                const response = await fetch(`/api/machines/${encodeURIComponent(machineId)}/components/update-npm`, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ kind: component.id.kind, slot: component.id.slot ?? "" }),
                });
                if (!response.ok) throw new Error(await response.text() || "Could not start update");
                showCommandFeedback(machineId, true);
            } catch (error) {
                showCommandFeedback(machineId, false);
                setComponentErrors((current) => ({
                    ...current,
                    [key]: error instanceof Error ? error.message : "Update failed",
                }));
            } finally {
                setBusy((current) => ({ ...current, [key]: false }));
            }
        })();
    };
    const requestNpmUpdate = (machineId: string, component: MachineChoice["components"][number]): void => {
        if (component.active_leases > 0) {
            setUpdateConfirmation({ machineId, components: [component], action: "npm" });
            return;
        }
        updateNpm(machineId, component);
    };
    const requestReconcileOne = (machineId: string, component: MachineChoice["components"][number]): void => {
        if (component.active_leases > 0) {
            setUpdateConfirmation({ machineId, components: [component], action: "reconcile-one" });
            return;
        }
        updateOne(machineId, component);
    };
    const confirmMachineUpdate = (): void => {
        const pending = updateConfirmation;
        if (!pending) return;
        setUpdateConfirmation(null);
        const component = pending.components[0];
        if (pending.action === "npm" && component) updateNpm(pending.machineId, component);
        else if (pending.action === "reconcile-one" && component) updateOne(pending.machineId, component);
    };
    const deleteMachine = (): void => {
        if (!deleteTarget || deleting) return;
        const machineId = deleteTarget.id;
        setDeleting(true);
        setDeleteError("");
        void fetch(`/api/machines/${encodeURIComponent(machineId)}/revoke`, {
            method: "POST",
            credentials: "same-origin",
        }).then(async (response) => {
            if (!response.ok) throw new Error(await response.text() || "Could not delete Machine");
            setDeleteTarget(null);
        }).catch((error: unknown) => {
            setDeleteError(error instanceof Error ? error.message : "Could not delete Machine");
        }).finally(() => setDeleting(false));
    };
    useConfirmEnter(updateConfirmation !== null, confirmMachineUpdate);
    return (
        <Stack spacing={2}>
            {!embedded && <Box>
                <Typography fontWeight={760}>Machines</Typography>
                <Typography variant="caption" color="text.secondary">Where Cowboy sessions run</Typography>
            </Box>}
            {machines.map((machine) => {
                const open = Boolean(expanded[machine.id]);
                const pending = machine.pending_updates ?? [];
                const projectWorkspaces = machine.workspaces.filter((workspace) =>
                    workspace.id !== "home" && workspace.id !== "columbus"
                );
                const visibleComponents = machine.components.filter((component) =>
                    component.state !== "missing" ||
                    component.id.kind === "zed_server" ||
                    component.id.kind === "zed_adapter" ||
                    pending.some((id) =>
                        id.kind === component.id.kind && (id.slot ?? "") === (component.id.slot ?? "")
                    )
                );
                const zedComponent = machine.components.find((component) =>
                    component.id.kind === "zed_server"
                );
                const componentSections = [
                    {
                        label: "Integrations",
                        components: visibleComponents.filter((component) =>
                            component.id.kind === "zed_server" || component.id.kind === "zed_adapter" || component.id.kind === "code_adapter"
                        ),
                    },
                    {
                        label: "Runtime",
                        components: visibleComponents.filter((component) =>
                            component.id.kind !== "provider_cli" &&
                            component.id.kind !== "provider_adapter" &&
                            component.id.kind !== "acp_runtime" &&
                            component.id.kind !== "zed_server" &&
                            component.id.kind !== "zed_adapter" &&
                            component.id.kind !== "code_adapter"
                        ),
                    },
                ].filter((section) => section.components.length > 0);
                const presence = machinePresencePresentation(machine.status);
                const commandResult = commandFeedback[machine.id] ?? null;
                return (
                    <Paper
                        key={machine.id}
                        variant="outlined"
                        sx={{
                            borderRadius: 1.5,
                            overflow: "hidden",
                            borderColor: open ? "primary.main" : "divider",
                            transition: "border-color .2s",
                            "& [data-provider-management-card]": {
                                contentVisibility: "auto",
                                containIntrinsicSize: "auto 220px",
                            },
                        }}
                    >
                        <Stack spacing={1.25} sx={{ p: 1.5 }}>
                            <Stack direction="row" alignItems="center" spacing={1.25}>
                                <StatusDot status={presence.indicator} />
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                    <Stack direction="row" spacing={0.75} alignItems="baseline" flexWrap="wrap" useFlexGap>
                                        <Typography fontWeight={740}>{machine.display_name}</Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            {machine.platform} · {machine.architecture}{machine.local ? " · Local server" : ""}
                                        </Typography>
                                    </Stack>
                                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.1 }}>
                                        {machine.workspaces.length} workspace{machine.workspaces.length === 1 ? "" : "s"} · {machine.active_sessions} active session{machine.active_sessions === 1 ? "" : "s"}
                                        {` · ${machine.capacity.max_sessions} max`}
                                    </Typography>
                                </Box>
                                <Tooltip title="Delete from this Cowboy Service">
                                    <IconButton
                                        size="small"
                                        aria-label={`Delete ${machine.display_name}`}
                                        onClick={() => {
                                            setDeleteError("");
                                            setDeleteTarget(machine);
                                        }}
                                    >
                                        <DeleteOutline fontSize="small" />
                                    </IconButton>
                                </Tooltip>
                                <Chip
                                    size="small"
                                    label={machine.schedulable
                                        ? "Ready"
                                        : machine.capacity.draining
                                        ? "Draining"
                                        : presence.label}
                                    color={machine.schedulable ? "success" : "default"}
                                    sx={{ fontWeight: 650 }}
                                />
                            </Stack>
                            <Stack spacing={0.75}>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <Typography variant="overline" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>Projects</Typography>
                                        <HintTooltip title={projectWorkspaces.map((workspace) => workspace.display_name).join(", ")}>
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                label={`${projectWorkspaces.length} project${projectWorkspaces.length === 1 ? "" : "s"}`}
                                            />
                                        </HintTooltip>
                                    </Stack>
                                    <Stack direction="row" spacing={1} alignItems="center">
                                        <Typography variant="overline" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>Integrations</Typography>
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            color={zedComponent?.state === "active" ? "success" : zedComponent?.state === "failed" ? "error" : "default"}
                                            label={`Code intelligence · ${zedComponent?.state === "active" ? "ready" : zedComponent?.state === "failed" ? "error" : "unavailable"}`}
                                        />
                                    </Stack>
                            </Stack>
                            <MachineProviderManagement machine={machine} />
                            <Stack direction="row" alignItems="center" spacing={0.5}>
                                <ButtonBase
                                    onClick={() => setExpanded((current) => ({ ...current, [machine.id]: !open }))}
                                    sx={{
                                        flex: 1,
                                        justifyContent: "space-between",
                                        minHeight: 40,
                                        px: 0.5,
                                        borderRadius: 1.5,
                                        color: "text.secondary",
                                    }}
                                >
                                    <Typography variant="body2" fontWeight={650}>
                                        {open ? "Hide details" : "Details & versions"}
                                    </Typography>
                                    {open ? <ExpandLess fontSize="small" /> : <ExpandMore fontSize="small" />}
                                </ButtonBase>
                                <Tooltip title="Recheck projects and versions">
                                    <NetworkIconButton
                                        size="small"
                                        aria-label={`Refresh ${machine.display_name} inventory`}
                                        networkAction={() => refreshMachine(machine.id)}
                                    >
                                        <RefreshIcon fontSize="small" />
                                    </NetworkIconButton>
                                </Tooltip>
                            </Stack>
                            {open && (
                                <Stack spacing={1.25} sx={{ pt: 0.25 }}>
                                    <MachineProjects machine={machine} machines={machines} />
                                    {componentSections.map((section) => (
                                        <Stack key={section.label} spacing={0.75}>
                                            <Typography variant="overline" color="text.secondary">{section.label}</Typography>
                                            {section.components.map((component) => {
                                                const componentPending = pending.some((id) =>
                                                    id.kind === component.id.kind && (id.slot ?? "") === (component.id.slot ?? "")
                                                );
                                                const componentKey = `${machine.id}:component:${component.id.kind}:${component.id.slot ?? ""}`;
                                                // The Controller converges signed automatic components on its
                                                // own. Report what it is doing instead of offering an action
                                                // that would race it; draining and blocked keep theirs, because
                                                // both are exactly where a person still decides.
                                                const convergence = (machine.convergence ?? []).find((entry) =>
                                                    entry.id.kind === component.id.kind &&
                                                    (entry.id.slot ?? "") === (component.id.slot ?? "")
                                                );
                                                const converging = convergence !== undefined &&
                                                    convergence.state !== "draining" && convergence.state !== "blocked";
                                                const convergenceState = convergence &&
                                                    machineConvergencePresentation(convergence, Date.now());
                                                const update = component.update;
                                                const release = machineVersionPresentation(
                                                    component.version,
                                                    component.state,
                                                    update,
                                                    componentPending,
                                                );
                                                const updateTitle = update
                                                    ? `Checked ${new Date(update.checked_at_ms).toLocaleString()} via ${update.source}`
                                                    : "No authoritative release comparison is available";
                                                const npmUpdateKey = `${machine.id}:npm:${component.id.kind}:${component.id.slot ?? ""}`;
                                                const npmUpdating = busy[npmUpdateKey];
                                                // An installed Plugin ships its own pinned runtime for this
                                                // slot, so the legacy host binary is not what sessions run.
                                                // Offering its unpinned `@latest` here would ask for
                                                // maintenance of a runtime Cowboy no longer executes.
                                                const supersession = component.superseded_by === undefined
                                                    ? undefined
                                                    : machineSupersessionPresentation(component.superseded_by);
                                                const npmInstallable = update?.available === true &&
                                                    update.installable && supersession === undefined;
                                                return (
                                                    <Stack
                                                        key={`${component.id.kind}:${component.id.slot ?? ""}`}
                                                        direction="row"
                                                        spacing={1}
                                                        alignItems="center"
                                                        flexWrap="wrap"
                                                        useFlexGap
                                                        sx={{
                                                            minWidth: 0,
                                                            py: 0.75,
                                                            px: 1,
                                                            borderRadius: 1.5,
                                                            bgcolor: "action.hover",
                                                        }}
                                                    >
                                                        <Box
                                                            sx={{
                                                                minWidth: 0,
                                                                flex: 1,
                                                            }}
                                                        >
                                                            <Typography variant="body2" fontWeight={650}>
                                                                {machineComponentName(component)}
                                                            </Typography>
                                                            <HintTooltip title={updateTitle}>
                                                                <Typography
                                                                    variant="caption"
                                                                    color="text.secondary"
                                                                    sx={{ display: "block", overflowWrap: "anywhere" }}
                                                                >
                                                                    {release.version}
                                                                    {component.generation ? ` · generation ${component.generation}` : ""}
                                                                </Typography>
                                                            </HintTooltip>
                                                        </Box>
                                                        {convergenceState && (
                                                            <HintTooltip title={convergenceState.detail}>
                                                                <Chip
                                                                    size="small"
                                                                    variant="outlined"
                                                                    color={convergenceState.tone}
                                                                    label={convergenceState.status}
                                                                />
                                                            </HintTooltip>
                                                        )}
                                                        {componentPending && !converging && (
                                                            <Button
                                                                size="small"
                                                                variant="outlined"
                                                                color="warning"
                                                                disabled={busy[componentKey]}
                                                                onClick={() => requestReconcileOne(machine.id, component)}
                                                            >{busy[componentKey] ? <DelayedNetworkProgress size={desktopSize(14)} /> : "Update"}</Button>
                                                        )}
                                                        {!componentPending && npmInstallable && (
                                                            <MachineNpmUpdateButton
                                                                updating={Boolean(npmUpdating)}
                                                                onUpdate={() => requestNpmUpdate(machine.id, component)}
                                                            />
                                                        )}
                                                        {!componentPending && !npmInstallable && !convergenceState &&
                                                            supersession && (
                                                            <HintTooltip title={supersession.detail}>
                                                                <Chip
                                                                    size="small"
                                                                    variant="outlined"
                                                                    color={supersession.tone}
                                                                    label={supersession.status}
                                                                />
                                                            </HintTooltip>
                                                        )}
                                                        {!componentPending && !npmInstallable && !convergenceState &&
                                                            !supersession && (
                                                            <HintTooltip title={updateTitle}>
                                                                <Chip
                                                                    size="small"
                                                                    variant="outlined"
                                                                    color={release.tone}
                                                                    label={release.status}
                                                                />
                                                            </HintTooltip>
                                                        )}
                                                        {componentErrors[npmUpdateKey] && (
                                                            <Alert severity="error" sx={{ width: "100%" }}>
                                                                {componentErrors[npmUpdateKey]}
                                                            </Alert>
                                                        )}
                                                    </Stack>
                                                );
                                            })}
                                        </Stack>
                                    ))}
                                </Stack>
                            )}
                            {commandResult && (
                                <Alert severity={commandResult.severity} sx={{ py: 0.25 }}>
                                    {commandResult.message}
                                </Alert>
                            )}
                        </Stack>
                    </Paper>
                );
            })}
            <ConfirmSheet
                open={deleteTarget !== null}
                onClose={() => !deleting && setDeleteTarget(null)}
                title={deletingLastMachine ? "Delete the last Machine?" : "Delete this Machine?"}
                confirm={{ label: deleting ? "Deleting" : "Delete Machine", color: "error", busy: deleting, onConfirm: deleteMachine }}
            >
                <Stack spacing={1.5} sx={{ pt: 0.5 }}>
                    <Typography variant="body2">
                        {deleteTarget?.display_name} will be disconnected and removed from this Cowboy Service.
                    </Typography>
                    {deletingLastMachine && (
                        <Alert severity="warning">
                            This is the last registered computer. Running sessions will disconnect, New session will be unavailable, and Cowboy will return to Connect a computer.
                        </Alert>
                    )}
                    <Typography variant="caption" color="text.secondary">
                        Other Cowboy Services and this computer&apos;s local files are not affected. Reconnecting here requires a new one-time code.
                    </Typography>
                    {deleteError && <Alert severity="error">{deleteError}</Alert>}
                </Stack>
            </ConfirmSheet>
            <ConfirmSheet
                open={updateConfirmation !== null}
                onClose={() => setUpdateConfirmation(null)}
                title="Roll out this update?"
                actions={
                    <>
                        <Button color="inherit" onClick={() => setUpdateConfirmation(null)}>
                            Cancel
                            <Kbd keys="Esc" />
                        </Button>
                        <Button
                            variant="contained"
                            color="warning"
                            onClick={confirmMachineUpdate}
                        >
                            Update and roll out
                            <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
                        </Button>
                    </>
                }
            >
                {updateConfirmation && (
                    <Stack spacing={2} sx={{ pt: 0.5 }}>
                        <Typography variant="body2">
                            {updateConfirmation.components.map(machineComponentName).join(", ")} {updateConfirmation.components.length === 1 ? "is" : "are"} used by active sessions on this Machine.
                        </Typography>
                        <Stack spacing={0.5}>
                            {updateConfirmation.components.map((component) => (
                                <Typography key={`${component.id.kind}:${component.id.slot ?? ""}`} variant="caption" color="text.secondary">
                                    {machineComponentName(component)} · {component.active_leases} active {component.active_leases === 1 ? "session" : "sessions"}
                                </Typography>
                            ))}
                        </Stack>
                        <Alert severity="warning">
                            Current turns will finish first. Cowboy will then replace affected workers gradually. Each session may be briefly unavailable while it reconnects; its transcript and agent session are preserved. Machine host or runtime updates may also reconnect the Machine service.
                        </Alert>
                    </Stack>
                )}
            </ConfirmSheet>
        </Stack>
    );
}

