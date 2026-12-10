import { persisted } from "@cowboy/state-store";

/** A Desktop presentation preference, never part of session or folder state. */
export const sidebarPeekMode = persisted("cowboy:sidebar-peek", false, {
  serialize: (on) => (on ? "1" : "0"),
  deserialize: (value) => value === "1",
});

// The legacy Sessions list also accepts p for Order mode. Keep its key
// intact; use Vim's hover/inspect mnemonic instead.
export const SIDEBAR_PEEK_SEQUENCE = ["g", "h"] as const;
export const SIDEBAR_PEEK_KEY = SIDEBAR_PEEK_SEQUENCE.join("");
