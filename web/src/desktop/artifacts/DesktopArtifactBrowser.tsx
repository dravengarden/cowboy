import { Box, Stack, ButtonBase, TextField, Menu, MenuItem } from "@mui/material";
import { FolderOutlined, DescriptionOutlined, MoreHoriz } from "@mui/icons-material";
import { useRef, useState } from "react";
import { Action, Keycap, Text, Notice, useUiTokens, uiSize } from "../../ui";
import { useReviewCommands } from "../docReview/useReviewCommands";
import { compileArtifactNotes } from "./artifactModel";
import { ArtifactViewer } from "./ArtifactViewers";
import { useArtifactBrowserController } from "./useArtifactBrowserController";

export function DesktopArtifactBrowser({ sessionId, root }: { sessionId: string; root: string }) {
  const c = useArtifactBrowserController(sessionId, root);
  const tokens = useUiTokens();
  const files = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  const chord = useRef("");
  const [switcher, setSwitcher] = useState(false);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [filter, setFilter] = useState("");
  const [comment, setComment] = useState<string | null>(null);
  const compiled = compileArtifactNotes(c.notes);
  const entries = c.entries.filter(e => e.name.toLowerCase().includes(filter.toLowerCase()));
  const file = c.preview?.value;
  function step(direction: number) {
    const list = c.entries.filter(e => e.kind === "file");
    const index = list.findIndex(e => e.path === c.path);
    const next = list[Math.max(0, Math.min(list.length - 1, index + direction))];
    if (next) c.selectFile(next.path);
  }
  const reveal = () => { setSwitcher(true); requestAnimationFrame(() => files.current?.focus()); };
  useReviewCommands("cockpit.artifact", { files: reveal, copy: () => { if (compiled) c.target.copy(compiled); } });
  const rows = entries.map(e => <ButtonBase key={e.path} data-desktop-item={e.path}
    data-desktop-current={e.path === c.path ? "true" : undefined}
    onClick={() => { if (e.kind === "dir") c.selectDirectory(e.path); else { c.selectFile(e.path); setSwitcher(false); } }}
    sx={{ display: "flex", justifyContent: "start", gap: uiSize(6), px: 1, py: 0.75, bgcolor: e.path === c.path ? tokens.accent.softBg : undefined }}>
    {e.kind === "dir" ? <FolderOutlined fontSize="small" /> : <DescriptionOutlined fontSize="small" />}
    <Text truncate>{e.name}</Text><Box sx={{ flex: 1 }} />
    <Text tone="muted">{c.notes[e.path]?.notes.length ? `${c.notes[e.path]?.notes.length} ✎` : e.size === null ? "" : e.size}</Text>
  </ButtonBase>);
  return <Stack data-desktop-region="cockpit.artifact" data-desktop-focus-default tabIndex={0}
    sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden", containerType: "inline-size" }}
    onKeyDown={e => {
      if (e.defaultPrevented || e.nativeEvent.isComposing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); c.target.stage(compiled); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const inFiles = files.current?.contains(e.target as Node);
      if (e.key === "Tab") { e.preventDefault(); if (inFiles) viewer.current?.focus(); else reveal(); }
      else if (e.key === "[") chord.current = "[";
      else if (e.key === "]") chord.current = "]";
      else if (e.key === "f" && chord.current) { step(chord.current === "[" ? -1 : 1); chord.current = ""; }
      else if (e.key === "-") reveal();
      else if (e.key === "m" && inFiles) setMore(moreRef.current);
      else if (e.key === "c" && !inFiles) setComment("");
      else if (e.key === "j" && inFiles) step(1);
      else if (e.key === "k" && inFiles) step(-1);
      else { chord.current = ""; return; }
      e.preventDefault(); e.stopPropagation();
    }}>
    <Stack direction="row" gap={1} alignItems="center" sx={{ p: 1, borderBottom: 1, borderColor: "divider" }}>
      <Text truncate>{c.directory || "Workspace"}</Text><Action onClick={reveal}>{file?.name ?? "Files"} ▾ <Keycap keys="␣F" /></Action>
      <Box sx={{ flex: 1 }} />
      <Action onClick={c.parent}>Parent</Action>
      <Action onClick={c.retry}>Refresh</Action>
      <ButtonBase ref={moreRef} aria-label="More artifact actions" onClick={e => setMore(e.currentTarget)}><MoreHoriz /><Keycap keys="m" /></ButtonBase>
      <Menu anchorEl={more} open={Boolean(more)} onClose={() => setMore(null)}>
        <MenuItem onClick={() => { c.target.copy(c.path || c.directory); setMore(null); }}>Copy path</MenuItem>
        <MenuItem onClick={() => { c.retry(); setMore(null); }}>Refresh</MenuItem>
      </Menu>
    </Stack>
    <Stack direction="row" sx={{ flex: 1, minHeight: 0, position: "relative" }}>
      <Stack ref={files} tabIndex={0} sx={{ width: "24%", minWidth: uiSize(220), maxWidth: uiSize(360), borderRight: 1, borderColor: "divider", overflow: "auto",
        "@container (max-width: 45rem)": { display: switcher ? "flex" : "none", position: "absolute", inset: "0 auto 0 0", zIndex: 2, width: "100%", maxWidth: "100%", bgcolor: tokens.surface.panel } }}>
        <TextField size="small" placeholder="Filter files" value={filter} onChange={e => setFilter(e.target.value)} />
        {c.tree?.error && <Notice tone="error">{c.tree.error}</Notice>}
        {rows}
        {c.tree?.value?.truncated && <Text tone="muted">More files not shown{c.tree.value.total_count === null ? "" : ` · ${c.tree.value.total_count} total`}</Text>}
        {switcher && <Action onClick={() => { setSwitcher(false); viewer.current?.focus(); }}>Close files</Action>}
      </Stack>
      <Box ref={viewer} tabIndex={0} sx={{ flex: 1, minWidth: 0, overflow: "auto", p: 1 }}>
        {c.preview?.error ? <Notice tone="error">{c.preview.error}</Notice> : !file ? <Text tone="muted">{c.path ? "Loading file…" : "Choose a file to read"}</Text> : <>
          {file.truncated && <Notice tone="warning">Preview truncated</Notice>}
          <ArtifactViewer key={file.path} file={file} />
        </>}
      </Box>
    </Stack>
    {comment !== null && <Stack direction="row" gap={1} sx={{ p: 1 }}>
      <TextField autoFocus fullWidth label="Note" value={comment} onChange={e => setComment(e.target.value)} />
      <Action onClick={() => { c.addNote(file?.name ?? "", file?.encoding === "utf8" ? file.text.slice(0, 1000) : file?.name ?? "", comment); setComment(null); }}>Add note</Action>
      <Action onClick={() => setComment(null)}>Cancel</Action>
    </Stack>}
    <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1} sx={{ p: 1, borderTop: 1, borderColor: "divider" }}>
      <Action disabled={!file} onClick={() => setComment("")}>Comment <Keycap keys="c" /></Action>
      <Text tone="muted">{Object.values(c.notes).reduce((sum, n) => sum + n.notes.length, 0)} pending notes</Text>
      <Box sx={{ flex: 1 }} />
      <Action disabled={!compiled} onClick={() => c.target.copy(compiled)}>Copy <Keycap keys="␣Y" /></Action>
      <Action disabled={!compiled || !c.target.target} onClick={() => c.target.stage(compiled)}>Stage <Keycap keys="⌘↵" /></Action>
    </Stack>
  </Stack>;
}
