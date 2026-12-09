import { useState } from "react";
import { Box, Chip, Stack } from "@mui/material";
import type { SpecFileSnapshot } from "../../api/specReviewApi";
import { Markdown } from "../../Markdown";
import { Action, Keycap, Notice, Text } from "../../ui";
import { ReviewCommands, reviewCommand } from "../docReview/useReviewCommands";

export interface SpecMetadataCardProps {
  text: string;
  snapshot?: SpecFileSnapshot;
  closedIn?: string;
  focused?: boolean;
  openPath?: (path: string) => void;
  resolveRef?: (ref: string) => string | undefined;
  copy?: (text: string) => void;
}

function RawTypeScript({ text }: { text: string }) {
  const fence = "`".repeat(
    Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length + 1)),
  );
  return <Markdown text={fence + "typescript\n" + text + "\n" + fence} />;
}

export function SpecMetadataCard({
  text,
  snapshot,
  closedIn,
  focused = true,
  openPath,
  resolveRef,
  copy,
}: SpecMetadataCardProps) {
  const [raw, setRaw] = useState(false);
  const toggle = () => setRaw((v) => !v);
  const meta = snapshot?.spec_meta;
  const status = closedIn ? "Closed" : snapshot?.derived_state;
  return (
    <Stack gap={1} sx={{ p: 1 }}>
      <ReviewCommands
        enabled={focused}
        commands={[
          reviewCommand(
            "cockpit.artifact",
            "rawSpec",
            "Toggle raw spec metadata",
            { vimSequence: ["r"] },
            toggle,
          ),
        ]}
      />
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap">
        {status && (
          <Chip
            color={status === "Approved" ? "success" : status === "Amended" ? "warning" : "default"}
            variant="outlined"
            label={status}
            size="small"
          />
        )}
        <Box sx={{ flex: 1 }} />
        <Action onClick={toggle}>
          {raw ? "Metadata" : "Raw TypeScript"} <Keycap keys="r" />
        </Action>
      </Stack>
      {closedIn && (
        <Notice compact tone="neutral">
          Closed in {closedIn.slice(0, 12)} · read-only snapshot
        </Notice>
      )}
      {raw || !meta ? (
        <>
          {!meta && !closedIn && (
            <Notice tone="warning">Vasco metadata unavailable; showing source.</Notice>
          )}
          <RawTypeScript text={text} />
        </>
      ) : (
        <>
          <Text>{meta.title}</Text>
          <Text tone="muted">
            {meta.id} · {meta.kind}
            {meta.created ? ` · ${meta.created}` : ""}
          </Text>
          <Text tone="muted">Areas</Text>
          <Stack direction="row" flexWrap="wrap" gap={0.5}>
            {meta.areas.map((area) => (
              <Chip key={area} label={area} size="small" variant="outlined" />
            ))}
          </Stack>
          <Text tone="muted">Targets</Text>
          {meta.targets.map((path) => (
            <Action
              key={path}
              onClick={() => openPath?.(path)}
              disabled={!openPath}
              sx={{ justifyContent: "flex-start", overflowWrap: "anywhere" }}
            >
              {path}
            </Action>
          ))}
          {meta.refs && meta.refs.length > 0 && (
            <>
              <Text tone="muted">References</Text>
              {meta.refs.map((ref) => {
                const path = resolveRef?.(ref);
                return (
                  <Action
                    key={ref}
                    onClick={() => (path ? openPath?.(path) : copy?.(ref))}
                    disabled={path ? !openPath : !copy}
                    sx={{ justifyContent: "flex-start" }}
                  >
                    {ref}
                    {path ? "" : " · Copy reference"}
                  </Action>
                );
              })}
            </>
          )}
          {meta.approved && (
            <Stack gap={0.5} sx={{ overflowWrap: "anywhere" }}>
              <Text tone="muted">
                Last approval · {meta.approved.at} · {meta.approved.by}
              </Text>
              <Text>{meta.approved.digest}</Text>
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
