import React from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CheckRounded,
  HelpOutlineRounded,
  LockOutlined,
  SubdirectoryArrowRightRounded,
} from "@mui/icons-material";
import {
  CacheImpactMark,
  FirstLineGlyph,
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import {
  EXECUTOR_PRESETS,
  type DelegatedInput,
  type DelegationSettings,
} from "./desktopPromptFixtures";

/** Field rows of the Delegation section, in `J/K` order inside the Tools pane. */
export const DELEGATION_ROWS = ["allow", "executor", "children"] as const;
export type DelegationRow = (typeof DELEGATION_ROWS)[number];
/** Jump keys; never a Vim motion (`g`/`G` move the cursor in the pane). */
export const DELEGATION_ROW_KEY: Record<DelegationRow, string> = {
  allow: "D",
  executor: "X",
  children: "N",
};

export function fieldRowSx(
  tokens: ReturnType<typeof useUiTokens>,
  cursor: boolean,
  changed = false,
): Record<string, unknown> {
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: uiSize(8),
    px: uiSize(8),
    py: uiSize(6),
    minHeight: uiSize(32),
    // V-06: list rows take the control radius, like every list.
    borderRadius: `${String(UI_RADIUS.control)}px`,
    bgcolor: cursor ? tokens.accent.focusFill : changed ? tokens.tones.warning.bg : "transparent",
    boxShadow: cursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
  };
}

export function SegChoice({
  selected,
  disabled,
  onClick,
  children,
  title,
  mono,
}: {
  selected: boolean;
  disabled?: boolean | undefined;
  onClick: () => void;
  children: React.ReactNode;
  title?: string | undefined;
  mono?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      aria-pressed={selected}
      title={title}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(3),
        height: uiSize(24),
        px: uiSize(8),
        maxWidth: "100%",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: selected ? tokens.accent.softBg : tokens.surface.subtle,
        border: `1px solid ${selected ? tokens.accent.softBorder : tokens.border.subtle}`,
        color: selected ? tokens.accent.fg : tokens.text.secondary,
        fontFamily: mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        fontWeight: selected ? 680 : 520,
        whiteSpace: "nowrap",
        opacity: disabled ? 0.5 : 1,
        "& svg": { fontSize: uiSize(11) },
        "&.Mui-disabled": { pointerEvents: "auto", cursor: "not-allowed" },
      }}
    >
      {children}
    </ButtonBase>
  );
}

/** A field label column: keycap, name, optional ⚡ cache mark and `was …` delta. */
export function FieldLabel({
  keys,
  label,
  cursor,
  cacheImpact,
  was,
  minWidth = 118,
}: {
  keys: string;
  label: string;
  cursor: boolean;
  cacheImpact?: boolean | undefined;
  was?: string | undefined;
  minWidth?: number | undefined;
}): React.JSX.Element {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: "1px",
        minWidth: uiSize(minWidth),
        flexShrink: 0,
      }}
    >
      <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), minHeight: uiSize(24) }}>
        <Keycap keys={keys} size="xs" state={cursor ? "active" : "available"} />
        <Text role="caption" weight={620} sx={{ whiteSpace: "nowrap" }}>
          {label}
        </Text>
        {cacheImpact ? <CacheImpactMark /> : null}
      </Box>
      {was ? (
        <Text role="mono" tone="warning" sx={{ fontSize: UI_TYPE.xs, pl: uiSize(20) }}>
          {`was ${was}`}
        </Text>
      ) : null}
    </Box>
  );
}

export interface DelegationSectionProps {
  value: DelegationSettings;
  /** Index into `DELEGATION_ROWS` under the cursor, or -1. */
  cursorRow: number;
  onFocusRow: (row: number) => void;
  onChange: (next: DelegationSettings) => void;
}

/**
 * Delegation (Tools pane). `Allow delegation` gives the agent Cowboy's calls
 * tools (cache-impacting: the tool list changes); the default executor and the
 * child limit are Cowboy-side policy and apply on the next call. Gated presets
 * are never a default: Astra Max runs only when the owner's own message asks
 * for it (`owner_requested`), Fable only on an explicit user request.
 */
