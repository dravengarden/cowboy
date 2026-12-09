import { Box } from "@mui/material";
import { type ReactNode, useRef, useState } from "react";
import type { SessionMeta } from "../../protocol";
import { ProviderIcon } from "../../ProviderIcon";
import { StatusDot } from "../../SessionStatusDot";
import { useSessionStartStore } from "../../useSessionStartController";
import { providerConfigOptions } from "../../providerConfigOptions";
import { compactOptionName, optionLabel } from "../runConfigOptions";
import { Text, UI_ICON, uiSize, useUiTokens } from "../../ui";
import { PromptConfirmModal } from "./PromptConfirmModal";
import {
  destinationUnavailable,
  PromptDestinationContext,
  type PromptSendIntent,
} from "./nonMainSend";

function PromptProviderGlyph({ session }: { session: SessionMeta }) {
  return (
    <ProviderIcon
      provider={session.provider}
      providerVersion={session.provider_version}
      providerDigest={session.provider_generation_digest}
      fontSize="inherit"
    />
  );
}

function IdentityRow({ label, session }: { label: string; session: SessionMeta }) {
  const { rawOptions } = useSessionStartStore(session.id);
  const summary = providerConfigOptions(session.provider, rawOptions)
    .filter((option) => ["Model", "Reasoning effort"].includes(optionLabel(option)))
    .map(compactOptionName)
    .join(" · ");
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        minWidth: 0,
        color: label === "Main" ? tokens.text.muted : tokens.text.primary,
        fontSize: UI_ICON.sm,
      }}
    >
      <Text role="caption" tone="muted" sx={{ width: uiSize(34), flexShrink: 0 }}>
        {label}
      </Text>
      <PromptProviderGlyph session={session} />
      <Text role="caption" tone={label === "Main" ? "muted" : "primary"} truncate sx={{ flex: 1 }}>
        {session.title}
      </Text>
      {summary && (
        <Text
          role="micro"
          tone={label === "Main" ? "muted" : "secondary"}
          truncate
          sx={{
            maxWidth: "45%",
            px: uiSize(4),
            borderRadius: uiSize(4),
            bgcolor: tokens.surface.hover,
            border: `1px solid ${tokens.border.subtle}`,
          }}
        >
          {summary}
        </Text>
      )}
      <StatusDot status={session.status} desktop />
    </Box>
  );
}

export function NonMainPromptConfirmation({
  main,
  target,
  sessions,
  writable,
  retargetMain,
  children,
}: {
  main: SessionMeta;
  target: SessionMeta | undefined;
  sessions: ReadonlyMap<string, SessionMeta>;
  writable: (id: string) => boolean;
  retargetMain?: () => void;
  children: ReactNode;
}) {
  const [pending, setPending] = useState<{ intent: PromptSendIntent; target: SessionMeta } | null>(
    null,
  );
  const active = useRef(false);
  const request = (intent: PromptSendIntent) => {
    if (active.current || target?.id !== intent.sessionId) return false;
    active.current = true;
    setPending({ intent, target });
    return true;
  };
  const intent = pending?.intent;
  const live = pending && sessions.get(pending.target.id);
  const bindingBlocked =
    intent && target?.id !== intent.sessionId ? "The Prompt binding changed." : undefined;
  const blocked =
    intent &&
    (bindingBlocked ?? destinationUnavailable(live || undefined, writable(intent.sessionId)));
  const mainBlocked = destinationUnavailable(sessions.get(main.id), writable(main.id));
  const close = () => {
    active.current = false;
    setPending(null);
  };
  const confirm = (toMain: boolean) => {
    if (
      !active.current ||
      !intent ||
      bindingBlocked ||
      (toMain ? mainBlocked || !intent.sendMain : blocked)
    )
      return;
    close();
    if (intent.valid && !intent.valid()) {
      intent.cancel?.();
      return;
    }
    if (toMain) intent.sendMain?.(main.id);
    else intent.send();
  };
  const title = pending?.target.title ?? "";
  const shortTitle = title.length > 32 ? title.slice(0, 31) + "…" : title;
  return (
    <PromptDestinationContext.Provider
      value={{ main, target, request, ...(retargetMain ? { retargetMain } : {}) }}
    >
      {children}
      {pending && intent && (
        <PromptConfirmModal
          title={`Send to ${title}, not Main?`}
          label={`Send to ${shortTitle}`}
          disabledReason={blocked}
          focusPrimary
          alternative={{
            label: "Send to Main",
            shortcut: "M",
            run: () => confirm(true),
            disabledReason:
              bindingBlocked ??
              mainBlocked ??
              (!intent.sendMain
                ? "This stored message cannot be moved safely between sessions."
                : undefined),
          }}
          detail={
            <>
              <IdentityRow label="To" session={live || pending.target} />
              <IdentityRow label="Main" session={main} />
              <Box sx={{ minWidth: 0, overflow: "hidden" }}>
                <Text
                  role="reading"
                  sx={{
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                    display: "-webkit-box",
                    WebkitBoxOrient: "vertical",
                    WebkitLineClamp: 2,
                    overflow: "hidden",
                  }}
                >
                  {intent.text.split("\n").slice(0, 2).join("\n") || "Attachments only"}
                </Text>
                <Text role="caption" tone="muted">
                  {intent.attachmentCount} attachment{intent.attachmentCount === 1 ? "" : "s"} ·{" "}
                  {intent.mode}
                </Text>
              </Box>
            </>
          }
          onConfirm={() => confirm(false)}
          onCancel={() => {
            close();
            intent.cancel?.();
          }}
        />
      )}
    </PromptDestinationContext.Provider>
  );
}
