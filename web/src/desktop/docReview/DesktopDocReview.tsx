import { Box, Stack, TextField } from "@mui/material";
import { Markdown } from "../../Markdown";
import { Action, Keycap, KeyScope, Text, useUiTokens, uiSize } from "../../ui";
import { shortcutKey } from "../commands/imeShortcut";
import { useDocReviewController } from "./useDocReviewController";

export interface DocReviewProps {
  kind: "workspace_file" | "session_plan" | "message_ref" | "cowboy_draft";
  docPath: string;
  revision: string;
  text: string;
  previousText?: string;
  sessionId?: string;
  onApprove?: () => void;
  focused?: boolean;
}

type Controller = ReturnType<typeof useDocReviewController>;

function DocSections({ c, previousText }: { c: Controller; previousText: string | undefined }) {
  const tokens = useUiTokens();
  return (
    <Stack direction="row" sx={{ flex: 1, minHeight: 0, minWidth: 0 }}>
      <Box
        data-cockpit-reader-scroll
        sx={{ flex: 1, minWidth: 0, overflow: "auto", p: uiSize(12) }}
      >
        {c.diff && (
          <Text tone="muted">
            {previousText === undefined ? "No previous revision available" : "Previous revision"}
          </Text>
        )}
        {c.diff && previousText !== undefined && <Markdown text={previousText} />}
        {c.sections.map((s, i) => (
          <Box
            key={i}
            ref={(el) => {
              c.sectionRefs.current[i] = el as HTMLElement | null;
            }}
            onClick={() => c.move(i)}
            sx={{ p: 1, bgcolor: i === c.current ? tokens.surface.subtle : undefined }}
          >
            <Markdown text={s.quote} />
          </Box>
        ))}
      </Box>
      {c.model.notes.length > 0 && (
        <Stack
          sx={{
            width: uiSize(220),
            maxWidth: "45%",
            overflow: "auto",
            borderLeft: 1,
            borderColor: "divider",
          }}
        >
          {c.model.notes.map((n, i) => (
            <Box
              key={n.id}
              onClick={() => c.setNote(i)}
              sx={{ p: 1, bgcolor: i === c.note ? tokens.surface.subtle : undefined }}
            >
              <Text tone="muted">
                {n.section}
                {n.resolved ? " · Resolved" : ""}
              </Text>
              <Markdown text={n.comment} />
              <Action onClick={() => c.model.resolve(n.id)}>
                {n.resolved ? "Reopen" : "Resolve"}
              </Action>
              <Action onClick={() => c.model.remove(n.id)}>Remove</Action>
            </Box>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function DocReviewBar({ c, canApprove }: { c: Controller; canApprove: boolean }) {
  return (
    <>
      {c.comment !== null && (
        <Stack direction="row" gap={1} sx={{ p: 1 }}>
          <TextField
            autoFocus
            multiline
            fullWidth
            label="Comment"
            value={c.comment}
            onChange={(e) => c.setComment(e.target.value)}
            onKeyDown={(e) => {
              const key = shortcutKey(e.nativeEvent);
              if (key === null) return;
              if (key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
                e.stopPropagation();
                c.setComment(null);
              } else if ((e.metaKey || e.ctrlKey) && !e.altKey && key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                c.save();
              }
            }}
          />
          <Action onClick={c.save}>Add</Action>
        </Stack>
      )}
      <Stack
        direction="row"
        gap={1}
        alignItems="center"
        flexWrap="wrap"
        sx={{ p: 1, borderTop: 1, borderColor: "divider" }}
      >
        <Action onClick={() => c.setComment("")}>
          Comment <Keycap keys="c" />
        </Action>
        <Text tone="muted">j/k section · gg/G ends · n/N notes · r resolve · x remove</Text>
        <Box sx={{ flex: 1 }} />
        <Action disabled={!c.compiled} onClick={() => c.target.copy(c.compiled)}>
          Copy <Keycap keys="␣Y" />
        </Action>
        <Action
          disabled={!c.target.target || !c.compiled}
          onClick={() => c.target.stage(c.compiled)}
        >
          Stage <Keycap keys="⌘↵" />
        </Action>
        <Action disabled={!canApprove} onClick={c.approve}>
          Approve <Keycap keys="⌘⇧↵" />
        </Action>
      </Stack>
    </>
  );
}

export function DocReviewSurface(props: DocReviewProps) {
  const c = useDocReviewController(props);
  return (
    <KeyScope focused={c.inScope}>
      <Stack
        data-ui-doc-review
        data-desktop-region="cockpit.doc"
        data-desktop-keys="own"
        data-desktop-focus-default
        tabIndex={0}
        onKeyDown={c.onKeyDown}
        sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}
      >
        <Stack
          direction="row"
          alignItems="center"
          gap={1}
          sx={{ p: 1, borderBottom: 1, borderColor: "divider" }}
        >
          <Text truncate>
            {props.docPath} · {props.revision}
          </Text>
          <Box sx={{ flex: 1 }} />
          <Action onClick={() => c.setDiff((v) => !v)}>
            Diff <Keycap keys="D" />
          </Action>
        </Stack>
        <DocSections c={c} previousText={props.previousText} />
        <DocReviewBar c={c} canApprove={Boolean(c.target.target || props.onApprove)} />
      </Stack>
    </KeyScope>
  );
}

export const DesktopDocReview = DocReviewSurface;
