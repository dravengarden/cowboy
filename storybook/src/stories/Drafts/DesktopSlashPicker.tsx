import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import {
  AttachFileOutlined,
  AutoAwesomeOutlined,
  DescriptionOutlined,
  DriveFolderUploadOutlined,
  ImageOutlined,
  SearchOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import {
  KeyClaim,
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  rankFuzzyItems,
  uiSize,
  useUiTokens,
  type FuzzyRankableItem,
} from "@cowboy/web/ui";
import type { Attachment } from "@cowboy/web/attachments";
import type { DemoProviderId } from "../../fixtures/providerFacts";
import { DEMO_PROVIDERS } from "../../fixtures/providerFacts";
import {
  CARDEA_WORKTREE_FILES,
  CARDEA_WORKTREE_ROOT,
  RECENT_ATTACHMENTS,
  SKILL_HEAD_REVISION,
  SLASH_GROUP_LABEL,
  slashEntriesFor,
  type SlashEntry,
  type SlashGroup,
} from "./desktopPromptFixtures";
import { PopoverHeader, PopoverLegend, PromptPopover } from "./DesktopPromptControls";

export type PromptPickerMode = "slash" | "reference" | "attach";

export type PromptPickerResult =
  | { kind: "slash"; entry: SlashEntry }
  | { kind: "reference"; path: string }
  | { kind: "attach"; attachment: Attachment }
  | { kind: "browse" };

interface PickerEntry extends FuzzyRankableItem {
  readonly group: string;
  readonly result: PromptPickerResult;
  readonly trailing?: React.ReactNode | undefined;
  readonly thumb?: string | undefined;
  readonly mono?: boolean | undefined;
  /** Index where the emphasised basename starts inside the title. */
  readonly baseFrom?: number | undefined;
}

const GROUP_ORDER: Record<string, number> = {
  Commands: 0,
  Skills: 1,
  Cowboy: 2,
  Changed: 0,
  Worktree: 1,
  Browse: 0,
  Recent: 1,
};

const SLASH_GROUP_ICON: Record<SlashGroup, React.ReactNode> = {
  command: <TerminalOutlined />,
  skill: <AutoAwesomeOutlined />,
  // S-06 / V-06: on the type ladder (a scaled step and a ladder weight).
  cowboy: (
    <Box component="span" sx={{ fontWeight: UI_WEIGHT.heading, fontSize: UI_TYPE.sm, lineHeight: 1 }}>
      C
    </Box>
  ),
};

function GitLetter({ letter }: { letter: "M" | "A" | "?" }): React.JSX.Element {
  const tokens = useUiTokens();
  const color =
    letter === "M" ? tokens.tones.warning.fg : letter === "A" ? tokens.tones.success.fg : tokens.text.muted;
  return (
    <Box
      component="span"
      title={letter === "M" ? "Modified" : letter === "A" ? "Added" : "Untracked"}
      sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.sm, fontWeight: UI_WEIGHT.heading, color, width: uiSize(10), textAlign: "center" }}
    >
      {letter}
    </Box>
  );
}

