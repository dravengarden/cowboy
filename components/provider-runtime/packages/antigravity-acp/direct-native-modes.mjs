// ACP's virtual full-access choice belongs to Cowboy, not agy. Keep its
// native mode (the proxy's modes map) separate from the owner's permission
// choice, so a vendor "default" update cannot undo a local bypass selection.
import { BYPASS_PERMISSIONS } from "./direct-native-policy.mjs";
import { isUnrestrictedMode } from "./plan-gate.mjs";

const BYPASS_OPTION = Object.freeze({
  value: BYPASS_PERMISSIONS,
  name: "Bypass permissions",
  description: "Approve all edits, commands, and tools without asking.",
});
const BYPASS_MODE = {
  id: BYPASS_OPTION.value,
  name: BYPASS_OPTION.name,
  description: BYPASS_OPTION.description,
};
const NATIVE_MODES = [
  { id: "default", name: "Default" },
  { id: "accept-edits", name: "Accept edits" },
  { id: "auto", name: "Auto" },
  { id: "plan", name: "Plan" },
];

export function resetDirectNativeMode(proxy) {
  proxy.directNativePermissionMode = undefined;
  proxy.directNativeExplicitMode = false;
  proxy.directNativeConfigOptions = [];
  proxy.directNativeModeOption = undefined;
  proxy.directNativeAvailableModes = undefined;
}

export function directNativePermissionMode(nativeMode, bypass) {
  if (!isUnrestrictedMode(nativeMode)) return "plan";
  return bypass ? BYPASS_PERMISSIONS : nativeMode;
}

export function canSelectBypassLocally(nativeMode) {
  return isUnrestrictedMode(nativeMode);
}

function modeChoices(options) {
  return (Array.isArray(options) ? options : []).flatMap((option) =>
    Array.isArray(option?.options)
      ? modeChoices(option.options)
      : typeof option?.value === "string" && option.value !== BYPASS_PERMISSIONS
        ? [option]
        : [],
  );
}

function rememberOptions(proxy, result) {
  if (Array.isArray(result.configOptions)) {
    proxy.directNativeConfigOptions = result.configOptions;
    const mode = result.configOptions.find((option) => option?.id === "mode");
    if (mode) {
      proxy.directNativeModeOption = mode;
      const choices = modeChoices(mode.options);
      if (choices.length) {
        proxy.directNativeAvailableModes = choices.map(({ value, name, description }) => ({
          id: value,
          name,
          description,
        }));
      }
    }
  }
  if (Array.isArray(result.modes?.availableModes)) {
    const nativeModes = result.modes.availableModes.filter(
      (mode) => mode?.id !== BYPASS_PERMISSIONS,
    );
    if (nativeModes.length) proxy.directNativeAvailableModes = nativeModes;
  }
}

function choices(proxy) {
  const modes = proxy.directNativeAvailableModes ?? NATIVE_MODES;
  // agy normally reports these three modes. Older ACP replies may omit
  // the lists; keep its supported controls available in that case as well.
  const config = modeChoices(proxy.directNativeModeOption?.options);
  return {
    modes: [BYPASS_MODE, ...modes],
    options: [
      BYPASS_OPTION,
      ...(config.length ? config : modes.map(({ id, ...mode }) => ({ value: id, ...mode }))),
    ],
  };
}

function configOptions(proxy, current, options) {
  const modeOption = {
    id: "mode",
    name: "Mode",
    category: "mode",
    ...proxy.directNativeModeOption,
    type: "select",
    options,
    currentValue: current,
  };
  const known = proxy.directNativeConfigOptions ?? [];
  return known.some((option) => option?.id === "mode")
    ? known.map((option) => (option?.id === "mode" ? modeOption : option))
    : [...known, modeOption];
}

/** Keep all of agy's other choices/metadata, augmenting only the mode surfaces. */
export function presentDirectNativeModes(proxy, result, { opening = false, config = false } = {}) {
  rememberOptions(proxy, result);
  const current = proxy.directNativePermissionMode ?? "plan";
  const { modes, options } = choices(proxy);
  const shown = { ...result };
  if (opening || result.modes) {
    shown.modes = { ...result.modes, availableModes: modes, currentModeId: current };
  }
  if (opening || config || Array.isArray(result.configOptions)) {
    shown.configOptions = configOptions(proxy, current, options);
  }
  if (result.sessionUpdate === "current_mode_update" || typeof result.currentModeId === "string") {
    shown.currentModeId = current;
  }
  return shown;
}

export function notifyDirectNativeMode(proxy, sessionId) {
  const { modes, configOptions } = presentDirectNativeModes(proxy, {}, { opening: true });
  for (const update of [
    { sessionUpdate: "current_mode_update", currentModeId: modes.currentModeId },
    { sessionUpdate: "config_option_update", configOptions },
  ]) {
    proxy.client({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
  }
}

export function preferredNativeWritableMode(proxy) {
  return (proxy.directNativeAvailableModes ?? NATIVE_MODES).some(({ id }) => id === "auto")
    ? "auto"
    : "default";
}

// Never pass the virtual mode to agy.
export function prepareDirectNativeModeSwitch(proxy, requested, forwarded) {
  requested.permissionMode = requested.mode;
  if (requested.mode !== BYPASS_PERMISSIONS) return false;
  const native = proxy.effectiveMode(requested.sessionId);
  const preferred = preferredNativeWritableMode(proxy);
  if (native === "auto" || (preferred === "default" && canSelectBypassLocally(native))) return true;
  requested.mode = preferred;
  if (forwarded.method === "session/set_mode") forwarded.params.modeId = preferred;
  else forwarded.params.value = preferred;
  return false;
}
