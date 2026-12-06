import { Box, Stack, TextField } from "@mui/material";
import { useState, useRef } from "react";
import { Markdown } from "../../Markdown";
import { Action, Keycap, Text, useUiTokens, uiSize } from "../../ui";
import { compileReviewText, reviewSections } from "./annotations";
import { useReviewCommands } from "./useReviewCommands";
import { useAnnotations, useReviewTarget } from "./useDocReviewController";

export interface DocReviewProps {
  kind: "workspace_file" | "session_plan" | "message_ref" | "cowboy_draft";
  docPath: string;
  revision: string;
  text: string;
  previousText?: string;
  sessionId?: string;
  onApprove?: () => void;
}

export function DocReviewSurface(props: DocReviewProps) {
  const { docPath, revision, text } = props;
  const model = useAnnotations(docPath, revision);
  const target = useReviewTarget(props.sessionId);
  const tokens = useUiTokens();
  const sections = reviewSections(text);
  const [current, setCurrent] = useState(0);
  const [note, setNote] = useState(0);
  const [comment, setComment] = useState<string | null>(null);
  const [diff, setDiff] = useState(false);
  const pendingGo = useRef(false);
  const sectionRefs = useRef<(HTMLElement | null)[]>([]);
  const compiled = compileReviewText(docPath, revision, model.notes);
  useReviewCommands("cockpit.doc", { copy: () => { if (compiled) target.copy(compiled); } });
  const move = (index: number) => {
    const next = Math.max(0, Math.min(index, sections.length - 1));
    setCurrent(next);
    sectionRefs.current[next]?.scrollIntoView({ block: "nearest" });
  };
  const save = () => {
    const section = sections[current];
    if (section && comment?.trim()) model.add(section.section, section.quote, comment.trim());
    setComment(null);
  };
  const approve = () => props.onApprove ? props.onApprove() : target.stage(`Approved ${docPath} @ ${revision}`);
  return (
    <Stack data-desktop-region="cockpit.doc" data-desktop-focus-default tabIndex={0}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.defaultPrevented) return;
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key === "Enter") {
          e.preventDefault();
          if (e.shiftKey) approve(); else target.stage(compiled);
          return;
        }
        if (mod || e.altKey) return;
        const selected = model.notes[note];
        switch (e.key) {
          case "j": move(current + 1); break;
          case "k": move(current - 1); break;
          case "g": if (pendingGo.current) move(0); pendingGo.current = !pendingGo.current; break;
          case "G": move(sections.length - 1); break;
          case "c": setComment(""); break;
          case "n": setNote(Math.min(note + 1, model.notes.length - 1)); break;
          case "N": setNote(Math.max(note - 1, 0)); break;
          case "r": if (selected) model.resolve(selected.id); break;
          case "x": if (selected) model.remove(selected.id); break;
          case "D": setDiff(v => !v); break;
          default: pendingGo.current = false; return;
        }
        e.preventDefault();
        e.stopPropagation();
      }}
      sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ p: 1, borderBottom: 1, borderColor: "divider" }}>
        <Text truncate>{docPath} · {revision}</Text>
        <Box sx={{ flex: 1 }} />
        <Action onClick={() => setDiff(v => !v)}>Diff <Keycap keys="D" /></Action>
      </Stack>
      <Stack direction="row" sx={{ flex: 1, minHeight: 0 }}>
        <Box sx={{ flex: 1, minWidth: 0, overflow: "auto", p: uiSize(12) }}>
          {diff && <Text tone="muted">{props.previousText === undefined ? "No previous revision available" : "Previous revision"}</Text>}
          {diff && props.previousText !== undefined && <Markdown text={props.previousText} />}
          {sections.map((s, i) =>
            <Box key={i} ref={el => { sectionRefs.current[i] = el as HTMLElement | null; }}
              onClick={() => move(i)} sx={{ p: 1, bgcolor: i === current ? tokens.surface.subtle : undefined }}>
              <Markdown text={s.quote} />
            </Box>)}
        </Box>
        {model.notes.length > 0 && <Stack sx={{ width: uiSize(220), overflow: "auto", borderLeft: 1, borderColor: "divider" }}>
          {model.notes.map((n, i) => <Box key={n.id} onClick={() => setNote(i)} sx={{ p: 1, bgcolor: i === note ? tokens.surface.subtle : undefined }}>
            <Text tone="muted">{n.section}{n.resolved ? " · Resolved" : ""}</Text>
            <Markdown text={n.comment} />
            <Action onClick={() => model.resolve(n.id)}>{n.resolved ? "Reopen" : "Resolve"}</Action>
            <Action onClick={() => model.remove(n.id)}>Remove</Action>
          </Box>)}
        </Stack>}
      </Stack>
      {comment !== null && <Stack direction="row" gap={1} sx={{ p: 1 }}>
        <TextField autoFocus multiline fullWidth label="Comment" value={comment} onChange={e => setComment(e.target.value)}
          onKeyDown={e => { if (e.nativeEvent.isComposing) return; if (e.key === "Escape") { e.stopPropagation(); setComment(null); } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); e.stopPropagation(); save(); } }} />
        <Action onClick={save}>Add</Action>
      </Stack>}
      <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" sx={{ p: 1, borderTop: 1, borderColor: "divider" }}>
        <Action onClick={() => setComment("")}>Comment <Keycap keys="c" /></Action>
        <Text tone="muted">j/k section · gg/G ends · n/N notes · r resolve · x remove</Text>
        <Box sx={{ flex: 1 }} />
        <Action disabled={!compiled} onClick={() => target.copy(compiled)}>Copy <Keycap keys="␣Y" /></Action>
        <Action disabled={!target.target || !compiled} onClick={() => target.stage(compiled)}>Stage <Keycap keys="⌘↵" /></Action>
        <Action disabled={!target.target && !props.onApprove} onClick={approve}>Approve <Keycap keys="⌘⇧↵" /></Action>
      </Stack>
    </Stack>
  );
}

export const DesktopDocReview = DocReviewSurface;