function DataPill({ children }: { children: React.ReactNode }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      sx={{
        px: uiSize(4),
        height: uiSize(16),
        display: "inline-flex",
        alignItems: "center",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        border: `1px solid ${tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        color: tokens.text.secondary,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </Box>
  );
}

function buildEntries(mode: PromptPickerMode, provider: DemoProviderId): PickerEntry[] {
  if (mode === "slash") {
    return slashEntriesFor(provider).map((entry) => {
      const head = entry.revision ? SKILL_HEAD_REVISION[entry.name] ?? entry.revision : undefined;
      return {
        id: `slash:${entry.group}:${entry.name}`,
        title: `/${entry.name}`,
        subtitle: entry.description,
        keywords: [entry.description],
        lastUsedAt: entry.lastUsedAt,
        group: SLASH_GROUP_LABEL[entry.group],
        mono: true,
        result: { kind: "slash", entry: head ? { ...entry, revision: head } : entry },
        trailing: head ? <DataPill>{head}</DataPill> : entry.hint ? (
          <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>{entry.hint}</Text>
        ) : undefined,
      };
    });
  }
  if (mode === "reference") {
    return CARDEA_WORKTREE_FILES.map((file) => ({
      id: `ref:${file.path}`,
      title: file.path,
      keywords: [file.path.split("/").at(-1) ?? file.path],
      lastUsedAt: file.lastUsedAt,
      group: file.git ? "Changed" : "Worktree",
      mono: true,
      baseFrom: file.path.lastIndexOf("/") + 1,
      result: { kind: "reference", path: file.path },
      trailing: (
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6) }}>
          <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>{`${String(file.lines)}L`}</Text>
          {file.git ? <GitLetter letter={file.git} /> : <Box sx={{ width: uiSize(10) }} />}
        </Box>
      ),
    }));
  }
  return [
    {
      id: "attach:browse",
      title: "Browse files…",
      subtitle: "Open the system file dialog (images, logs, HAR, PDF)",
      lastUsedAt: Number.MAX_SAFE_INTEGER,
      group: "Browse",
      result: { kind: "browse" },
    },
    ...RECENT_ATTACHMENTS.map((src) => ({
      id: `attach:${src.attachment.id}`,
      title: src.attachment.name,
      subtitle: src.origin,
      lastUsedAt: src.lastUsedAt,
      group: "Recent",
      mono: true,
      thumb: src.attachment.previewUrl,
      result: { kind: "attach", attachment: src.attachment } as const,
      trailing: <Text role="micro" tone="muted">{src.sizeLabel}</Text>,
    })),
  ];
}

export interface PromptPickerHandle {
  /** Forward a key from the owning editor (inline `/` or `@` trigger). Returns true when consumed. */
  handleKey: (e: React.KeyboardEvent) => boolean;
}

export interface PromptPickerProps {
  mode: PromptPickerMode;
  provider: DemoProviderId;
  /** Inline trigger: the editor owns typing and passes the token after `/` or `@`. */
  inlineQuery?: string | undefined;
  chord: string;
  onPick: (result: PromptPickerResult) => void;
  onClose: () => void;
  /** File picker tabs (`reference` ⇄ `attach`): `Tab` / `⇧Tab` switch. */
  onModeChange?: ((mode: PromptPickerMode) => void) | undefined;
}

const TITLE: Record<PromptPickerMode, string> = {
  slash: "Slash commands & skills",
  reference: "Files",
  attach: "Files",
};

/** L64: the one file picker `␣F` has two tabs; `Tab` switches. */
const FILE_TABS: readonly { mode: PromptPickerMode; title: string; icon: React.ReactNode }[] = [
  { mode: "reference", title: "Worktree file", icon: <DescriptionOutlined /> },
  { mode: "attach", title: "Attach / upload", icon: <AttachFileOutlined /> },
];

/**
 * Anchored picker above the Prompt's insert bar. Opened from the leader
 * (`␣/` commands, `␣F` files) it owns a search field. The file picker has two
 * tabs — Worktree file (reference) and Attach / upload (paste, browse,
 * recent captures) — and `Tab` / `⇧Tab` switch them. It: it opens in Insert, `Esc` drops to
 * Normal where `J/K` move and `Enter` inserts, a second `Esc` closes. Opened
 * inline (`/` at line start, `@` at a word start) the editor keeps typing and
 * forwards `↑/↓`, `Ctrl-N/P`, `Tab`/`Enter` and `Esc`.
 */
export const PromptPicker = forwardRef<PromptPickerHandle, PromptPickerProps>(function PromptPicker(
  { mode, provider, inlineQuery, chord, onPick, onClose, onModeChange },
  ref,
) {
  const tokens = useUiTokens();
  const inline = inlineQuery !== undefined;
  const [ownQuery, setOwnQuery] = useState("");
  const [fieldMode, setFieldMode] = useState<"insert" | "normal">("insert");
  const [cursor, setCursor] = useState(0);
  const pendingG = usePendingG();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const query = inline ? inlineQuery : ownQuery;

  const entries = useMemo(() => buildEntries(mode, provider), [mode, provider]);
  const ranked = useMemo(() => {
    const results = rankFuzzyItems(entries, query);
    return results
      .map((r, idx) => ({ ...r, idx }))
      .sort(
        (a, b) =>
          (GROUP_ORDER[a.item.group] ?? 9) - (GROUP_ORDER[b.item.group] ?? 9) || a.idx - b.idx,
      );
  }, [entries, query]);

  useEffect(() => setCursor(0), [query, mode]);
  useEffect(() => {
    if (!inline) inputRef.current?.focus();
  }, [inline]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-picker-row="${String(cursor)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  const pick = (index: number) => {
    const hit = ranked[index];
    if (hit) onPick(hit.item.result);
  };

  const handleKey = (e: React.KeyboardEvent): boolean => {
    if (e.nativeEvent.isComposing) return false;
    const k = e.key;
    if (isBareModifierKey(k)) return false;
    const prevG = pendingG.take();
    const last = Math.max(0, ranked.length - 1);
    // C-03: ⌃J/⌃K only (Vim overrides); ⌃N/⌃P stay with the browser.
    const down = k === "ArrowDown" || (e.ctrlKey && !e.metaKey && k === "j");
    const up = k === "ArrowUp" || (e.ctrlKey && !e.metaKey && k === "k");
    const fileTabs = !inline && mode !== "slash" && onModeChange !== undefined;
    const normal = !inline && fieldMode === "normal" && !e.metaKey && !e.ctrlKey && !e.altKey;
    if (normal && prevG) {
      // `gg`; any other continuation is consumed (FOCUS.md).
      if (k === "g") setCursor(0);
    } else if (fileTabs && k === "Tab") {
      onModeChange(mode === "reference" ? "attach" : "reference");
      // Tab switches the source; it never changes Insert / Normal.
      if (fieldMode === "insert") inputRef.current?.focus();
      else shellRef.current?.focus();
    } else if (down) setCursor((c) => Math.min(last, c + 1));
    else if (up) setCursor((c) => Math.max(0, c - 1));
    else if (inline && ranked.length === 0 && k === "Enter") {
      // Nothing to insert: the editor keeps the typed text and gets the Enter.
      onClose();
      return false;
    } else if ((k === "Enter" && !e.repeat) || (inline && k === "Tab")) pick(cursor);
    else if (k === "Enter") {
      // OS key repeat never inserts twice.
    } else if (k === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (!inline && fieldMode === "insert") {
        setFieldMode("normal");
        shellRef.current?.focus();
      } else onClose();
    } else if (normal) {
      if (k === "j") setCursor((c) => Math.min(last, c + 1));
      else if (k === "k") setCursor((c) => Math.max(0, c - 1));
      else if (k === "G") setCursor(last);
      else if (k === "g") pendingG.arm();
      else if (k === "i" || k === "/" || k === "a") {
        setFieldMode("insert");
        inputRef.current?.focus();
      } else return false;
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  useImperativeHandle(ref, () => ({ handleKey }));

  const providerName = DEMO_PROVIDERS[provider].manifest.display.name;
  let lastGroup = "";
  return (
    <PromptPopover
      anchor={{ left: 8, bottom: 6 }}
      width={mode === "reference" ? 460 : 420}
      popoverRef={shellRef}
      label={TITLE[mode]}
      onDismiss={onClose}
      onKeyDown={(e) => {
        handleKey(e);
      }}
    >
      <PopoverHeader
        title={
          <>
            {TITLE[mode]}
            <Text role="micro" tone="muted" sx={{ ml: uiSize(6) }}>
              {mode === "slash"
                ? `${providerName} manifest`
                : mode === "reference"
                  ? CARDEA_WORKTREE_ROOT
                  : "or paste an image ⌘V"}
            </Text>
          </>
        }
        chord={chord}
        onClose={onClose}
        subject={TITLE[mode]}
      />
      {mode !== "slash" && !inline ? (
        <Box
          role="tablist"
          aria-label="File source"
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(4),
            px: uiSize(6),
            py: uiSize(4),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            flexShrink: 0,
          }}
        >
          {FILE_TABS.map((tab) => {
            const selected = tab.mode === mode;
            return (
              <ButtonBase
                key={tab.mode}
                role="tab"
                aria-selected={selected}
                data-ui-file-tab={tab.mode}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onModeChange?.(tab.mode);
                  inputRef.current?.focus();
                }}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(5),
                  height: uiSize(24),
                  px: uiSize(8),
                  flexShrink: 0,
                  whiteSpace: "nowrap",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: selected ? tokens.accent.softBg : "transparent",
                  color: selected ? tokens.accent.fg : tokens.text.secondary,
                  "& svg": { fontSize: uiSize(13) },
                  "&:hover": { bgcolor: selected ? tokens.accent.softBg : tokens.surface.hover },
                }}
              >
                {tab.icon}
                <Text role="caption" weight={selected ? 650 : 560} tone={selected ? "accent" : "secondary"}>
                  {tab.title}
                </Text>
              </ButtonBase>
            );
          })}
          <Box sx={{ flex: 1, minWidth: uiSize(4) }} />
          <Box title="Tab switches Worktree file ⇄ Attach / upload" sx={{ display: "inline-flex", flexShrink: 0 }}>
            <Keycap keys="⇥" size="xs" state="available" />
          </Box>
        </Box>
      ) : null}
      {inline ? null : (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            px: uiSize(10),
            height: uiSize(32),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            flexShrink: 0,
          }}
        >
          <SearchOutlined sx={{ fontSize: uiSize(13.5), color: tokens.text.muted }} />
          <Box
            component="input"
            ref={inputRef}
            value={ownQuery}
            readOnly={fieldMode === "normal"}
            onFocus={() => setFieldMode("insert")}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOwnQuery(e.target.value)}
            placeholder={
              mode === "slash" ? "Filter commands and skills…" : mode === "reference" ? "Fuzzy worktree path…" : "Filter recent captures…"
            }
            aria-label={`${TITLE[mode]} filter`}
            sx={{
              flex: 1,
              minWidth: 0,
              border: 0,
              outline: "none",
              bgcolor: "transparent",
              color: tokens.text.primary,
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.base,
              caretColor: fieldMode === "normal" ? "transparent" : undefined,
            }}
          />
          <Text role="mono" tone={fieldMode === "normal" ? "accent" : "muted"} sx={{ fontSize: UI_TYPE.xs }}>
            {fieldMode === "normal" ? "NORMAL" : "INSERT"}
          </Text>
        </Box>
      )}
      <Box
        ref={listRef}
        role="listbox"
        aria-label={TITLE[mode]}
        sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: uiSize(4) }}
      >
        {ranked.length === 0 ? (
          <Box sx={{ px: uiSize(8), py: uiSize(10) }}>
            <Text role="caption" tone="muted">
              {mode === "slash"
                ? `No command or skill matches “/${query}” — it stays in the prompt as text.`
                : "No match in the worktree."}
            </Text>
          </Box>
        ) : null}
        {ranked.map((r, idx) => {
          const entry = r.item;
          const header = entry.group !== lastGroup;
          lastGroup = entry.group;
          const isCursor = idx === cursor;
          const groupIcon =
            entry.result.kind === "slash"
              ? SLASH_GROUP_ICON[entry.result.entry.group]
              : entry.group === "Changed"
                ? <DescriptionOutlined />
                : entry.group === "Worktree"
                  ? <DescriptionOutlined />
                  : entry.group === "Browse"
                    ? <DriveFolderUploadOutlined />
                    : <AttachFileOutlined />;
          return (
            <React.Fragment key={entry.id}>
              {header ? (
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: uiSize(5),
                    px: uiSize(8),
                    pt: idx === 0 ? uiSize(2) : uiSize(8),
                    pb: uiSize(3),
                    color: tokens.text.muted,
                    "& svg": { fontSize: uiSize(12.5) },
                  }}
                >
                  {groupIcon}
                  <Text role="overline" tone="muted">
                    {entry.group}
                  </Text>
                </Box>
              ) : null}
              <ButtonBase
                data-picker-row={idx}
                role="option"
                aria-selected={isCursor}
                onMouseEnter={() => setCursor(idx)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(idx)}
                sx={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(8),
                  minHeight: uiSize(32),
                  px: uiSize(8),
                  py: uiSize(4),
                  textAlign: "left",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: isCursor ? tokens.surface.selected : "transparent",
                  boxShadow: isCursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                }}
              >
                {entry.thumb ? (
                  <Box
                    component="img"
                    src={entry.thumb}
                    alt=""
                    sx={{
                      width: uiSize(36),
                      height: uiSize(24),
                      objectFit: "cover",
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      border: `1px solid ${tokens.border.subtle}`,
                      flexShrink: 0,
                    }}
                  />
                ) : entry.result.kind === "attach" ? (
                  <Box sx={{ width: uiSize(36), display: "inline-flex", justifyContent: "center", color: tokens.text.muted }}>
                    <ImageOutlined sx={{ fontSize: uiSize(15) }} />
                  </Box>
                ) : null}
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Box
                    sx={{
                      fontFamily: entry.mono ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
                      fontSize: UI_TYPE.md,
                      lineHeight: 1.45,
                      color: tokens.text.primary,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      direction: entry.baseFrom !== undefined ? "rtl" : undefined,
                      textAlign: "left",
                    }}
                  >
                    <bdi>
                      <Highlighted
                        text={entry.title}
                        matches={r.titleMatches}
                        baseFrom={entry.baseFrom}
                      />
                    </bdi>
                  </Box>
                  {entry.subtitle ? (
                    <Text role="micro" tone="muted" as="div" truncate>
                      {entry.subtitle}
                    </Text>
                  ) : null}
                </Box>
                {entry.trailing ? <Box sx={{ flexShrink: 0 }}>{entry.trailing}</Box> : null}
                <Box sx={{ width: uiSize(18), display: "inline-flex", justifyContent: "flex-end", flexShrink: 0 }}>
                  {isCursor ? <Keycap keys="↵" size="xs" state="active" /> : null}
                </Box>
              </ButtonBase>
            </React.Fragment>
          );
        })}
      </Box>
      {/* The cursor row shows ↵; in Insert the field owns Esc (→ Normal), so the
          header × dims until Normal (L74). */}
      <KeyClaim keys={["Esc"]} active={!inline && fieldMode === "insert"}>
        <PopoverLegend
          hints={
            inline
              ? [
                  ["↑ ↓", "Move"],
                  ["⇥", "Insert"],
                ]
              : fieldMode === "insert"
                ? [
                    ["↑ ↓", "Move"],
                    ["Esc", "Normal"],
                  ]
                : [
                    ["J K", "Move"],
                    ["gg G", "First / last"],
                    ["I", "Filter"],
                  ]
          }
        />
      </KeyClaim>
    </PromptPopover>
  );
});

function Highlighted({
  text,
  matches,
  baseFrom,
}: {
  text: string;
  matches: readonly number[];
  baseFrom?: number | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const set = new Set(matches);
  return (
    <>
      {Array.from(text).map((ch, i) => (
        <Box
          // eslint-disable-next-line react/no-array-index-key
          key={i}
          component="span"
          sx={{
            color: set.has(i)
              ? tokens.accent.fg
              : baseFrom !== undefined && i < baseFrom
                ? tokens.text.muted
                : undefined,
            fontWeight: set.has(i) || (baseFrom !== undefined && i >= baseFrom) ? 650 : undefined,
          }}
        >
          {ch}
        </Box>
      ))}
    </>
  );
}
