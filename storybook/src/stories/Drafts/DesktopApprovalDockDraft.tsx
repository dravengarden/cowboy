import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  UnfoldLessRounded,
  UnfoldMoreRounded,
  GppMaybeOutlined,
  ShieldOutlined,
  WarningAmberRounded,
} from "@mui/icons-material";
import {
  Keycap,
  KeyClaim,
  LoadingMark,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type CowboyUiTokens,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import { imeOwnsKey } from "./desktopKeyOwnership";

/*
 * Conversation approval dock (FOCUS.md "Approvals"), drawn with the v4
 * primitives. It mirrors production `DesktopApprovalDockView`: docked under
 * the transcript at the pane's full width, outside the scroller (it never
 * scrolls away or moves while output streams), the subject in full monospace,
 * choices in the Provider's order and wording, each keyed by a semantic letter
 * under the answer group `␣A` (L64: `␣AY` allow once, `␣AA` always / for this
 * session, `␣AN` no, `␣AC` change course, `␣AX` never; never the tab digits),
 * the queue counted in the header, and an answer shown as taken (choices
 * disabled, the chosen one spins) until the session confirms it. Change
 * course declines and opens a text field for what to do instead (`⌘↵` sends).
 *
 * Look (L71, owner: "UX-optimal", the B card + A keys mix):
 * - A request that writes or touches production is a decision card: a risk
 *   tile and the plain-language summary first, then who · where · risk and
 *   the queue on one meta line, the command as evidence in a shell well
 *   (`$`, lines kept, long lines scroll), and an answer footer: the primary
 *   allow solid accent on the left, other allows beside it, the declines in
 *   the error tone on the right. Every choice carries its full `␣A`+letter.
 * - A read-only request is one compact row (risk glyph, Provider mark, the
 *   command on one line, the choices); `␣AE` (or the caret) expands it into
 *   the card. Change course always expands.
 * Draven Garden surfaces only: elevated panel, hairline border, no tinted
 * fill and no edge stripe.
 */

/**
 * `␣A` + letter answers the oldest waiting approval from any focus. The hub
 * owns the leader (and the which-key `␣A` layer) and dispatches this event; the
 * work stage, which owns the dock, answers. `detail.letter` is upper case.
 */
export const APPROVAL_ANSWER_EVENT = "cowboy:approval-answer";

/** `␣AE` expands a compact (read-only) request into the full card. */
export const EXPAND_LETTER = "E";

/** Provider option kinds with a fixed answer letter (L64). */
export type AnswerKind = "allow_once" | "allow_always" | "reject_once" | "change_course" | "reject_always";

/** The same letter means the same thing for every Provider. */
export const ANSWER_KIND_LETTER: Record<AnswerKind, string> = {
  allow_once: "Y",
  allow_always: "A",
  reject_once: "N",
  change_course: "C",
  reject_always: "X",
};

/**
 * Letters for a request's choices, in order: a known kind takes its fixed
 * letter; any other option takes the first free letter of its own label
 * (then the first free letter of the alphabet).
 */
export function answerLetters(
  choices: readonly { readonly label: string; readonly kind?: AnswerKind | undefined }[],
): string[] {
  const used = new Set<string>();
  const out: (string | null)[] = choices.map((c) => {
    const letter = c.kind ? ANSWER_KIND_LETTER[c.kind] : null;
    if (letter && !used.has(letter)) {
      used.add(letter);
      return letter;
    }
    return null;
  });
  // `E` expands a compact request (L71); G J K Z M navigate the attention
  // banner (L78). None of them is ever an answer.
  for (const reserved of [EXPAND_LETTER, "G", "J", "K", "Z", "M"]) used.add(reserved);
  return out.map((letter, i) => {
    if (letter) return letter;
    const label = (choices[i]?.label ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    const free = [...label, ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].find((ch) => !used.has(ch)) ?? "?";
    used.add(free);
    return free;
  });
}

/** What the hub needs to label `␣A` in which-key and the status line. */
export interface ApprovalWaiting {
  /** Every waiting request, snoozed ones included (status-bar chip). */
  readonly count: number;
  readonly title: string;
  readonly choices: readonly { readonly letter: string; readonly label: string }[];
  /** Where `␣A` lands (L78): the visible session's dock, or Peek in the banner. */
  readonly target?: "dock" | "banner" | undefined;
  /** Requests in the banner (not snoozed); enables `␣AG` `␣AJ` `␣AK` `␣AZ`. */
  readonly elsewhere?: number | undefined;
  /** Session the banner's request belongs to, for `␣AG`'s label. */
  readonly elsewhereLabel?: string | undefined;
}

export type ApprovalRisk = "read" | "write" | "production";

const RISK_ORDER: Record<ApprovalRisk, number> = { read: 0, write: 1, production: 2 };

const PRODUCTION_RE =
  /\b(prod|production)\b|--remote\b|\bdeploy\b|\bmigrat|terraform apply|kubectl (apply|delete)|sys-activate/;

/** Read-only commands; a segment is `read` only when it is one of these. */
const READ_RE =
  /^(cat|ls|rg|grep|head|tail|wc|find|journalctl|git (status|diff|log|show))(\s|$)/;

/** Flags that turn an otherwise read-only command into a write. */
const WRITE_FLAG_RE =
  /(^|\s)(-delete|-exec(dir)?|-ok(dir)?|-fprint\w*|-fls|-i|--in-place|-o|--output(=|\s))(\s|$)/;

/** One simple command (no chaining) → its tier. */
function classifySegment(segment: string): ApprovalRisk {
  // Strip leading env assignments, `sudo`, `env`, `time`, `nohup`, `command`.
  let s = segment.trim();
  let elevated = false;
  for (;;) {
    const next = s
      .replace(/^[a-z_][a-z0-9_]*=\S*\s+/i, "")
      .replace(/^(env|time|nohup|command|exec|nice)\s+/, "");
    const sudo = next.replace(/^(sudo|doas)(\s+-\S+)*\s+/, "");
    if (sudo !== next) elevated = true;
    if (sudo === s) break;
    s = sudo;
  }
  if (s === "") return "read";
  if (PRODUCTION_RE.test(s)) return "production";
  if (elevated) return "write";
  if (READ_RE.test(s) && !WRITE_FLAG_RE.test(s)) return "read";
  return "write";
}

/**
 * Coarse risk tier from the subject (L71). Production wins over write, write
 * over read; anything unrecognised is a write (never under-warn). A shell
 * compound (`;` `&&` `||` `|` `&`, newlines) takes the highest tier of its
 * parts, and redirections, command substitution, `sudo` or any unknown
 * command can never be read-only.
 */
export function classifyApprovalRisk(subject: string): ApprovalRisk {
  const s = subject.toLowerCase().trim();
  // Nothing to judge is never read-only (never under-warn, L-10).
  if (s === "") return "write";
  if (PRODUCTION_RE.test(s)) return "production";
  // Delegation requests that are read-only by declaration (no shell syntax;
  // a newline is a command separator too).
  // Only a `delegate` invocation can declare itself read-only: a trailing
  // `--tools read-only` on any other command is just an argument (L-10).
  if (/^delegate\s(.*\s)?--tools read-only(\s|$)/.test(s) && !/[;&|<>`\n\r]|\$\(/.test(s)) return "read";
  // Command substitution, process substitution, heredocs and output
  // redirection can write anywhere: never read-only. (`2>&1` and `>/dev/null`
  // only discard output, so they don't count.)
  // `/dev/null` must end the word: `>/dev/null.evil` is a real file.
  const withoutBenign = s.replace(/\d?>\s*&\s*\d(?=$|\s)|\d?>>?\s*\/dev\/null(?=$|[\s;&|])/g, " ");
  let floor: ApprovalRisk = "read";
  if (/`|\$\(|[<>]\(|<<|>|\btee\b|\bxargs\b/.test(withoutBenign)) floor = "write";
  const segments = withoutBenign.split(/\|\||&&|[;|&\n]/);
  return segments.reduce<ApprovalRisk>((max, part) => {
    const risk = classifySegment(part);
    return RISK_ORDER[risk] > RISK_ORDER[max] ? risk : max;
  }, floor);
}

export function riskMeta(risk: ApprovalRisk, tokens: CowboyUiTokens) {
  if (risk === "read")
    return { label: "Read-only", tone: tokens.tones.success, Icon: ShieldOutlined };
  if (risk === "write") return { label: "Writes", tone: tokens.tones.warning, Icon: GppMaybeOutlined };
  return { label: "Production", tone: tokens.tones.error, Icon: WarningAmberRounded };
}

export interface DockChoice {
  readonly id: string;
  readonly label: string;
  /** Provider option kind; picks the answer letter (L64). */
  readonly kind?: AnswerKind | undefined;
  readonly primary?: boolean | undefined;
  readonly reject?: boolean | undefined;
}

export interface DockRequest {
  readonly key: string;
  readonly kind: "permission" | "call";
  readonly title: string;
  /** Provider brand mark (keeps its colours in every theme, L59). */
  readonly mark?: React.ReactNode | undefined;
  /** Shell command or delegation request, shown in full. */
  readonly subject: string;
  /** Plain-language summary; falls back to the title. */
  readonly summary?: string | undefined;
  /** Agent name and where it runs, for the meta line. */
  readonly agent?: string | undefined;
  readonly where?: string | undefined;
  /** Risk tier; classified from the subject when absent. */
  readonly risk?: ApprovalRisk | undefined;
  readonly choices: readonly DockChoice[];
}

/**
 * Provider wording for a tool permission. The wire fixture carries generic
 * options; production uses `permission_request.options` verbatim, so these
 * stand in for what each Provider actually sends.
 */
export function providerPermissionChoices(provider: string): DockChoice[] {
  switch (provider) {
    case "claude-code":
      return [
        { id: "allow_once", kind: "allow_once", label: "Yes", primary: true },
        { id: "allow_always", kind: "allow_always", label: "Yes, and don't ask again for this command" },
        {
          id: "reject_once",
          kind: "change_course",
          label: "No, tell Claude what to do differently",
          reject: true,
        },
      ];
    case "codex":
      return [
        { id: "allow_once", kind: "allow_once", label: "Approve once", primary: true },
        { id: "allow_always", kind: "allow_always", label: "Approve for session" },
        { id: "reject_once", kind: "reject_once", label: "Deny", reject: true },
      ];
    case "antigravity":
      return [
        { id: "allow_once", kind: "allow_once", label: "Allow once", primary: true },
        { id: "allow_always", kind: "allow_always", label: "Always allow in this conversation" },
        { id: "reject_once", kind: "reject_once", label: "Deny", reject: true },
      ];
    default:
      return [
        { id: "allow_once", kind: "allow_once", label: "Allow once", primary: true },
        { id: "reject_once", kind: "reject_once", label: "Deny", reject: true },
      ];
  }
}

export function ConversationApprovalDock({
  request,
  position,
  total,
  takenId,
  focused,
  courseOpen,
  onAnswer,
  onSendCourse,
  onCancelCourse,
  framing = "dock",
}: {
  request: DockRequest;
  /** 1-based index of the shown request in the waiting queue. */
  position: number;
  total: number;
  takenId: string | null;
  /** Briefly highlighted when `A` in the Agents list brought it forward. */
  focused: boolean;
  /** Change course picked: the dock asks what to do instead. */
  courseOpen: boolean;
  onAnswer: (choiceId: string) => void;
  onSendCourse: (text: string) => void;
  onCancelCourse: () => void;
  /**
   * `peek`: the attention banner expanded in place (L78). Always the full
   * card (never the read-only row), no `␣AE`, flush inside the banner.
   */
  framing?: "dock" | "peek" | undefined;
}): React.JSX.Element {
  const peek = framing === "peek";
  const tokens = useUiTokens();
  const busy = takenId !== null;
  const letters = answerLetters(request.choices);
  const risk = request.risk ?? classifyApprovalRisk(request.subject);
  const meta = riskMeta(risk, tokens);
  const [expanded, setExpanded] = useState(false);
  /**
   * Space first, fold only when short (L63): the row is used while it fits;
   * once its content overflows (the command would drop under ~10 characters
   * or a choice would clip) the request draws as the card instead, and tries
   * the row again once the dock is wider than where it overflowed.
   */
  const [rowTooTightAt, setRowTooTightAt] = useState<number | null>(null);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const subjectRef = useRef<HTMLSpanElement | null>(null);
  const compact = !peek && risk === "read" && !expanded && !courseOpen && rowTooTightAt === null;
  useLayoutEffect(() => {
    const outer = outerRef.current;
    if (!outer || risk !== "read") return;
    const check = () => {
      const width = outer.clientWidth;
      if (rowTooTightAt !== null) {
        if (width > rowTooTightAt + 24) setRowTooTightAt(null);
        return;
      }
      const row = rowRef.current;
      const subject = subjectRef.current;
      if (!row) return;
      const em = parseFloat(getComputedStyle(row).fontSize) || 10;
      const clipped = row.scrollWidth > row.clientWidth + 1;
      const squeezed = subject !== null && subject.clientWidth < em * 10;
      if (clipped || squeezed) setRowTooTightAt(width);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(outer);
    // A font-scale change (root `font-size` on <html>) resizes the row
    // without resizing the dock: re-measure then too (S-02).
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class", "data-font-scale"] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [risk, rowTooTightAt, compact]);
  const [course, setCourse] = useState("");
  const [courseFocused, setCourseFocused] = useState(false);
  const courseRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (courseOpen) courseRef.current?.focus();
  }, [courseOpen]);
  useEffect(() => {
    if (peek) return undefined;
    const onKey = (e: Event) => {
      const letter = (e as CustomEvent<{ letter?: string }>).detail?.letter;
      if (letter?.toUpperCase() === EXPAND_LETTER) setExpanded((v) => !v);
    };
    window.addEventListener(APPROVAL_ANSWER_EVENT, onKey);
    return () => window.removeEventListener(APPROVAL_ANSWER_EVENT, onKey);
  }, [peek]);

  const waiting = total > 1 ? `${String(position)} of ${String(total)} waiting` : null;
  const frameSx = {
    fontFamily: UI_FONT_FAMILY.ui,
    minWidth: 0,
    bgcolor: tokens.surface.elevated,
    border: `1px solid ${focused ? tokens.accent.main : tokens.border.strong}`,
    borderRadius: `${String(UI_RADIUS.panel)}px`,
    boxShadow: focused
      ? `0 0 0 3px ${tokens.accent.focusHalo}, ${peek ? "none" : tokens.shadow.panel}`
      : peek
        ? "none"
        : tokens.shadow.panel,
    transition: "box-shadow 240ms ease, border-color 240ms ease",
  } as const;

  const choiceButton = (choice: DockChoice, index: number, size: "row" | "card") => {
    const taken = takenId === choice.id;
    const primary = Boolean(choice.primary) && !choice.reject;
    const negative = Boolean(choice.reject);
    const letter = letters[index] ?? "";
    return (
      <ButtonBase
        key={choice.id}
        title={choice.label}
        data-desktop-approval-choice={letter}
        data-desktop-approval-kind={choice.kind}
        disabled={busy || courseOpen}
        onClick={() => onAnswer(choice.id)}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          flexShrink: size === "row" ? 0 : 1,
          minWidth: 0,
          maxWidth: "100%",
          height: uiSize(size === "row" ? 24 : 28),
          pl: uiSize(primary ? 10 : 8),
          pr: uiSize(4),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${primary ? tokens.accent.main : "transparent"}`,
          bgcolor: primary ? tokens.accent.main : "transparent",
          color: primary
            ? tokens.accent.contrastText
            : negative
              ? tokens.tones.error.fg
              : tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.ui,
          fontSize: size === "row" ? UI_TYPE.sm : UI_TYPE.base,
          fontWeight: primary ? UI_WEIGHT.heading : negative ? UI_WEIGHT.strong : UI_WEIGHT.medium,
          whiteSpace: "nowrap",
          opacity: busy && !taken ? 0.5 : 1,
          transition: "background-color 120ms ease, border-color 120ms ease",
          // Token hover, never a filter (D-04).
          "&:hover": primary
            ? { bgcolor: tokens.accent.solidHover, borderColor: tokens.accent.solidHover }
            : { bgcolor: negative ? tokens.tones.error.bg : tokens.surface.hover },
        }}
      >
        {taken ? <LoadingMark size={11} label="Answer sent, waiting for the session" /> : null}
        <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
          {choice.label}
        </Box>
        <Keycap
          keys={`␣A${letter}`}
          size="xs"
          surface={primary ? "onSolid" : "default"}
          state={busy ? "inactive" : "available"}
        />
      </ButtonBase>
    );
  };

  const expandButton = (
    <ButtonBase
      aria-label={expanded ? "Collapse request" : "Show the full request"}
      aria-expanded={!compact}
      onClick={() => setExpanded((v) => !v)}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        flexShrink: 0,
        height: uiSize(24),
        px: uiSize(4),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        color: tokens.text.muted,
        "&:hover": { bgcolor: tokens.surface.hover },
      }}
    >
      {/* Expand in place is not a dropdown (L68): unfold, never ▾. */}
      {compact ? (
        <UnfoldMoreRounded sx={{ fontSize: uiSize(14) }} />
      ) : (
        <UnfoldLessRounded sx={{ fontSize: uiSize(14) }} />
      )}
      <Keycap keys={`␣A${EXPAND_LETTER}`} size="xs" />
    </ButtonBase>
  );

  const shell = (children: React.ReactNode) => (
    <Box
      ref={outerRef}
      data-desktop-approval-framing={framing}
      sx={{ flexShrink: 0, minWidth: 0, px: uiSize(8), pb: uiSize(8), pt: uiSize(peek ? 0 : 4) }}
    >
      {children}
    </Box>
  );

  if (compact) {
    const oneLine = request.subject
      .split("\n")
      .map((l) => l.trim().replace(/\\$/, "").trim())
      .join(" ");
    return shell(
      <Box
        ref={rowRef}
        role="group"
        aria-label={request.summary ?? request.title}
        data-desktop-approval-dock={request.kind}
        data-desktop-approval-risk={risk}
        data-desktop-approval-layout="row"
        data-approval-request={request.key}
        data-approval-focused={focused ? "true" : undefined}
        sx={{
          ...frameSx,
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          height: uiSize(38),
          pl: uiSize(10),
          pr: uiSize(5),
          overflow: "hidden",
        }}
      >
        <Box
          component="span"
          role="img"
          aria-label={meta.label}
          title={meta.label}
          sx={{ display: "inline-flex", flexShrink: 0, color: meta.tone.fg, lineHeight: 0 }}
        >
          <meta.Icon sx={{ fontSize: uiSize(14) }} />
        </Box>
        {request.mark ? (
          <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
            {request.mark}
          </Box>
        ) : null}
        <Box
          ref={subjectRef}
          component="span"
          data-desktop-approval-subject=""
          title={request.subject}
          sx={{
            flex: 1,
            minWidth: uiSize(80),
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.md,
            color: tokens.text.primary,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {oneLine}
        </Box>
        {waiting ? (
          <Text role="micro" tone="muted" sx={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
            {`${String(position)}/${String(total)}`}
          </Text>
        ) : null}
        {expandButton}
        <Box sx={{ width: "1px", alignSelf: "stretch", my: uiSize(8), bgcolor: tokens.border.subtle, flexShrink: 0 }} />
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(2), flexShrink: 0 }}>
          {request.choices.map((c, i) => choiceButton(c, i, "row"))}
        </Box>
      </Box>,
    );
  }

  const allows = request.choices
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !c.reject);
  const declines = request.choices
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => Boolean(c.reject));
  const metaLine = [request.agent, request.where].filter(Boolean).join(" · ");

  return shell(
    <Box
      role="group"
      aria-label={request.summary ?? request.title}
      data-desktop-approval-dock={request.kind}
      data-desktop-approval-risk={risk}
      data-desktop-approval-layout="card"
      data-approval-request={request.key}
      data-approval-focused={focused ? "true" : undefined}
      sx={{ ...frameSx, overflow: "hidden" }}
    >
      <Box sx={{ display: "flex", gap: uiSize(10), px: uiSize(12), pt: uiSize(11), pb: uiSize(9), minWidth: 0 }}>
        <Box
          aria-hidden="true"
          sx={{
            width: uiSize(28),
            height: uiSize(28),
            flexShrink: 0,
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: meta.tone.bg,
            color: meta.tone.fg,
            display: "grid",
            placeItems: "center",
          }}
        >
          <meta.Icon sx={{ fontSize: uiSize(15) }} />
        </Box>
        <Box sx={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: uiSize(3) }}>
          <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(8), minWidth: 0 }}>
            <Text role="section" sx={{ flex: 1, minWidth: 0 }}>
              {request.summary ?? request.title}
            </Text>
            {waiting ? (
              <Text
                role="micro"
                tone="muted"
                data-desktop-approval-waiting=""
                sx={{ flexShrink: 0, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}
              >
                {waiting}
              </Text>
            ) : null}
          </Box>
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(5), minWidth: 0 }}>
            {request.mark ? (
              <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
                {request.mark}
              </Box>
            ) : null}
            {metaLine ? (
              <Text role="micro" tone="muted" truncate sx={{ minWidth: 0 }}>
                {`${metaLine} ·`}
              </Text>
            ) : null}
            <Text role="micro" weight={UI_WEIGHT.strong} sx={{ color: meta.tone.fg, flexShrink: 0, whiteSpace: "nowrap" }}>
              {meta.label}
            </Text>
            <Box sx={{ flex: 1 }} />
            {/* No fold control on the card (owner): it only ever unfolds from the row. */}
          </Box>
        </Box>
      </Box>
      <Box sx={{ px: uiSize(12), pb: uiSize(10) }}>
        <Box
          component="pre"
          data-desktop-approval-subject=""
          sx={{
            m: 0,
            px: uiSize(10),
            py: uiSize(7),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: tokens.surface.canvas,
            border: `1px solid ${tokens.border.subtle}`,
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.md,
            lineHeight: 1.55,
            color: tokens.text.primary,
            // Shell lines keep their own breaks; a long line scrolls.
            whiteSpace: "pre",
            overflowX: "auto",
            maxHeight: "40vh",
            overflowY: "auto",
            scrollbarWidth: "thin",
            scrollbarColor: `${tokens.border.strong} transparent`,
          }}
        >
          <Box component="span" sx={{ color: tokens.text.muted, userSelect: "none" }}>
            {request.kind === "permission" ? "$ " : "› "}
          </Box>
          {request.subject}
        </Box>
      </Box>
      {courseOpen ? (
        <Box
          data-desktop-approval-course=""
          sx={{ display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0, px: uiSize(12), pb: uiSize(10) }}
        >
          <Box
            component="textarea"
            ref={courseRef}
            rows={2}
            value={course}
            placeholder="Tell the agent what to do instead"
            aria-label="Tell the agent what to do instead"
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setCourse(e.target.value)}
            onFocus={() => setCourseFocused(true)}
            onBlur={() => setCourseFocused(false)}
            onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
              // IME composition owns Enter / Esc (K-07).
              if (imeOwnsKey(e.nativeEvent)) return;
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat && course.trim()) onSendCourse(course.trim());
              } else if (e.key === "Escape" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
                e.preventDefault();
                e.stopPropagation();
                onCancelCourse();
              }
            }}
            sx={{
              resize: "vertical",
              minHeight: uiSize(44),
              px: uiSize(9),
              py: uiSize(7),
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.md,
              lineHeight: 1.5,
              color: tokens.text.primary,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.accent.softBorder}`,
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              outline: "none",
              "&:focus": { borderColor: tokens.accent.main },
              "&::placeholder": { color: tokens.text.muted },
            }}
          />
        </Box>
      ) : null}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          rowGap: uiSize(4),
          columnGap: uiSize(6),
          minWidth: 0,
          px: uiSize(10),
          py: uiSize(7),
          bgcolor: tokens.surface.subtle,
          borderTop: `1px solid ${tokens.border.subtle}`,
        }}
      >
        {courseOpen ? (
          // The open field owns Esc (Back); any outer Esc (the banner's
          // Collapse) shows inactive meanwhile (L74, one live Esc).
          // Its Esc / ⌘↵ are the field's: live only while it has focus (C-05).
          <KeyClaim keys={["Esc"]} active={courseFocused}>
            <Box sx={{ flex: 1 }} />
            <ButtonBase
              onClick={onCancelCourse}
              sx={{
                gap: uiSize(6),
                height: uiSize(28),
                pl: uiSize(8),
                pr: uiSize(4),
                borderRadius: `${String(UI_RADIUS.control)}px`,
                color: tokens.text.primary,
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.base,
                // Same weight as every non-primary approval choice.
                fontWeight: UI_WEIGHT.medium,
                "&:hover": { bgcolor: tokens.surface.hover },
              }}
            >
              Back
              <Keycap keys="Esc" size="xs" state={courseFocused ? "available" : "inactive"} />
            </ButtonBase>
            <ButtonBase
              disabled={!course.trim()}
              onClick={() => onSendCourse(course.trim())}
              sx={{
                gap: uiSize(6),
                height: uiSize(28),
                pl: uiSize(10),
                pr: uiSize(4),
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tokens.accent.main,
                color: tokens.accent.contrastText,
                fontFamily: UI_FONT_FAMILY.ui,
                fontSize: UI_TYPE.base,
                fontWeight: UI_WEIGHT.heading,
                opacity: course.trim() ? 1 : 0.5,
              }}
            >
              Decline and send
              <Keycap
                keys="⌘↵"
                size="xs"
                surface="onSolid"
                // Nothing to send, or the field is not focused: ⌘↵ does nothing (D-01).
                state={courseFocused && course.trim() ? "available" : "inactive"}
              />
            </ButtonBase>
          </KeyClaim>
        ) : (
          <>
            {allows.map(({ c, i }) => choiceButton(c, i, "card"))}
            <Box sx={{ flex: 1, minWidth: uiSize(8) }} />
            {declines.map(({ c, i }) => choiceButton(c, i, "card"))}
          </>
        )}
      </Box>
    </Box>,
  );
}
