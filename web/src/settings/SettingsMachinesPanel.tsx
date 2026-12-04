import { DeleteOutline, ExpandLess, ExpandMore, Refresh as RefreshIcon } from "@mui/icons-material";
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
import { HintTooltip } from "../HintTooltip";
import { Kbd } from "../Kbd";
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
import { MachineProviderManagement, ProviderAuthenticationManagement } from "../ProviderManagement";
import { StatusDot } from "../SessionStatusDot";
import { ConfirmSheet } from "../Sheet";
import { useSettingsMachinesController } from "./useSettingsMachinesController";
import {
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
      {!embedded && (
        <Box>
          <Typography fontWeight={760}>Providers</Typography>
          <Typography variant="caption" color="text.secondary">
            Sign in and manage provider accounts
          </Typography>
        </Box>
      )}
      <ProviderAuthenticationManagement
        focusProviderId={providerIntent?.providerId}
        autoBeginAuthentication={providerIntent?.autoBeginAuthentication}
        authenticationRequestId={providerIntent?.requestId}
      />
    </Stack>
  );
}

export function MachinesContent({
  embedded = false,
}: {
  embedded?: boolean;
} = {}): React.JSX.Element {
  const c = useSettingsMachinesController();
  const {
    machines,
    deleteTarget,
    setDeleteTarget,
    deleteError,
    deleting,
    deletingLastMachine,
    updateConfirmation,
    setUpdateConfirmation,
    confirmMachineUpdate,
    deleteMachine,
  } = c;
  return (
    <Stack spacing={2}>
      {!embedded && (
        <Box>
          <Typography fontWeight={760}>Machines</Typography>
          <Typography variant="caption" color="text.secondary">
            Where Cowboy sessions run
          </Typography>
        </Box>
      )}
      {machines.map((machine) => (
        <MachineCardItem key={machine.id} machine={machine} machines={machines} c={c} />
      ))}
      <ConfirmSheet
        open={deleteTarget !== null}
        onClose={() => !deleting && setDeleteTarget(null)}
        title={deletingLastMachine ? "Delete the last Machine?" : "Delete this Machine?"}
        confirm={{
          label: deleting ? "Deleting" : "Delete Machine",
          color: "error",
          busy: deleting,
          onConfirm: deleteMachine,
        }}
      >
        <Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <Typography variant="body2">
            {deleteTarget?.display_name} will be disconnected and removed from this Cowboy Service.
          </Typography>
          {deletingLastMachine && (
            <Alert severity="warning">
              This is the last registered computer. Running sessions will disconnect, New session
              will be unavailable, and Cowboy will return to Connect a computer.
            </Alert>
          )}
          <Typography variant="caption" color="text.secondary">
            Other Cowboy Services and this computer&apos;s local files are not affected.
            Reconnecting here requires a new one-time code.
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
            <Button variant="contained" color="warning" onClick={confirmMachineUpdate}>
              Update and roll out
              <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
            </Button>
          </>
        }
      >
        {updateConfirmation && (
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <Typography variant="body2">
              {updateConfirmation.components.map(machineComponentName).join(", ")}{" "}
              {updateConfirmation.components.length === 1 ? "is" : "are"} used by active sessions on
              this Machine.
            </Typography>
            <Stack spacing={0.5}>
              {updateConfirmation.components.map((component) => (
                <Typography
                  key={`${component.id.kind}:${component.id.slot ?? ""}`}
                  variant="caption"
                  color="text.secondary"
                >
                  {machineComponentName(component)} · {component.active_leases} active{" "}
                  {component.active_leases === 1 ? "session" : "sessions"}
                </Typography>
              ))}
            </Stack>
            <Alert severity="warning">
              Current turns will finish first. Cowboy will then replace affected workers gradually.
              Each session may be briefly unavailable while it reconnects; its transcript and agent
              session are preserved. Machine host or runtime updates may also reconnect the Machine
              service.
            </Alert>
          </Stack>
        )}
      </ConfirmSheet>
    </Stack>
  );
}

type MachinesController = ReturnType<typeof useSettingsMachinesController>;
type MachineItem = MachinesController["machines"][number];
type MachineComponentItem = MachineItem["components"][number];

