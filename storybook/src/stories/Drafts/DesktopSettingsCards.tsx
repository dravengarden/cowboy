/**
 * Two-level cards for the Settings Center's Providers, Machines and Accounts
 * sections (owner-approved scheme (a)).
 *
 *   Level 1  one card per item, sorted by name: mark, name, version, status,
 *            default account, quota, notices. `'` arms the letter labels
 *            (FOCUS.md "Labels"): the name's first letter, the next letter of
 *            the name on a clash. `'` + letter or `↵` / `L` enters a card.
 *   Level 2  the item's detail card: its facts, then only its actions, each
 *            with its own mnemonic keycap inline. `Esc` / `H` back to the list.
 *
 * Interrupting actions (remove, sign out, pause, stop, reset) confirm in
 * `SettingsConfirm` (L65): `⌘↵` or the triggering key again confirms.
 */
import React, { type ReactNode } from "react";
import { Box } from "@mui/material";
import {
  Action,
  FocusFrame,
  Keycap,
  KeyScope,
  OpensChevron,
  Overlay,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type UiTone,
} from "@cowboy/web/ui";

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/** One labelled reading on a card (`Account  Lark · Max 20x`). */
export interface CardFact {
  readonly label: string;
  readonly value: ReactNode;
}

/** A tinted one-line notice on a card (update available, draining…). */
export interface CardNotice {
  readonly tone: UiTone;
  readonly icon: ReactNode;
  readonly text: string;
}

export interface CardFacts {
  /** Name the letter label is derived from (also the card title). */
  readonly name: string;
  readonly mark: ReactNode;
  readonly subtitle: string;
  /** Data pill (version, platform). */
  readonly version?: string | undefined;
  /** One status glyph (L20/L48). */
  readonly status: ReactNode;
  /** Level-1 readings, folded onto the second line. */
  readonly summary: readonly CardFact[];
  readonly notice?: CardNotice | undefined;
}

/** Facts for an interrupting / destructive confirm (L65). */
export interface ConfirmFacts {
  readonly title: string;
  readonly subject: string;
  readonly stops: string;
  readonly lost: string;
  readonly keeps: string;
  readonly confirmLabel: string;
}

/** Letters a detail card may never use as mnemonics (Vim motions). */
export const CARD_RESERVED = new Set(["g", "h", "j", "k", "l"]);

/**
 * Scheme (a): each item's label is the first letter of its name; on a clash
 * the next letter of the name, then the first free letter.
 */
export function assignCardLabels(items: readonly { id: string; name: string }[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const item of items) {
    const letters = item.name.toLowerCase().replace(/[^a-z]/g, "");
    const pick = [...letters, ..."abcdefghijklmnopqrstuvwxyz"].find((c) => !used.has(c));
    if (pick) {
      used.add(pick);
      out.set(item.id, pick);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Level 1: the item card
// ---------------------------------------------------------------------------

function FactLine({ facts }: { facts: readonly CardFact[] }): React.JSX.Element {
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: uiSize(14), rowGap: uiSize(4), minWidth: 0 }}>
      {facts.map((fact, i) => (
        <Box key={`${String(i)}${fact.label}`} sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(5), minWidth: 0 }}>
          {fact.label ? (
            <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
              {fact.label}
            </Text>
          ) : null}
          {typeof fact.value === "string" ? (
            <Text role="caption" tone="secondary" sx={{ whiteSpace: "nowrap" }}>
              {fact.value}
            </Text>
          ) : (
            fact.value
          )}
        </Box>
      ))}
    </Box>
  );
}

export function NoticeLine({ notice }: { notice: CardNotice }): React.JSX.Element {
  const tokens = useUiTokens();
  const tone = tokens.tones[notice.tone === "neutral" ? "info" : notice.tone];
  return (
    <Box
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(6),
        alignSelf: "flex-start",
        maxWidth: "100%",
        px: uiSize(7),
        py: uiSize(2),
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: tone.bg,
        border: `1px solid ${tone.border}`,
        color: tone.fg,
        "& svg": { fontSize: uiSize(13) },
      }}
    >
      {notice.icon}
      <Text role="caption" sx={{ color: "inherit", overflowWrap: "anywhere" }}>
        {notice.text}
      </Text>
    </Box>
  );
}

