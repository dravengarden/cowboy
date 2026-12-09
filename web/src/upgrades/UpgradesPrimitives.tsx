import type { ReactNode } from "react";
import {
  Action,
  Stack,
  Surface,
  Text,
  StatusBadge,
  StatusGlyph,
  useUiTokens,
} from "../ui/primitives";
import { UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import {
  buildUpgradeHandoffPrompt,
  type ReadingStatus,
  type UpgradeHandoffTarget,
} from "./upgradesModel";
import type { UpgradeHandoff } from "./useUpgradeHandoff";

export type HandoffProps = { handoff: UpgradeHandoff; compact: boolean };

/** Keep Mobile hit targets physical even when the user scales text or
 * Action's shared coarse-pointer fallback would use rem units. */
export function upgradeActionSx(compact: boolean, desktopHeight = 28) {
  return {
    minHeight: compact ? "44px" : uiSize(desktopHeight),
    "@media (pointer: coarse)": { minHeight: "44px" },
  };
}

export function CopyUpgradeButton({
  target,
  handoff,
  compact,
}: HandoffProps & { target: UpgradeHandoffTarget }) {
  const feedback =
    handoff.feedback?.prompt === buildUpgradeHandoffPrompt(target) ? handoff.feedback : null;
  return (
    <Stack gap="xxs" sx={{ width: "fit-content", maxWidth: "100%" }}>
      <Action
        variant="subtle"
        density={compact ? "touch" : "comfortable"}
        ariaLabel="Copy /matrix:upgrade"
        onClick={() => handoff.onCopy(target)}
        sx={{
          height: "auto",
          ...upgradeActionSx(compact),
          maxWidth: "100%",
          whiteSpace: "normal",
          py: uiSize(4),
        }}
      >
        Copy{" "}
        <Text role="mono" tone="accent">
          /matrix:upgrade
        </Text>
      </Action>
      {/* The status always owns this line, including during the async copy. */}
      <div
        role="status"
        style={{ height: uiSize(16), width: 0, minWidth: "100%", overflow: "hidden" }}
      >
        <Text role="micro" tone={feedback?.copied === false ? "error" : "secondary"} truncate>
          {feedback ? (feedback.copied ? "Copied" : "Copy failed · try again") : ""}
        </Text>
      </div>
    </Stack>
  );
}

export function UpgradeCard({ children }: { children: ReactNode }) {
  return (
    <Surface padding="md" radius="panel">
      <Stack gap="sm">{children}</Stack>
    </Surface>
  );
}

export function UpgradeGrid({ children, columns = 2 }: { children: ReactNode; columns?: 2 | 4 }) {
  return (
    <Stack
      sx={{
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        "@container upgrades (min-width: 620px)": {
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        },
      }}
    >
      {children}
    </Stack>
  );
}

export function Fact({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <Stack gap="xxs">
      <Text role="micro" tone="secondary">
        {label}
      </Text>
      <Text role={mono ? "mono" : "body"} sx={{ overflowWrap: "anywhere" }}>
        {children}
      </Text>
    </Stack>
  );
}

export function CountCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail: ReactNode;
}) {
  return (
    <UpgradeCard>
      <Text role="caption" tone="secondary" weight={UI_WEIGHT.medium}>
        {label}
      </Text>
      <Text role="title" tabular sx={{ fontSize: UI_TYPE["2xl"] }}>
        {value}
      </Text>
      <Text role="caption" tone="secondary">
        {detail}
      </Text>
    </UpgradeCard>
  );
}

export function ReadingBadge({ status }: { status: ReadingStatus }) {
  // The shared badge primitive renders lifecycle words as glyphs. Preserve
  // their readable evidence label alongside the glyph in this inspector.
  if (
    status.label === "Failed" ||
    status.label === "Pending" ||
    status.label === "Idle" ||
    status.label === "Completed" ||
    status.label === "Interrupted"
  ) {
    const glyph =
      status.label === "Failed"
        ? "failed"
        : status.label === "Completed" || status.label === "Idle"
          ? "done"
          : status.label === "Interrupted"
            ? "interrupted"
            : "waiting";
    return (
      <Stack direction="row" gap="xs" align="center">
        <StatusGlyph status={glyph} label={status.label} />
        <Text role="caption">{status.label}</Text>
      </Stack>
    );
  }
  return <StatusBadge label={status.label} tone={status.tone} />;
}

export function FilterPills<T extends string | null>({
  label,
  options,
  value,
  onChange,
  compact,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  compact: boolean;
}) {
  return (
    <div role="group" aria-label={label}>
      <Stack gap="xs">
        <Text role="micro" tone="secondary">
          {label}
        </Text>
        <Stack direction="row" wrap gap="xs">
          {options.map((option) => (
            <Action
              key={option.value ?? "all-machines"}
              variant="secondary"
              density={compact ? "touch" : "comfortable"}
              active={option.value === value}
              ariaLabel={option.label}
              onClick={() => onChange(option.value)}
              sx={{
                height: "auto",
                ...upgradeActionSx(compact),
                maxWidth: "100%",
                whiteSpace: "normal",
                py: uiSize(4),
              }}
            >
              {option.label}
            </Action>
          ))}
        </Stack>
      </Stack>
    </div>
  );
}

export function EvidenceSection({ title, children }: { title: string; children: ReactNode }) {
  const tokens = useUiTokens();
  return (
    <Stack gap="sm">
      <Text
        role="section"
        as="h3"
        sx={{ m: 0, pb: uiSize(4), borderBottom: `1px solid ${tokens.border.subtle}` }}
      >
        {title}
      </Text>
      {children}
    </Stack>
  );
}