function MachineCardItem({
  machine,
  machines,
  c,
}: {
  machine: MachineItem;
  machines: MachinesController["machines"];
  c: MachinesController;
}): React.JSX.Element {
  const {
    commandFeedback,
    expanded,
    setExpanded,
    busy,
    componentErrors,
    setDeleteTarget,
    setDeleteError,
    refreshMachine,
    requestNpmUpdate,
    requestReconcileOne,
  } = c;
  const open = Boolean(expanded[machine.id]);
  const pending = machine.pending_updates ?? [];
  const projectWorkspaces = machine.workspaces.filter(
    (workspace) => workspace.id !== "home" && workspace.id !== "columbus",
  );
  const visibleComponents = machine.components.filter(
    (component) =>
      component.state !== "missing" ||
      component.id.kind === "zed_server" ||
      component.id.kind === "zed_adapter" ||
      pending.some(
        (id) => id.kind === component.id.kind && (id.slot ?? "") === (component.id.slot ?? ""),
      ),
  );
  const zedComponent = machine.components.find((component) => component.id.kind === "zed_server");
  const componentSections = [
    {
      label: "Integrations",
      components: visibleComponents.filter(
        (component) =>
          component.id.kind === "zed_server" ||
          component.id.kind === "zed_adapter" ||
          component.id.kind === "code_adapter",
      ),
    },
    {
      label: "Runtime",
      components: visibleComponents.filter(
        (component) =>
          component.id.kind !== "provider_cli" &&
          component.id.kind !== "provider_adapter" &&
          component.id.kind !== "acp_runtime" &&
          component.id.kind !== "zed_server" &&
          component.id.kind !== "zed_adapter" &&
          component.id.kind !== "code_adapter",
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
        <MachineCardHeader
          machine={machine}
          presence={presence}
          projectWorkspaces={projectWorkspaces}
          zedComponent={zedComponent}
          onDelete={() => {
            setDeleteError("");
            setDeleteTarget(machine);
          }}
        />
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
                <Typography variant="overline" color="text.secondary">
                  {section.label}
                </Typography>
                {section.components.map((component) => (
                  <MachineComponentRow
                    key={`${component.id.kind}:${component.id.slot ?? ""}`}
                    machine={machine}
                    component={component}
                    pending={pending}
                    busy={busy}
                    componentErrors={componentErrors}
                    onRequestReconcileOne={requestReconcileOne}
                    onRequestNpmUpdate={requestNpmUpdate}
                  />
                ))}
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
}

function MachineComponentRow({
  machine,
  component,
  pending,
  busy,
  componentErrors,
  onRequestReconcileOne,
  onRequestNpmUpdate,
}: {
  machine: MachineItem;
  component: MachineComponentItem;
  pending: NonNullable<MachineItem["pending_updates"]>;
  busy: Record<string, boolean>;
  componentErrors: Record<string, string>;
  onRequestReconcileOne: (machineId: string, component: MachineComponentItem) => void;
  onRequestNpmUpdate: (machineId: string, component: MachineComponentItem) => void;
}): React.JSX.Element {
  const requestReconcileOne = onRequestReconcileOne;
  const requestNpmUpdate = onRequestNpmUpdate;
  const componentPending = pending.some(
    (id) => id.kind === component.id.kind && (id.slot ?? "") === (component.id.slot ?? ""),
  );
  const componentKey = `${machine.id}:component:${component.id.kind}:${component.id.slot ?? ""}`;
  // The Controller converges signed automatic components on its
  // own. Report what it is doing instead of offering an action
  // that would race it; draining and blocked keep theirs, because
  // both are exactly where a person still decides.
  const convergence = (machine.convergence ?? []).find(
    (entry) =>
      entry.id.kind === component.id.kind && (entry.id.slot ?? "") === (component.id.slot ?? ""),
  );
  const converging =
    convergence !== undefined &&
    convergence.state !== "draining" &&
    convergence.state !== "blocked";
  const convergenceState = convergence && machineConvergencePresentation(convergence, Date.now());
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
  const supersession =
    component.superseded_by === undefined
      ? undefined
      : machineSupersessionPresentation(component.superseded_by);
  const npmInstallable =
    update?.available === true && update.installable && supersession === undefined;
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
        >
          {busy[componentKey] ? <DelayedNetworkProgress size={desktopSize(14)} /> : "Update"}
        </Button>
      )}
      {!componentPending && npmInstallable && (
        <MachineNpmUpdateButton
          updating={Boolean(npmUpdating)}
          onUpdate={() => requestNpmUpdate(machine.id, component)}
        />
      )}
      {!componentPending && !npmInstallable && !convergenceState && supersession && (
        <HintTooltip title={supersession.detail}>
          <Chip
            size="small"
            variant="outlined"
            color={supersession.tone}
            label={supersession.status}
          />
        </HintTooltip>
      )}
      {!componentPending && !npmInstallable && !convergenceState && !supersession && (
        <HintTooltip title={updateTitle}>
          <Chip size="small" variant="outlined" color={release.tone} label={release.status} />
        </HintTooltip>
      )}
      {componentErrors[npmUpdateKey] && (
        <Alert severity="error" sx={{ width: "100%" }}>
          {componentErrors[npmUpdateKey]}
        </Alert>
      )}
    </Stack>
  );
}

