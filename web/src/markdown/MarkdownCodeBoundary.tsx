import { Component, type ReactNode } from "react";
import { Box } from "@mui/material";

export class MarkdownCodeBoundary extends Component<
  { children: ReactNode; code: string },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error): void {
    console.warn("Markdown code highlighting fell back to source", error);
  }

  // Retry highlighting when the code changes instead of keying the boundary by
  // its content: a content key remounted the block (and its copy button) on
  // every streamed chunk, so the button flickered and a click never landed.
  override componentDidUpdate(previous: Readonly<{ code: string }>): void {
    if (this.state.failed && previous.code !== this.props.code) this.setState({ failed: false });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <Box
        component="pre"
        data-markdown-code-fallback
        sx={{
          m: 0,
          p: "12px 12px 18px",
          maxWidth: "100%",
          overflowX: "auto",
          bgcolor: "var(--cb-editor-background)",
          color: "var(--cb-text-primary)",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "0.8em",
          lineHeight: 1.5,
          WebkitOverflowScrolling: "touch",
        }}
      >
        {this.props.code}
      </Box>
    );
  }
}

