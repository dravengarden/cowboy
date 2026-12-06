import { createContext, useContext, useEffect, useId, useSyncExternalStore, type ReactNode } from "react";

/**
 * Key claims (requirements L74): the innermost focused owner of a key wins.
 * While a focused element uses a key itself (a search field clears on `Esc`,
 * the Vim editor leaves Insert on `Esc`), every keycap for that key outside
 * it draws `inactive`, so the screen never shows two live `Esc`s.
 *
 * A `KeyClaim` registers its keys while `active` (normally: it has focus).
 * Keycaps inside the claimer keep their state; keycaps elsewhere showing a
 * claimed key go inactive. Pure presentation: the claimer still has to
 * consume the key event itself (stopPropagation) — the claim only keeps the
 * screen honest about which `Esc` will fire.
 */

type Claim = { readonly id: string; readonly keys: readonly string[] };

let claims: readonly Claim[] = [];
const listeners = new Set<() => void>();
function emit(): void {
  for (const l of listeners) l();
}
function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
function snapshot(): readonly Claim[] {
  return claims;
}

const ClaimChainContext = createContext<readonly string[]>([]);

/** Normalises the spellings keycaps use for the same physical key. */
export function claimKey(keys: string): string {
  const k = keys.trim();
  if (/^(esc|escape)$/i.test(k)) return "Esc";
  if (/^(↵|enter|return)$/i.test(k)) return "↵";
  return k;
}

export function KeyClaim({
  keys,
  active,
  children,
}: {
  keys: readonly string[];
  active: boolean;
  children: ReactNode;
}): React.JSX.Element {
  const id = useId();
  const chain = useContext(ClaimChainContext);
  const joined = keys.map(claimKey).join("\u0000");
  useEffect(() => {
    if (!active) return;
    const claim: Claim = { id, keys: joined.split("\u0000") };
    claims = [...claims, claim];
    emit();
    return () => {
      claims = claims.filter((c) => c !== claim);
      emit();
    };
  }, [active, id, joined]);
  return <ClaimChainContext.Provider value={[...chain, id]}>{children}</ClaimChainContext.Provider>;
}

/** True when another (focused) owner has claimed this keycap's key. */
export function useKeyClaimed(keys: string): boolean {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  const chain = useContext(ClaimChainContext);
  if (all.length === 0) return false;
  const key = claimKey(keys);
  return all.some((c) => c.keys.includes(key) && !chain.includes(c.id));
}