export function DelegationSection({
  value,
  cursorRow,
  onFocusRow,
  onChange,
}: DelegationSectionProps): React.JSX.Element {
  const tokens = useUiTokens();
  const gated = EXECUTOR_PRESETS.filter((p) => p.gate);
  return (
    <Box data-ui-delegation-section="" sx={{ display: "flex", flexDirection: "column", gap: uiSize(2) }}>
      <Box sx={{ px: uiSize(8), pt: uiSize(8), pb: uiSize(2) }}>
        <Text role="overline" tone="muted">
          Delegation
        </Text>
      </Box>

      <Box sx={fieldRowSx(tokens, cursorRow === 0)} onClick={() => onFocusRow(0)}>
        <FieldLabel keys={DELEGATION_ROW_KEY.allow} label="Allow delegation" cursor={cursorRow === 0} cacheImpact />
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: uiSize(3), justifyContent: "flex-end" }}>
          <SegChoice selected={!value.allow} onClick={() => onChange({ ...value, allow: false })}>
            Off
          </SegChoice>
          <SegChoice selected={value.allow} onClick={() => onChange({ ...value, allow: true })}>
            On
          </SegChoice>
        </Box>
      </Box>

      <Box
        sx={{ ...fieldRowSx(tokens, cursorRow === 1), opacity: value.allow ? 1 : 0.55 }}
        onClick={() => onFocusRow(1)}
      >
        <FieldLabel keys={DELEGATION_ROW_KEY.executor} label="Default executor" cursor={cursorRow === 1} />
        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: uiSize(3), justifyContent: "flex-end" }}>
          {EXECUTOR_PRESETS.filter((p) => !p.gate).map((preset) => (
            <SegChoice
              key={preset.id}
              selected={value.executor === preset.id}
              disabled={!value.allow}
              onClick={() => onChange({ ...value, executor: preset.id })}
            >
              {preset.label}
            </SegChoice>
          ))}
        </Box>
      </Box>

      <Box
        sx={{ ...fieldRowSx(tokens, cursorRow === 2), opacity: value.allow ? 1 : 0.55 }}
        onClick={() => onFocusRow(2)}
      >
        <FieldLabel keys={DELEGATION_ROW_KEY.children} label="Children at once" cursor={cursorRow === 2} />
        <Box sx={{ flex: 1, display: "flex", gap: uiSize(3), justifyContent: "flex-end" }}>
          {([1, 2, 4] as const).map((n) => (
            <SegChoice
              key={n}
              mono
              selected={value.maxChildren === n}
              disabled={!value.allow}
              onClick={() => onChange({ ...value, maxChildren: n })}
            >
              {String(n)}
            </SegChoice>
          ))}
        </Box>
      </Box>

      <Box
        sx={{
          display: "flex",
          alignItems: "flex-start",
          gap: uiSize(6),
          mx: uiSize(8),
          mt: uiSize(2),
          p: uiSize(8),
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: tokens.surface.subtle,
          border: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <FirstLineGlyph>
          <LockOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
        </FirstLineGlyph>
        <Text role="micro" tone="secondary">
          {`Gated, never a default: ${gated
            .map((p) => `${p.label} (${p.gate === "owner-request" ? "only when your own message requests it" : "only on your explicit request"})`)
            .join(" · ")}. A child asking for one waits in Needs you.`}
        </Text>
      </Box>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Delegated inputs
// ---------------------------------------------------------------------------

export interface DelegatedInputsSectionProps {
  inputs: readonly DelegatedInput[];
  answers: Readonly<Record<string, string>>;
  cursorId: string | null;
  onFocus: (id: string) => void;
  onAnswer: (id: string, answer: string) => void;
  /** Free-text drafts per question (the `I` field). */
  freeText: Readonly<Record<string, string>>;
  onFreeText: (id: string, text: string) => void;
  freeTextRef?: ((id: string, el: HTMLInputElement | null) => void) | undefined;
  /** A text field has focus: the bare answer keys (`1–9`, `I`) are not live (L70). */
  typing?: boolean | undefined;
}

/**
 * Questions delegated children are blocked on. On the cursor card `1`–`9`
 * answer with that option, `I` types a free answer (`Enter` sends), and the
 * child resumes as soon as the answer lands.
 */
export function DelegatedInputsSection({
  inputs,
  answers,
  cursorId,
  onFocus,
  onAnswer,
  freeText,
  onFreeText,
  freeTextRef,
  typing = false,
}: DelegatedInputsSectionProps): React.JSX.Element | null {
  const tokens = useUiTokens();
  if (inputs.length === 0) return null;
  const waiting = inputs.filter((i) => answers[i.id] === undefined).length;
  return (
    <Box data-ui-delegated-inputs-section="" sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6) }}>
        <Text role="overline" tone={waiting ? "warning" : "muted"}>
          {waiting ? `Children waiting on you · ${String(waiting)}` : "Delegated questions · answered"}
        </Text>
      </Box>
      {inputs.map((input) => {
        const isCursor = cursorId === input.id;
        const answer = answers[input.id];
        return (
          <Box
            key={input.id}
            data-ui-delegated-input={input.id}
            onClick={() => onFocus(input.id)}
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: uiSize(6),
              p: uiSize(8),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: answer !== undefined ? tokens.surface.subtle : isCursor ? tokens.accent.focusFill : tokens.surface.panel,
              border: `1px solid ${
                isCursor ? tokens.border.focusItem : answer !== undefined ? tokens.border.subtle : tokens.tones.warning.border
              }`,
            }}
          >
            <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(6) }}>
              <FirstLineGlyph>
                {answer !== undefined ? (
                  <CheckRounded sx={{ fontSize: uiSize(13.5), color: tokens.tones.success.fg }} />
                ) : (
                  <HelpOutlineRounded sx={{ fontSize: uiSize(13.5), color: tokens.tones.warning.fg }} />
                )}
              </FirstLineGlyph>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4), flexWrap: "wrap" }}>
                  <SubdirectoryArrowRightRounded sx={{ fontSize: uiSize(11.5), color: tokens.text.muted }} />
                  <Text role="caption" weight={650} sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
                    {input.childTitle}
                  </Text>
                  <Text role="micro" tone="muted">
                    {`${input.childPreset} · asked ${input.askedAgo} ago`}
                  </Text>
                </Box>
                <Text role="caption" as="div" sx={{ mt: uiSize(3), fontSize: UI_TYPE.md, lineHeight: 1.5 }}>
                  {input.question}
                </Text>
              </Box>
            </Box>
            {answer !== undefined ? (
              <Text role="micro" tone="success" sx={{ pl: uiSize(20) }}>
                {`Answered “${answer}” · ${input.childTitle} resumed`}
              </Text>
            ) : (
              <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(4), pl: uiSize(20) }}>
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(4) }}>
                  {input.options.map((opt, idx) => (
                    <ButtonBase
                      key={opt}
                      onClick={(e) => {
                        e.stopPropagation();
                        onAnswer(input.id, opt);
                      }}
                      sx={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: uiSize(5),
                        minHeight: uiSize(24),
                        px: uiSize(7),
                        borderRadius: `${String(UI_RADIUS.control)}px`,
                        border: `1px solid ${tokens.border.subtle}`,
                        bgcolor: tokens.surface.panel,
                        fontSize: UI_TYPE.sm,
                        color: tokens.text.primary,
                        textAlign: "left",
                        "&:hover": { borderColor: tokens.border.strong },
                      }}
                    >
                      <span>{opt}</span>
                      <Keycap keys={String(idx + 1)} size="xs" state={isCursor && !typing ? "active" : "inactive"} />
                    </ButtonBase>
                  ))}
                </Box>
                <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6) }}>
                  <Box
                    component="input"
                    ref={(el: HTMLInputElement | null) => freeTextRef?.(input.id, el)}
                    value={freeText[input.id] ?? ""}
                    onFocus={() => onFocus(input.id)}
                    onClick={(e: React.MouseEvent) => e.stopPropagation()}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => onFreeText(input.id, e.target.value)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                      // N5: an IME confirmation Enter commits the composition, never the answer.
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Enter" && (freeText[input.id] ?? "").trim()) {
                        e.preventDefault();
                        e.stopPropagation();
                        onAnswer(input.id, (freeText[input.id] ?? "").trim());
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        e.stopPropagation();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    placeholder="Other answer…"
                    aria-label={`Free answer to ${input.childTitle}`}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      height: uiSize(24),
                      px: uiSize(7),
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      border: `1px solid ${tokens.border.subtle}`,
                      bgcolor: tokens.surface.panel,
                      color: tokens.text.primary,
                      fontFamily: UI_FONT_FAMILY.ui,
                      fontSize: UI_TYPE.sm,
                      outline: "none",
                      "&:focus": { borderColor: tokens.border.focusItem },
                    }}
                  />
                  <Keycap keys="I" size="xs" state={isCursor && !typing ? "active" : "inactive"} />
                </Box>
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