function MachineCardHeader({
  machine,
  presence,
  projectWorkspaces,
  zedComponent,
  onDelete,
}: {
  machine: MachineItem;
  presence: ReturnType<typeof machinePresencePresentation>;
  projectWorkspaces: MachineItem["workspaces"];
  zedComponent: MachineComponentItem | undefined;
  onDelete: () => void;
}): React.JSX.Element {
  return (
    <>
      <Stack direction="row" alignItems="center" spacing={1.25}>
        <StatusDot status={presence.indicator} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="baseline" flexWrap="wrap" useFlexGap>
            <Typography fontWeight={740}>{machine.display_name}</Typography>
            <Typography variant="caption" color="text.secondary">
              {machine.platform} · {machine.architecture}
              {machine.local ? " · Local server" : ""}
            </Typography>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.1 }}>
            {machine.workspaces.length} workspace
            {machine.workspaces.length === 1 ? "" : "s"} · {machine.active_sessions} active session
            {machine.active_sessions === 1 ? "" : "s"}
            {` · ${machine.capacity.max_sessions} max`}
          </Typography>
        </Box>
        <Tooltip title="Delete from this Cowboy Service">
          <IconButton size="small" aria-label={`Delete ${machine.display_name}`} onClick={onDelete}>
            <DeleteOutline fontSize="small" />
          </IconButton>
        </Tooltip>
        <Chip
          size="small"
          label={
            machine.schedulable ? "Ready" : machine.capacity.draining ? "Draining" : presence.label
          }
          color={machine.schedulable ? "success" : "default"}
          sx={{ fontWeight: 650 }}
        />
      </Stack>
      <Stack spacing={0.75}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="overline" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>
            Projects
          </Typography>
          <HintTooltip
            title={
              projectWorkspaces.length > 0 && (
                <Stack
                  component="span"
                  spacing={0.5}
                  sx={{ maxHeight: "50dvh", overflowY: "auto", overflowWrap: "anywhere" }}
                >
                  {projectWorkspaces.map((workspace) => (
                    <Box component="span" key={workspace.id}>
                      {workspace.display_name}
                      {machine.picker_hidden_workspaces?.includes(workspace.id) && (
                        <Typography variant="caption" component="span" display="block">
                          Hidden from pickers
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Stack>
              )
            }
          >
            <Chip
              size="small"
              variant="outlined"
              label={`${projectWorkspaces.length} project${projectWorkspaces.length === 1 ? "" : "s"}`}
            />
          </HintTooltip>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="overline" color="text.secondary" sx={{ width: 72, flexShrink: 0 }}>
            Integrations
          </Typography>
          <Chip
            size="small"
            variant="outlined"
            color={
              zedComponent?.state === "active"
                ? "success"
                : zedComponent?.state === "failed"
                  ? "error"
                  : "default"
            }
            label={`Code intelligence · ${zedComponent?.state === "active" ? "ready" : zedComponent?.state === "failed" ? "error" : "unavailable"}`}
          />
        </Stack>
      </Stack>
    </>
  );
}