function VersionPill({ children }: { children: string }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      sx={{
        flexShrink: 0,
        px: uiSize(5),
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        bgcolor: tokens.surface.subtle,
        border: `1px solid ${tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.sm,
        lineHeight: 1.5,
        color: tokens.text.secondary,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </Box>
  );
}

export function SettingsItemCard({
  id,
  facts,
  isCursor,
  label,
  armed,
  keysLive,
  rowRef,
  onClick,
}: {
  id: string;
  facts: CardFacts;
  isCursor: boolean;
  /** The `'` label letter. */
  label: string | undefined;
  /** `'` is armed: every card shows its label keycap. */
  armed: boolean;
  /** The Settings keyboard owns keys (no field focused, no confirm open). */
  keysLive: boolean;
  rowRef: (el: HTMLDivElement | null) => void;
  onClick: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <FocusFrame
      focused={isCursor}
      radius="panel"
      sx={{ scrollMarginTop: uiSize(56), scrollMarginBottom: uiSize(12) }}
    >
      <Box
        ref={rowRef}
        role="button"
        aria-label={`${facts.name} · open`}
        data-settings-row={id}
        data-settings-card={id}
        data-settings-cursor={isCursor ? "true" : undefined}
        onClick={onClick}
        sx={{
          display: "grid",
          gridTemplateColumns: `${uiSize(22)} minmax(0, 1fr) auto`,
          columnGap: uiSize(10),
          rowGap: uiSize(6),
          alignItems: "center",
          px: uiSize(12),
          py: uiSize(9),
          minHeight: uiSize(48),
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          border: `1px solid ${isCursor ? tokens.border.strong : tokens.border.subtle}`,
          bgcolor: isCursor ? tokens.surface.hover : tokens.surface.panel,
          cursor: "pointer",
          "&:hover": { bgcolor: tokens.surface.hover },
        }}
      >
        <Box sx={{ gridRow: "1 / span 2", alignSelf: "start", display: "inline-flex", pt: uiSize(1), color: tokens.text.secondary }}>
          {facts.mark}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), minWidth: 0 }}>
          <Text role="body" weight={620} truncate sx={{ fontSize: UI_TYPE.lg, flexShrink: 1 }}>
            {facts.name}
          </Text>
          {facts.version ? <VersionPill>{facts.version}</VersionPill> : null}
          <Box sx={{ display: "inline-flex", flexShrink: 0 }}>{facts.status}</Box>
          <Text role="caption" tone="muted" truncate sx={{ minWidth: 0, flex: 1 }}>
            {facts.subtitle}
          </Text>
        </Box>
        <KeyScope focused={keysLive}>
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), justifySelf: "end" }}>
            {armed && label ? (
              <Keycap keys={label.toUpperCase()} size="sm" state="active" />
            ) : isCursor ? (
              <Keycap keys="↵" size="xs" state="active" />
            ) : null}
            <OpensChevron />
          </Box>
        </KeyScope>
        <Box sx={{ gridColumn: "2 / span 2", display: "flex", flexDirection: "column", gap: uiSize(6), minWidth: 0 }}>
          <FactLine facts={facts.summary} />
          {facts.notice ? <NoticeLine notice={facts.notice} /> : null}
        </Box>
      </Box>
    </FocusFrame>
  );
}

// ---------------------------------------------------------------------------
// Level 2: the detail card frame
// ---------------------------------------------------------------------------

