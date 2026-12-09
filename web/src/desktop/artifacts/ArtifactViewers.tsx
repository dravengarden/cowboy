import { Box, Stack, TextField } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { PushPinOutlined, ArrowDownward, AnchorOutlined } from "@mui/icons-material";
import type { ArtifactFileResponse } from "../../api/artifactBrowserApi";
import { Markdown } from "../../Markdown";
import { Action, Keycap, Text, UI_FONT_FAMILY, uiSize } from "../../ui";
import { isEditableTarget } from "../commands/desktopKeyOwnership";
import { shortcutKey } from "../commands/imeShortcut";
import { metadataFields, viewerKind } from "./artifactModel";
import { SpecMetadataCard, type SpecMetadataCardProps } from "./SpecMetadataCard";

function Code({ text, language }: { text: string; language: string }) {
  const fence = "`".repeat(
    Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length + 1)),
  );
  return <Markdown text={fence + language + "\n" + text + "\n" + fence} />;
}
function Metadata({ text }: { text: string }) {
  const [raw, setRaw] = useState(false);
  return (
    <Stack
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
        if (shortcutKey(e.nativeEvent) !== "r") return;
        e.stopPropagation();
        setRaw((v) => !v);
      }}
      gap={1}
    >
      <Action onClick={() => setRaw((v) => !v)}>
        {raw ? "Metadata" : "Raw TypeScript"} <Keycap keys="r" />
      </Action>
      {raw ? (
        <Code text={text} language="typescript" />
      ) : (
        metadataFields(text).map(([key, value]) => (
          <Stack key={key} direction="row" gap={2}>
            <Text tone="muted">{key}</Text>
            <Text>{value}</Text>
          </Stack>
        ))
      )}
    </Stack>
  );
}
function JsonNode({ name, value }: { name: string; value: unknown }) {
  if (value && typeof value === "object")
    return (
      <Box component="details" open>
        <Box component="summary">
          {name} · {Object.keys(value).length}
        </Box>
        <Box sx={{ pl: 2 }}>
          {Object.entries(value).map(([key, child]) => (
            <JsonNode key={key} name={key} value={child} />
          ))}
        </Box>
      </Box>
    );
  return (
    <Box>
      {name}: {JSON.stringify(value)}
    </Box>
  );
}
function Json({ text, lines }: { text: string; lines: boolean }) {
  try {
    const value: unknown = lines
      ? text
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : JSON.parse(text);
    return (
      <Box sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
        <JsonNode name="root" value={value} />
      </Box>
    );
  } catch {
    return <Code text={text} language="json" />;
  }
}
function Log({ text }: { text: string }) {
  const [follow, setFollow] = useState(true);
  const [heldAt, setHeldAt] = useState(0);
  const [query, setQuery] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const rows = text.split("\n");
  useEffect(() => {
    if (follow && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [text, follow]);
  const hold = () => {
    setHeldAt(rows.length);
    setFollow(false);
  };
  return (
    <Stack
      sx={{ height: "100%", minHeight: 0 }}
      tabIndex={0}
      onKeyDown={(e) => {
        if (isEditableTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
        const key = shortcutKey(e.nativeEvent);
        if (key === "F") hold();
        else if (key === "G") setFollow(true);
        else if (key === "/") search.current?.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Stack direction="row" gap={1} alignItems="center">
        {follow ? <AnchorOutlined fontSize="small" /> : <PushPinOutlined fontSize="small" />}
        <Text>{follow ? "Following" : `Held · ${Math.max(0, rows.length - heldAt)} new`}</Text>
        <Action
          icon={follow ? <PushPinOutlined /> : <ArrowDownward />}
          onClick={follow ? hold : () => setFollow(true)}
        >
          {follow ? "Stay here" : "Latest"} <Keycap keys={follow ? "F" : "G"} />
        </Action>
        <TextField
          size="small"
          placeholder="Search log"
          inputRef={search}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </Stack>
      <Box
        ref={scroll}
        sx={{ overflow: "auto", flex: 1, fontFamily: UI_FONT_FAMILY.mono, whiteSpace: "pre-wrap" }}
      >
        {rows.map(
          (line, i) =>
            (!query || line.toLowerCase().includes(query.toLowerCase())) && (
              <Box key={i}>
                <Box component="span" sx={{ color: "text.secondary", mr: 2 }}>
                  {i + 1}
                </Box>
                {line}
              </Box>
            ),
        )}
      </Box>
    </Stack>
  );
}
function ImageViewer({ file }: { file: Extract<ArtifactFileResponse, { encoding: "base64" }> }) {
  const [fit, setFit] = useState(true);
  return (
    <Stack
      gap={1}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
        if (shortcutKey(e.nativeEvent) !== "z") return;
        e.stopPropagation();
        setFit((v) => !v);
      }}
    >
      <Action onClick={() => setFit((v) => !v)}>
        {fit ? "Fit" : "100%"} <Keycap keys="z" />
      </Action>
      <Box
        component="img"
        alt={file.name}
        src={`data:${file.mime_hint};base64,${file.base64}`}
        sx={{ maxWidth: fit ? "100%" : "none", objectFit: "contain" }}
      />
    </Stack>
  );
}
export function ArtifactViewer({
  file,
  ...spec
}: { file: ArtifactFileResponse } & Omit<SpecMetadataCardProps, "text">) {
  const kind = viewerKind(file);
  if (kind === "image" && file.encoding === "base64") return <ImageViewer file={file} />;
  if (file.encoding !== "utf8")
    return (
      <Stack gap={1} sx={{ p: uiSize(16) }}>
        <Text>{file.name}</Text>
        <Text tone="muted">
          {file.size === null ? "Unknown size" : `${file.size} bytes`} · {file.mime_hint}
        </Text>
        <Text tone="muted">No preview available</Text>
      </Stack>
    );
  switch (kind) {
    case "markdown":
      return <Markdown text={file.text} frontmatter />;
    case "metadata":
      return <Metadata text={file.text} />;
    case "specMetadata":
      return <SpecMetadataCard text={file.text} {...spec} />;
    case "json":
      return <Json text={file.text} lines={file.name.endsWith(".jsonl")} />;
    case "log":
      return <Log text={file.text} />;
    case "diff":
      return <Code text={file.text} language="diff" />;
    default:
      return <Code text={file.text} language={file.name.split(".").pop() ?? ""} />;
  }
}
