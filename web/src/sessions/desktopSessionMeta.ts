import { compactModelToken } from "../modelPresentation";
import { contextModel } from "../modelUsage";
import { providerName } from "../providerPresentation";
import type { SessionMeta } from "../protocol";
import { sessionMachinePresentation } from "../sessionExecution";

export const compactSessionModelLabel = compactModelToken;

export interface DesktopSessionMetaPresentation {
  label: string;
  machineLabel?: string | undefined;
  modelLabel?: string | undefined;
  tooltipTitle: string;
  tooltipDetail: string;
  unavailable: boolean;
}

/** Compact Line 2 machine + model metadata (e.g. `hawk neon`, `ovh → hawk opus`).
 * Full route and raw model stay in the hover tooltip. */
export function compactDesktopSessionMeta(
  session: SessionMeta,
  configuredModel: string | undefined,
): DesktopSessionMetaPresentation | null {
  const machine = sessionMachinePresentation(session);
  const rawModel = configuredModel?.trim() || contextModel(session)?.trim() || "";
  const compactMachine = machine.visible ? machine.label.toLowerCase() : "";
  const compactModel = compactSessionModelLabel(rawModel);
  const label = [compactMachine, compactModel].filter(Boolean).join(" ");
  if (!label) return null;
  const fullModel =
    rawModel ||
    providerName(session.provider, session.provider_version, session.provider_generation_digest);
  return {
    label,
    machineLabel: compactMachine || undefined,
    modelLabel: compactModel || undefined,
    tooltipTitle: machine.visible ? `${machine.label} · ${fullModel}` : fullModel,
    tooltipDetail: machine.description,
    unavailable: machine.unavailable,
  };
}
