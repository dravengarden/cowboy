// The parent's side of the scripted HTML shell protocol (docs/widget-html.md
// §5, §10), without a browser: the frame host (htmlAppHost.ts) feeds it the
// frame's `load` events, window and port messages and a one-second tick, and
// carries out what it asks. Handshake, generation, nonce, flood and heartbeat
// follow phase B (docs/widget-apps-dom.md §4-§5) with the HTML message names,
// so a `dom_app` shell can never pair with an HTML host.

import type { HtmlHostContext } from "./hostStyles";

export const READY_TIMEOUT_MS = 5000;
export const WRITTEN_TIMEOUT_MS = 10_000;
export const MISSED_HEARTBEATS = 3;
export const PORT_MESSAGES_PER_SECOND = 30;
/** Guest sends per open (§10): extra sends are dropped and counted. */
export const SENDS_PER_WINDOW = 3;
export const SEND_WINDOW_MS = 30_000;
export const SEND_CHARS = 2000;

export type HtmlAppStart = {
  /** The version's source, already checked against its sha256. */
  html: string;
  /** `[hostCss, frameCss?]` (§5 step 1). */
  styles: string[];
  context: HtmlHostContext;
};

export type HtmlAppOutput = {
  /** Answer the shell's ready with a fresh port bound to these ids. */
  openPort: (nonce: string, generation: string) => void;
  post: (message: Record<string, unknown>) => void;
  /** Remove the frame for good; `reason` is person-readable. */
  end: (reason: string) => void;
  written: () => void;
  send: (text: string) => void;
  key: (key: "Escape") => void;
  displayMode: (mode: "inline" | "fullscreen") => void;
};

export type HtmlAppPhase = "loading" | "verifying" | "booting" | "running" | "ended";

export class HtmlAppProtocol {
  phase: HtmlAppPhase = "loading";
  /** Guest sends dropped by the bound (§10), for the suite and the stage. */
  droppedSends = 0;
  #loads = 0;
  #writing = false;
  #extraLoad = false;
  #handshaken = false;
  #missed = 0;
  #ping = 0;
  #windowStart = 0;
  #windowCount = 0;
  #sends: number[] = [];
  readonly #startedAt: number;
  #bootedAt = 0;

  constructor(
    private readonly start: HtmlAppStart,
    private readonly out: HtmlAppOutput,
    private readonly ids: { nonce: string; generation: string },
    private readonly now: () => number,
  ) {
    this.#startedAt = now();
    this.#windowStart = this.#startedAt;
  }

  /** Stops the document; idempotent. */
  stop(reason: string): void {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.out.end(reason);
  }

  /** The frame's `load`. The first is the shell; exactly one more is the
   *  written document's, and only after the shell said `writing` (§5 step
   *  2). Any other is a navigation, which revokes this generation. */
  load(): void {
    if (this.phase === "ended") return;
    this.#loads += 1;
    if (this.#loads === 1) return;
    if (this.#writing && !this.#extraLoad) {
      this.#extraLoad = true;
      return;
    }
    this.stop("This app stopped: it tried to navigate.");
  }

  /** A message on the parent window from this frame's window. Exactly one
   *  `cowboy-html-ready` from the opaque document; anything else through the
   *  window bypasses the port and removes the app (§5). */
  windowMessage(origin: string, data: unknown): void {
    if (this.phase === "ended") return;
    const t = (data as { t?: unknown } | null)?.t;
    if (this.#handshaken || origin !== "null" || t !== "cowboy-html-ready") {
      this.stop("This app stopped: it sent unexpected messages.");
      return;
    }
    this.#handshaken = true;
    this.phase = "verifying";
    this.out.openPort(this.ids.nonce, this.ids.generation);
  }

  /** A message on the verified port. */
  port(message: unknown): void {
    if (this.phase === "ended") return;
    const now = this.now();
    if (now - this.#windowStart >= 1000) {
      this.#windowStart = now;
      this.#windowCount = 0;
    }
    if ((this.#windowCount += 1) > PORT_MESSAGES_PER_SECOND) {
      this.stop("This app stopped: it sent messages too fast.");
      return;
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      this.stop("This app sent malformed data.");
      return;
    }
    const data = message as Record<string, unknown>;
    if (this.phase === "verifying") {
      if (
        data["t"] !== "nonce" ||
        data["nonce"] !== this.ids.nonce ||
        data["generation"] !== this.ids.generation
      ) {
        this.stop("The app could not be verified.");
        return;
      }
      this.phase = "booting";
      this.#bootedAt = now;
      this.out.post({ t: "boot", ...this.start });
      return;
    }
    switch (data["t"]) {
      case "pong":
        this.#missed = 0;
        return;
      case "writing":
        this.#writing = true;
        return;
      case "written":
        if (this.phase === "booting") {
          this.phase = "running";
          this.out.written();
        }
        return;
      case "send":
        if (typeof data["text"] === "string") this.#send(data["text"], now);
        return;
      case "key":
        if (data["key"] === "Escape") this.out.key("Escape");
        return;
      case "display-mode":
        if (data["mode"] === "inline" || data["mode"] === "fullscreen") {
          this.out.displayMode(data["mode"]);
        }
        return;
      case "error":
        this.stop(`This app stopped: ${String(data["text"]).slice(0, 200)}`);
        return;
      default:
        this.stop("This app sent malformed data.");
    }
  }

  /** A context update (theme, viewport, scale): never a restart (§10). */
  context(context: HtmlHostContext, hostCss: string): void {
    if (this.phase === "running") this.out.post({ t: "context", context, hostCss });
  }

  /** Once a second: timeouts, then the heartbeat. */
  tick(): void {
    if (this.phase === "ended") return;
    const now = this.now();
    if (this.phase === "loading" || this.phase === "verifying") {
      if (now - this.#startedAt >= READY_TIMEOUT_MS) this.stop("The app did not start in time.");
      return;
    }
    if (this.phase === "booting") {
      if (now - this.#bootedAt >= WRITTEN_TIMEOUT_MS)
        this.stop("The app did not finish loading in time.");
      return;
    }
    if ((this.#missed += 1) > MISSED_HEARTBEATS) this.stop("This app stopped responding.");
    else this.out.post({ t: "ping", n: (this.#ping += 1) });
  }

  #send(text: string, now: number): void {
    this.#sends = this.#sends.filter((at) => now - at < SEND_WINDOW_MS);
    if (this.#sends.length >= SENDS_PER_WINDOW) {
      this.droppedSends += 1;
      return;
    }
    this.#sends.push(now);
    this.out.send(text.slice(0, SEND_CHARS));
  }
}
