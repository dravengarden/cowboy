import { Box, InputBase, useTheme } from "@mui/material";
import {
  ContentCopyOutlined,
  FileDownloadOutlined,
  HistoryOutlined,
  TitleOutlined,
  WidthNormalOutlined,
  WidthWideOutlined,
} from "@mui/icons-material";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import { useMemo, useRef, useState } from "react";
import { cmTheme } from "../../cmTheme";
import { livePreviewExtensions } from "../../composerExtensions";
import { Text } from "../primitives/layout";
import { useUiTokens } from "../primitives/useUiTokens";
import { ChromeAction } from "./ChromeAction";

export interface DraftEditorProps {
  title: string;
  onTitleChange: (title: string) => void;
  body: string;
  onBodyChange: (body: string) => void;
  /** Quiet status for the bottom bar, e.g. `Saved · offline-ready`. */
  status?: string | undefined;
  onCopyToSession?: (() => void) | undefined;
  onHistory?: (() => void) | undefined;
  onExport?: (() => void) | undefined;
}

/**
 * Draft document (FOCUS.md "Draft document"): an Obsidian-style editor — a
 * frameless, centred reading column whose inline title is the document's
 * first line, Markdown live preview (syntax hides off the caret line), and the
 * document's actions drawn once in a bottom bar with their keys. A Draft is
 * written here; a Doc (rendered Markdown with annotations) is read and
 * reviewed in the document reader instead.
 */
export function DraftEditor({
  title,
  onTitleChange,
  body,
  onBodyChange,
  status,
  onCopyToSession,
  onHistory,
  onExport,
}: DraftEditorProps): React.JSX.Element {
  const tokens = useUiTokens();
  const theme = useTheme();
  const titleRef = useRef<HTMLInputElement | null>(null);
  const [wide, setWide] = useState(false);
  const extensions = useMemo(
    () => [
      livePreviewExtensions(),
      cmTheme(theme),
      EditorView.lineWrapping,
      EditorView.theme({
        "&": { backgroundColor: "transparent", fontSize: "0.95rem" },
        ".cm-content": { padding: "0", lineHeight: "1.7", caretColor: tokens.accent.main },
        ".cm-line": { padding: "0" },
        "&.cm-focused": { outline: "none" },
        ".cm-scroller": { overflow: "visible" },
      }),
    ],
    [theme, tokens.accent.main],
  );
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;

  return (
    <Box
      data-ui-draft-editor=""
      sx={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
    >
      <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        <Box
          sx={{
            maxWidth: wide ? "1040px" : "720px",
            mx: "auto",
            px: "40px",
            pt: "36px",
            pb: "80px",
          }}
        >
          <InputBase
            inputRef={titleRef}
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="Untitled"
            fullWidth
            inputProps={{ "aria-label": "Draft title" }}
            sx={{
              mb: "14px",
              fontSize: "1.75rem",
              fontWeight: 720,
              letterSpacing: "-0.01em",
              color: tokens.text.primary,
              "& input::placeholder": { color: tokens.text.muted, opacity: 1 },
            }}
          />
          <CodeMirror
            value={body}
            onChange={onBodyChange}
            extensions={extensions}
            basicSetup={{
              lineNumbers: false,
              foldGutter: false,
              highlightActiveLine: false,
              highlightActiveLineGutter: false,
            }}
            theme="none"
            aria-label="Draft body"
          />
        </Box>
      </Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          height: "36px",
          px: "10px",
          flexShrink: 0,
          borderTop: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
        }}
      >
        <Text role="micro" tone="muted" truncate sx={{ flex: 1, minWidth: 0 }}>
          {`${status ?? "Saved"} · ${String(words)} words`}
        </Text>
        <ChromeAction
          label="Edit title"
          icon={<TitleOutlined />}
          shortcut="␣R"
          onClick={() => titleRef.current?.focus()}
        />
        <ChromeAction
          label="Copy to a session's Drafts (source kept)"
          icon={<ContentCopyOutlined />}
          shortcut="␣Y"
          onClick={() => onCopyToSession?.()}
        />
        <ChromeAction
          label="Recovery history"
          icon={<HistoryOutlined />}
          shortcut="␣H"
          onClick={() => onHistory?.()}
        />
        <ChromeAction
          label="Export Markdown"
          icon={<FileDownloadOutlined />}
          shortcut="␣E"
          onClick={() => onExport?.()}
        />
        <ChromeAction
          label={wide ? "Readable width" : "Wide width"}
          icon={wide ? <WidthNormalOutlined /> : <WidthWideOutlined />}
          shortcut="␣UW"
          active={wide}
          onClick={() => setWide((v) => !v)}
        />
      </Box>
    </Box>
  );
}