export function SettingsDetailCard({
  facts,
  details,
  keysLive,
  onBack,
  hStepsChoice = false,
  children,
}: {
  facts: CardFacts;
  /** Read-only readings shown above the actions. */
  details: readonly CardFact[];
  keysLive: boolean;
  onBack: () => void;
  /**
   * The cursor row is a toggle / choice, so `H` steps it instead of going
   * back: the Back button then shows no `H` (C-07/K-10; `Esc` still backs out
   * through the dialog footer).
   */
  hStepsChoice?: boolean | undefined;
  /** The action rows. */
  children: ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-settings-detail={facts.name}
      sx={{
        display: "flex",
        flexDirection: "column",
        border: `1px solid ${tokens.border.strong}`,
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.panel,
        overflow: "hidden",
        // Row focus frames stay inside this card's stacking context (under the sticky header).
        isolation: "isolate",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(10), px: uiSize(14), pt: uiSize(12), pb: uiSize(10) }}>
        <Box sx={{ display: "inline-flex", pt: uiSize(2), color: tokens.text.secondary, "& svg": { fontSize: uiSize(18) } }}>
          {facts.mark}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: uiSize(3) }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), flexWrap: "wrap" }}>
            <Text role="title" sx={{ fontSize: UI_TYPE.xl }}>
              {facts.name}
            </Text>
            {facts.version ? <VersionPill>{facts.version}</VersionPill> : null}
            {facts.status}
          </Box>
          <Text role="caption" tone="muted" sx={{ overflowWrap: "anywhere" }}>
            {facts.subtitle}
          </Text>
        </Box>
        <KeyScope focused={keysLive}>
          <Action
            variant="ghost"
            shortcut={hStepsChoice ? undefined : "H"}
            onClick={onBack}
            ariaLabel={hStepsChoice ? "Back to the list (Esc)" : "Back to the list (H or Esc)"}
          >
            Back
          </Action>
        </KeyScope>
      </Box>
      {facts.notice ? (
        <Box sx={{ px: uiSize(14), pb: uiSize(10), display: "flex" }}>
          <NoticeLine notice={facts.notice} />
        </Box>
      ) : null}
      {details.length ? (
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(200)}, 1fr))`,
            columnGap: uiSize(16),
            rowGap: uiSize(10),
            mx: uiSize(14),
            mb: uiSize(12),
            px: uiSize(12),
            py: uiSize(10),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            border: `1px solid ${tokens.border.subtle}`,
            bgcolor: tokens.surface.canvas,
          }}
        >
          {details.map((fact) => (
            <Box
              key={fact.label}
              sx={{ display: "flex", flexDirection: "column", gap: uiSize(3), minWidth: 0 }}
            >
              <Text role="micro" tone="muted">
                {fact.label}
              </Text>
              {typeof fact.value === "string" ? (
                <Text role="caption" tone="secondary" sx={{ overflowWrap: "anywhere" }}>
                  {fact.value}
                </Text>
              ) : (
                fact.value
              )}
            </Box>
          ))}
        </Box>
      ) : null}
      <Box sx={{ borderTop: `1px solid ${tokens.border.subtle}`, px: uiSize(6), pt: uiSize(8), pb: uiSize(8) }}>
        <Box sx={{ px: uiSize(8), pb: uiSize(4) }}>
          <Text role="overline" tone="muted">
            Actions
          </Text>
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>{children}</Box>
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Interrupt confirm (L65)
// ---------------------------------------------------------------------------

export function SettingsConfirm({
  facts,
  triggerKey,
  onConfirm,
  onCancel,
}: {
  facts: ConfirmFacts;
  /** The mnemonic that opened this confirm; pressing it again confirms. Never plain Enter (L79). */
  triggerKey?: string | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const rows: readonly [string, string, string][] = [
    ["Stops", facts.stops, tokens.tones.error.fg],
    ["Lost", facts.lost, tokens.tones.warning.fg],
    ["Keeps", facts.keeps, tokens.tones.success.fg],
  ];
  return (
    <Overlay
      intent="confirm"
      size="compact"
      title={facts.title}
      subtitle={facts.subject}
      onClose={onCancel}
      shortcuts={triggerKey ? [{ keys: triggerKey.toUpperCase(), label: "again confirms" }] : []}
      footer={
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), flexWrap: "wrap" }}>
          <Action variant="danger" shortcut="⌘↵" onClick={onConfirm}>
            {facts.confirmLabel}
          </Action>
        </Box>
      }
      // Scaled target width, never wider than the viewport minus its fixed margin (L50).
      sx={{ width: `min(${uiSize(460)}, calc(100vw - 48px))`, maxHeight: "calc(100vh - 48px)" }}
    >
      <Box
        data-settings-confirm=""
        sx={{
          display: "grid",
          gridTemplateColumns: "max-content minmax(0, 1fr)",
          columnGap: uiSize(12),
          rowGap: uiSize(8),
          alignItems: "baseline",
        }}
      >
        {rows.map(([label, text, tone]) => (
          <React.Fragment key={label}>
            <Text role="caption" weight={650} sx={{ color: tone }}>
              {label}
            </Text>
            <Text role="body">{text}</Text>
          </React.Fragment>
        ))}
      </Box>
    </Overlay>
  );
}
