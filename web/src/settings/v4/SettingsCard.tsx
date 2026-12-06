import { Box, Button, Stack } from "@mui/material";
import { useRef, useState, type ReactNode } from "react";

export function SettingsCard({
  title,
  shortcut,
  children,
  initiallyOpen = false,
}: {
  title: string;
  shortcut: string;
  children: ReactNode;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const header = useRef<HTMLButtonElement>(null);
  function toggle() {
    const top = header.current?.getBoundingClientRect().top;
    setOpen(!open);
    if (open && top !== undefined)
      requestAnimationFrame(() => {
        const node = header.current;
        const scroll = node?.closest("[data-settings-scroll]");
        if (node && scroll) scroll.scrollTop += node.getBoundingClientRect().top - top;
      });
  }
  return (
    <Box
      component="section"
      data-settings-card={title}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}
    >
      <Button
        ref={header}
        data-settings-card-toggle
        data-settings-shortcut={shortcut.toLowerCase()}
        aria-expanded={open}
        onClick={toggle}
        fullWidth
        sx={{
          position: "sticky",
          top: 42,
          zIndex: 2,
          bgcolor: "background.paper",
          justifyContent: "space-between",
          textTransform: "none",
        }}
      >
        {title}{" "}
        <span>
          {shortcut} · {open ? "−" : "+"}
        </span>
      </Button>
      {open && (
        <Stack spacing={1.5} sx={{ p: 2 }}>
          {children}
        </Stack>
      )}
    </Box>
  );
}
