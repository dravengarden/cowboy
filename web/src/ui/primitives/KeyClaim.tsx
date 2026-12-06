import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

/**
 * Key claims (requirements L74): the innermost focused owner of a key wins.
 * While a focused element uses a key itself (a search field clears on `Esc`,
 * the Vim editor leaves Insert on `Esc`), every keycap for that key outside
 * it draws `inactive`, so the screen never shows two live `Esc`s.
 *
 * A `KeyClaim` registers its keys while `active` (normally: it has focus).
 * For each key the owner is the deepest active claim (ties: the latest);
 * keycaps inside the owner keep their state, keycaps elsewhere showing that
 * key go inactive. Pure presentation: the claimer still has to consume the
 * key event itself (stopPropagation) — the claim only keeps the screen honest
 * about which `Esc` will fire.
 *
 * Claims live in the nearest `KeyClaimRoot` (one per app shell; one per card
 * on a Storybook board, so cards never dim each other). Without a root they
 * share one page-wide store.
 */

export interface Claim {
  readonly id: string;
  readonly keys: readonly string[];
  /** Nesting depth of the claimer (number of enclosing claims). */
  readonly depth: number;
}

class ClaimStore {
  private claims: readonly Claim[] = [];
  private readonly listeners = new Set<() => void>();
  readonly subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  readonly snapshot = (): readonly Claim[] => this.claims;
  add(claim: Claim): void {
    this.claims = [...this.claims, claim];
    this.emit();
  }
  remove(claim: Claim): void {
    this.claims = this.claims.filter((c) => c !== claim);
    this.emit();
  }
  private emit(): void {
    for (const l of this.listeners) l();
  }
}

const PAGE_STORE = new ClaimStore();
const ClaimStoreContext = createContext<ClaimStore>(PAGE_STORE);
const ClaimChainContext = createContext<readonly string[]>([]);

/** An isolated claim world: claims inside never affect keycaps outside. */
export function KeyClaimRoot({ children }: { children: ReactNode }): React.JSX.Element {
  const [store] = useState(() => new ClaimStore());
  return (
    <ClaimStoreContext.Provider value={store}>
      <ClaimChainContext.Provider value={[]}>{children}</ClaimChainContext.Provider>
    </ClaimStoreContext.Provider>
  );
}

/** Normalises the spellings keycaps use for the same physical key. */
export function claimKey(keys: string): string {
  const k = keys.trim();
  if (/^(esc|escape)$/i.test(k)) return "Esc";
  if (/^(↵|⏎|enter|return)$/i.test(k)) return "↵";
  return k;
}

/**
 * The physical keys one keycap label stands for: compound labels list
 * alternatives (`h/Esc`, `l/↵`, `J/K`); `/` alone and chords ending in `/`
 * (`⌘/`) are single keys.
 */
export function claimKeys(keys: string): readonly string[] {
  const parts = keys.split("/").map((p) => p.trim());
  if (parts.length > 1 && parts.every((p) => p.length > 0)) return parts.map(claimKey);
  return [claimKey(keys)];
}

/** The claim that owns `key` right now: deepest first, then the latest. */
export function claimOwner(claims: readonly Claim[], key: string): Claim | undefined {
  let owner: Claim | undefined;
  for (const c of claims) {
    if (!c.keys.includes(key)) continue;
    if (owner === undefined || c.depth >= owner.depth) owner = c;
  }
  return owner;
}

/**
 * Pure resolution of one keycap label against the active claims, given the
 * claims it sits inside (`chain`).
 * - `claimed`: some key of the label is owned by a claim the keycap is not in.
 * - `owned`: some key of the label is currently claimed at all.
 */
export function resolveClaim(
  claims: readonly Claim[],
  chain: readonly string[],
  keys: string,
): { claimed: boolean; owned: boolean } {
  let claimed = false;
  let owned = false;
  if (claims.length === 0) return { claimed, owned };
  for (const key of claimKeys(keys)) {
    const owner = claimOwner(claims, key);
    if (!owner) continue;
    owned = true;
    if (!chain.includes(owner.id)) claimed = true;
  }
  return { claimed, owned };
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
  const store = useContext(ClaimStoreContext);
  const chain = useContext(ClaimChainContext);
  const joined = keys.flatMap(claimKeys).join("\u0000");
  const depth = chain.length;
  useEffect(() => {
    if (!active) return;
    const claim: Claim = { id, keys: joined.split("\u0000"), depth };
    store.add(claim);
    return () => store.remove(claim);
  }, [active, id, joined, depth, store]);
  return <ClaimChainContext.Provider value={[...chain, id]}>{children}</ClaimChainContext.Provider>;
}

/** Claim state of a keycap label in its current tree position. */
export function useKeyClaim(keys: string): { claimed: boolean; owned: boolean } {
  const store = useContext(ClaimStoreContext);
  const all = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const chain = useContext(ClaimChainContext);
  return resolveClaim(all, chain, keys);
}

/** True when another (focused) owner has claimed this keycap's key. */
export function useKeyClaimed(keys: string): boolean {
  return useKeyClaim(keys).claimed;
}
