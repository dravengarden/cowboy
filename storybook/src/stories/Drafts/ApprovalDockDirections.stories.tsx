import React from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  ExpandMoreRounded,
  GppMaybeOutlined,
  ShieldOutlined,
  WarningAmberRounded,
} from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import { ProviderMark } from "@cowboy/web/components";
import {
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type CowboyUiTokens,
} from "@cowboy/web/ui";
import { DEMO_PROVIDERS, type DemoProviderId } from "../../fixtures/providerFacts";
import {
  ConversationApprovalDock,
  type AnswerKind,
  type DockRequest,
} from "./DesktopApprovalDockDraft";

/**
 * Approval dock — three directions for owner review (L64 answer keys:
 * ␣A then a semantic letter). Same three requests in each direction:
 * a read-only delegation, a write (git push) and a production migration.
 */

type Risk = "read" | "write" | "production";

interface Choice {
  key: string;
  label: string;
  short: string;
  kind: "allow" | "always" | "no" | "instead";
}

interface Request {
  id: string;
  provider: DemoProviderId;
  agent: string;
  verb: string;
  where: string;
  risk: Risk;
  summary: string;
  command: string;
  choices: Choice[];
  waiting: string;
}

const REQUESTS: Request[] = [
  {
    id: "delegate",
    provider: "grok",
    agent: "Grok Build",
    verb: "Delegate",
    where: "ovh",
    risk: "read",
    summary: "Read the last 2 h of outbox-runner logs and summarise the 410 replays.",
    command:
      "delegate --provider grok --machine ovh --tools read-only \\\n  'journalctl -u outbox-runner --since -2h | summarise 410 replays'",
    choices: [
      { key: "Y", label: "Allow once", short: "Once", kind: "allow" },
      { key: "A", label: "Allow for this session", short: "Session", kind: "always" },
      { key: "N", label: "Decline", short: "Decline", kind: "no" },
    ],
    waiting: "1 of 3",
  },
  {
    id: "push",
    provider: "claude-code",
    agent: "Claude Code",
    verb: "Run",
    where: "hawk · cardea worktree",
    risk: "write",
    summary: "Push the outbox branch to origin.",
    command: "git push origin feat/cardea-v3-outbox",
    choices: [
      { key: "Y", label: "Yes", short: "Yes", kind: "allow" },
      {
        key: "A",
        label: "Yes, and don't ask again for git push",
        short: "Always git push",
        kind: "always",
      },
      {
        key: "C",
        label: "No, tell Claude what to do differently",
        short: "Tell it instead",
        kind: "instead",
      },
    ],
    waiting: "2 of 3",
  },
  {
    id: "migrate",
    provider: "codex",
    agent: "Codex",
    verb: "Run",
    where: "hawk → cardea-prod (D1, remote)",
    risk: "production",
    summary: "Apply migration 0014 to the production database.",
    command: "nix develop -c wrangler d1 migrations apply cardea-prod --remote",
    choices: [
      { key: "Y", label: "Approve once", short: "Once", kind: "allow" },
      { key: "A", label: "Approve for session", short: "Session", kind: "always" },
      { key: "N", label: "Deny", short: "Deny", kind: "no" },
    ],
    waiting: "3 of 3",
  },
];

function riskMeta(risk: Risk, tokens: CowboyUiTokens) {
  if (risk === "read")
    return {
      label: "Read-only",
      tone: tokens.tones.success,
      icon: <ShieldOutlined fontSize="inherit" />,
    };
  if (risk === "write")
    return {
      label: "Writes",
      tone: tokens.tones.warning,
      icon: <GppMaybeOutlined fontSize="inherit" />,
    };
  return {
    label: "Production",
    tone: tokens.tones.error,
    icon: <WarningAmberRounded fontSize="inherit" />,
  };
}

function Mark({ provider }: { provider: DemoProviderId }): React.JSX.Element {
  return <ProviderMark manifest={DEMO_PROVIDERS[provider].manifest} size={14} scaleWithFont="ui" />;
}

