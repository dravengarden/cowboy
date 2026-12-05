// Layer 2: the create form's "Prefer Sol for delegated work" toggle (design
// D3/D9). It is preselected from the owner default; only a choice made in
// the form becomes an explicit `sol_delegation` value.

import { useEffect, useState } from "react";
import {
  createSolDelegationChecked,
  createSolDelegationField,
  solDelegationEligibleModel,
} from "./solDelegationModel";
import { useDelegationPreferences } from "./useDelegationPreferences";

export interface CreateSolDelegationController {
  /** The selected agent and model can prefer Sol: show the toggle. */
  offered: boolean;
  checked: boolean;
  /** The owner default is still loading and nothing was chosen. */
  loading: boolean;
  /** A choice was made in this form. */
  touched: boolean;
  caption: string;
  /** Spread into the creation request. */
  field: { sol_delegation?: boolean };
  setChecked: (value: boolean) => void;
}

export function createSolDelegationCaption(
  touched: boolean,
  ownerDefault: boolean | null | undefined,
): string {
  if (touched) return "For this session only. Your default stays as it is.";
  if (ownerDefault === null) return "Your default could not be loaded. This session uses the setting shown.";
  return "Follows your default in Settings → Delegation.";
}

export function useCreateSolDelegation({
  open,
  session,
  provider,
  model,
}: {
  /** The create sheet is open: a new opening starts from the default. */
  open: boolean;
  /** The Session variant is selected: read the owner default. */
  session: boolean;
  provider: string;
  model: string | null;
}): CreateSolDelegationController {
  const { preferSol } = useDelegationPreferences(open && session);
  const [override, setOverride] = useState<boolean | undefined>();
  useEffect(() => {
    if (open) setOverride(undefined);
  }, [open]);
  const offered = solDelegationEligibleModel(provider, model);
  const state = { offered, override, ownerDefault: preferSol };
  return {
    offered,
    checked: createSolDelegationChecked(state),
    loading: preferSol === undefined && override === undefined,
    touched: override !== undefined,
    caption: createSolDelegationCaption(override !== undefined, preferSol),
    field: createSolDelegationField(state),
    setChecked: setOverride,
  };
}