function CommandWell({
  command,
  scroll = true,
}: {
  command: string;
  scroll?: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="pre"
      sx={{
        m: 0,
        px: uiSize(10),
        py: uiSize(7),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.md,
        lineHeight: 1.55,
        color: tokens.text.primary,
        // Shell lines keep their own breaks; a long line scrolls instead of
        // wrapping into an orphaned "\".
        whiteSpace: scroll ? "pre" : "pre-wrap",
        overflowX: "auto",
        scrollbarWidth: "thin",
        scrollbarColor: `${tokens.border.strong} transparent`,
      }}
    >
      <Box component="span" sx={{ color: tokens.text.muted, userSelect: "none" }}>
        {"$ "}
      </Box>
      {command}
    </Box>
  );
}

/* ── Direction A: command line ──────────────────────────────────────────── */

function DirectionA({ r }: { r: Request }): React.JSX.Element {
  const tokens = useUiTokens();
  const risk = riskMeta(r.risk, tokens);
  return (
    <Box
      sx={{
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.subtle}`,
        boxShadow: tokens.shadow.panel,
        p: uiSize(10),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(8),
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), minWidth: 0 }}>
        <Mark provider={r.provider} />
        <Text role="caption" weight={650}>
          {r.agent}
        </Text>
        <Text role="caption" tone="muted">{`${r.verb.toLowerCase()} on ${r.where}`}</Text>
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(3),
            color: risk.tone.fg,
            fontSize: UI_TYPE.sm,
            fontWeight: 650,
            "& svg": { fontSize: uiSize(12) },
          }}
        >
          {risk.icon}
          {risk.label}
        </Box>
        <Box sx={{ flex: 1 }} />
        <Text role="micro" tone="muted">
          {r.waiting}
        </Text>
      </Box>
      <CommandWell command={r.command} />
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4), flexWrap: "wrap" }}>
        <Keycap keys="␣A" size="xs" />
        <Text role="micro" tone="muted" sx={{ mr: uiSize(4) }}>
          then
        </Text>
        {r.choices.map((c, i) => (
          <ButtonBase
            key={c.key}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(6),
              height: uiSize(24),
              pl: uiSize(3),
              pr: uiSize(8),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: i === 0 ? tokens.accent.softBg : "transparent",
              color:
                c.kind === "no"
                  ? tokens.tones.error.fg
                  : i === 0
                    ? tokens.accent.main
                    : tokens.text.primary,
              fontSize: UI_TYPE.sm,
              fontWeight: i === 0 ? 680 : 560,
              "&:hover": { bgcolor: tokens.surface.hover },
            }}
          >
            <Keycap keys={c.key} size="xs" state={i === 0 ? "active" : "available"} />
            {c.label}
          </ButtonBase>
        ))}
      </Box>
    </Box>
  );
}

/* ── Direction B: decision card ─────────────────────────────────────────── */

function DirectionB({ r }: { r: Request }): React.JSX.Element {
  const tokens = useUiTokens();
  const risk = riskMeta(r.risk, tokens);
  const [first, ...rest] = r.choices;
  const negative = rest.filter((c) => c.kind === "no" || c.kind === "instead");
  const secondary = rest.filter((c) => c.kind !== "no" && c.kind !== "instead");
  return (
    <Box
      sx={{
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.subtle}`,
        boxShadow: tokens.shadow.panel,
        overflow: "hidden",
      }}
    >
      <Box sx={{ display: "flex", gap: uiSize(10), p: uiSize(12), pb: uiSize(10) }}>
        <Box
          sx={{
            width: uiSize(30),
            height: uiSize(30),
            flexShrink: 0,
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: risk.tone.bg,
            color: risk.tone.fg,
            display: "grid",
            placeItems: "center",
            "& svg": { fontSize: uiSize(16) },
          }}
        >
          {risk.icon}
        </Box>
        <Box
          sx={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: uiSize(2) }}
        >
          <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(6) }}>
            <Text role="section">{r.summary}</Text>
          </Box>
          <Box
            sx={{ display: "flex", alignItems: "center", gap: uiSize(5), color: tokens.text.muted }}
          >
            <Mark provider={r.provider} />
            <Text role="micro" tone="muted">{`${r.agent} · ${r.where} · `}</Text>
            <Text role="micro" sx={{ color: risk.tone.fg }}>
              {risk.label}
            </Text>
            <Box sx={{ flex: 1 }} />
            <Text role="micro" tone="muted">{`${r.waiting} waiting`}</Text>
          </Box>
        </Box>
      </Box>
      <Box sx={{ px: uiSize(12), pb: uiSize(10) }}>
        <CommandWell command={r.command} />
      </Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          px: uiSize(12),
          py: uiSize(8),
          bgcolor: tokens.surface.subtle,
          borderTop: `1px solid ${tokens.border.subtle}`,
        }}
      >
        {first ? (
          <ButtonBase
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(8),
              height: uiSize(28),
              whiteSpace: "nowrap",
              flexShrink: 0,
              px: uiSize(12),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: tokens.accent.main,
              color: tokens.accent.contrastText,
              fontSize: UI_TYPE.base,
              fontWeight: 680,
            }}
          >
            {first.label}
            <Keycap keys={first.key} size="xs" surface="onSolid" />
          </ButtonBase>
        ) : null}
        {secondary.map((c) => (
          <ButtonBase
            key={c.key}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(6),
              height: uiSize(28),
              whiteSpace: "nowrap",
              flexShrink: 0,
              px: uiSize(8),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              fontSize: UI_TYPE.base,
              fontWeight: 560,
              color: tokens.text.primary,
              "&:hover": { bgcolor: tokens.surface.hover },
            }}
          >
            {c.short}
            <Keycap keys={c.key} size="xs" />
          </ButtonBase>
        ))}
        <Box sx={{ flex: 1 }} />
        {negative.map((c) => (
          <ButtonBase
            key={c.key}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(6),
              height: uiSize(28),
              whiteSpace: "nowrap",
              flexShrink: 0,
              px: uiSize(8),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              fontSize: UI_TYPE.base,
              fontWeight: 600,
              color: tokens.tones.error.fg,
              "&:hover": { bgcolor: tokens.tones.error.bg },
            }}
          >
            {c.short}
            <Keycap keys={c.key} size="xs" />
          </ButtonBase>
        ))}
        <Box
          sx={{
            display: "inline-flex",
            whiteSpace: "nowrap",
            flexShrink: 0,
            alignItems: "center",
            gap: uiSize(4),
            pl: uiSize(6),
            borderLeft: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <Keycap keys="␣A" size="xs" />
          <Text role="micro" tone="muted">
            + key
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

/* ── Direction C: inline row ────────────────────────────────────────────── */

function DirectionC({ r }: { r: Request }): React.JSX.Element {
  const tokens = useUiTokens();
  const risk = riskMeta(r.risk, tokens);
  const firstLine = r.command
    .split("\n")
    .map((l) => l.trim())
    .join(" ");
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        minWidth: 0,
        px: uiSize(10),
        height: uiSize(36),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.accent.softBorder}`,
      }}
    >
      <Box sx={{ color: risk.tone.fg, display: "inline-flex", "& svg": { fontSize: uiSize(14) } }}>
        {risk.icon}
      </Box>
      <Mark provider={r.provider} />
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.md,
          color: tokens.text.primary,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
        title={r.command}
      >
        {firstLine}
      </Box>
      <ButtonBase
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(3),
          color: tokens.text.muted,
          fontSize: UI_TYPE.sm,
        }}
      >
        <ExpandMoreRounded sx={{ fontSize: uiSize(14) }} />
        <Keycap keys="E" size="xs" />
      </ButtonBase>
      <Box
        sx={{ width: "1px", alignSelf: "stretch", my: uiSize(7), bgcolor: tokens.border.subtle }}
      />
      <Keycap keys="␣A" size="xs" />
      {r.choices.map((c, i) => (
        <ButtonBase
          key={c.key}
          title={c.label}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(24),
            px: uiSize(6),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: i === 0 ? tokens.accent.main : "transparent",
            color:
              i === 0
                ? tokens.accent.contrastText
                : c.kind === "no" || c.kind === "instead"
                  ? tokens.tones.error.fg
                  : tokens.text.primary,
            fontSize: UI_TYPE.sm,
            fontWeight: 640,
            whiteSpace: "nowrap",
          }}
        >
          <Keycap keys={c.key} size="xs" surface={i === 0 ? "onSolid" : "default"} />
          {c.short}
        </ButtonBase>
      ))}
    </Box>
  );
}

/* ── Final: B card + A keys, C row for read-only (L71) ──────────────────── */

const KIND: Record<Choice["kind"], AnswerKind> = {
  allow: "allow_once",
  always: "allow_always",
  no: "reject_once",
  instead: "change_course",
};

function toDock(r: Request): DockRequest {
  return {
    key: r.id,
    kind: r.verb === "Delegate" ? "call" : "permission",
    title: r.summary,
    summary: r.summary,
    agent: r.agent,
    where: r.where,
    risk: r.risk,
    mark: <Mark provider={r.provider} />,
    subject: r.command,
    choices: r.choices.map((c, i) => ({
      id: c.key,
      label: c.label,
      kind: KIND[c.kind],
      primary: i === 0,
      reject: c.kind === "no" || c.kind === "instead",
    })),
  };
}

function Final({ r, course = false }: { r: Request; course?: boolean }): React.JSX.Element {
  const [taken, setTaken] = React.useState<string | null>(null);
  const [courseOpen, setCourseOpen] = React.useState(course);
  const [position, total] = r.waiting.split(" of ").map(Number);
  return (
    <ConversationApprovalDock
      request={toDock(r)}
      position={position ?? 1}
      total={total ?? 1}
      takenId={taken}
      focused={false}
      courseOpen={courseOpen}
      onAnswer={(id) => {
        if (id === "C") setCourseOpen(true);
        else setTaken(id);
      }}
      onSendCourse={() => setCourseOpen(false)}
      onCancelCourse={() => setCourseOpen(false)}
    />
  );
}

function Column({
  title,
  thesis,
  render,
}: {
  title: string;
  thesis: string;
  render: (r: Request) => React.ReactNode;
}): React.JSX.Element {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), minWidth: 0 }}>
      <Box>
        <Text role="section">{title}</Text>
        <Text role="caption" tone="muted" as="div">
          {thesis}
        </Text>
      </Box>
      {REQUESTS.map((r) => (
        <Box key={r.id}>{render(r)}</Box>
      ))}
    </Box>
  );
}

function Board(): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        p: uiSize(20),
        display: "grid",
        gridTemplateColumns: "repeat(auto-fill, minmax(460px, 1fr))",
        gap: uiSize(24),
        alignItems: "start",
        bgcolor: tokens.surface.canvas,
        minHeight: "100vh",
        boxSizing: "border-box",
      }}
    >
      <Box sx={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: uiSize(12), maxWidth: uiSize(1100) }}>
        <Box>
          <Text role="section">Final · at conversation width</Text>
          <Text role="caption" tone="muted" as="div">
            The read-only delegation keeps one row while it fits; the push and the migration are cards. Narrow the pane and the row turns into the card.
          </Text>
        </Box>
        {REQUESTS.map((r) => (
          <Final key={r.id} r={r} />
        ))}
      </Box>
      <Column
        title="Final · Card for risk, row for read-only"
        thesis="Chosen (L71): B's risk-first card with A's full ␣A+letter keys on every choice; a read-only request stays one C row and ␣AE expands it. Last item: Change course open."
        render={(r) => <Final r={r} />}
      />
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(12), minWidth: 0 }}>
        <Box>
          <Text role="section">Final · Change course</Text>
          <Text role="caption" tone="muted" as="div">
            C declines and asks what to do instead; ⌘↵ sends, Esc goes back.
          </Text>
        </Box>
        {REQUESTS.filter((r) => r.id === "push").map((r) => (
          <Box key={r.id}>
            <Final r={r} course />
          </Box>
        ))}
      </Box>
      <Column
        title="A · Command line"
        thesis="Terminal-native: who · where · risk on one line, the command as a real shell block, answers as a key-first menu row behind one ␣A."
        render={(r) => <DirectionA r={r} />}
      />
      <Column
        title="B · Decision card"
        thesis="Risk-forward: plain-language summary first, the command as evidence, one primary answer, the refusals set apart on the right."
        render={(r) => <DirectionB r={r} />}
      />
      <Column
        title="C · Inline row"
        thesis="Pilot density: one 36px row at the foot of the conversation; E expands the command; ␣A then a letter."
        render={(r) => <DirectionC r={r} />}
      />
    </Box>
  );
}

const meta = preview.meta({
  title: "Drafts/Approval Dock Directions",
  component: Board,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
});

export default meta;

export const Overview = meta.story({ name: "Overview" });
