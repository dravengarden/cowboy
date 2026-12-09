import { Box, Switch, Tooltip } from "@mui/material";
import { type ReactNode, useContext, useEffect, useRef } from "react";
import { Keycap, Text, UI_ICON, UI_RADIUS, UI_TYPE, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { RunConfigPaneActiveContext, UnsavedFrom } from "../RunConfigControls";
import { RUN_CONFIG_STEP_EVENT } from "../runConfigNavigation";
import { runConfigToolsSx } from "./runConfigToolsStyles";

export function ContextField({
  label,
  shortcut,
  detail,
  savedName,
  children,
  onStep,
  disabled = false,
  toggle = false,
}: {
  label: string;
  shortcut: string;
  detail?: string | undefined;
  savedName?: string | undefined;
  children: ReactNode;
  onStep?: ((delta: -1 | 1) => void) | undefined;
  toggle?: boolean;
  disabled?: boolean;
}) {
  const active = useContext(RunConfigPaneActiveContext);
  const row = useRef<HTMLDivElement>(null);
  const step = useRef(onStep);
  step.current = onStep;
  useEffect(() => {
    const element = row.current;
    const handle = (event: Event) => {
      if (!step.current) return;
      event.preventDefault();
      step.current((event as CustomEvent<{ delta: -1 | 1 }>).detail.delta);
    };
    element?.addEventListener(RUN_CONFIG_STEP_EVENT, handle);
    return () => element?.removeEventListener(RUN_CONFIG_STEP_EVENT, handle);
  }, []);
  return (
    <Box
      ref={row}
      data-config-row
      data-context-field
      data-settings-row={toggle || undefined}
      data-config-shortcut={shortcut.toLowerCase()}
      data-config-changed={savedName !== undefined || undefined}
      sx={{
        display: "grid",
        gridTemplateColumns: `minmax(0, ${uiSize(130)}) minmax(0, 1fr)`,
        alignItems: "center",
        gap: uiSize(6),
        minWidth: 0,
        "&& .MuiFormLabel-root": {
          position: "absolute",
          width: 1,
          height: 1,
          clipPath: "inset(50%)",
          overflow: "hidden",
        },
        "&& .MuiFormHelperText-root": { fontSize: UI_TYPE.xs, m: 0 },
        "&& .MuiInputBase-root": {
          mt: 0,
          boxSizing: "border-box",
          minHeight: uiSize(24),
          height: uiSize(24),
          borderRadius: `${UI_RADIUS.control}px`,
          fontSize: UI_TYPE.xs,
          bgcolor: tokenVar("surface.panel"),
          border: `1px solid ${tokenVar("border.subtle")}`,
          "& .MuiInputBase-input": { py: 0, px: uiSize(6), fontSize: UI_TYPE.xs, minHeight: 0, lineHeight: 1.3 },
          "& .MuiSelect-select.MuiInputBase-input": { pr: uiSize(24) },
          "& .MuiSvgIcon-root": { fontSize: UI_ICON.sm, width: UI_ICON.sm, height: UI_ICON.sm },
        },
        "&& .MuiFormControl-root": { gap: 0, maxWidth: "100%", minWidth: 0 },
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Tooltip title={detail ?? ""}>
          <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(4) }}>
            <Keycap keys={shortcut} size="xs" state={active && !disabled ? "available" : "inactive"} />
            <Text role="body" sx={{ fontSize: UI_TYPE.md }}>
              {label}
            </Text>
          </Box>
        </Tooltip>
        {savedName !== undefined && <UnsavedFrom name={savedName} />}
      </Box>
      <Box
        sx={{
          display: "flex",
          justifyContent: "flex-end",
          minWidth: 0,
          "& > *": { minWidth: 0, maxWidth: "100%" },
          "& > .MuiFormControl-root, & > [data-session-subscription], & > [data-fork-project]": {
            width: "100%",
          },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

export function ContextSwitch({
  label,
  shortcut,
  checked,
  disabled,
  onChange,
  detail,
  savedName,
}: {
  label: string;
  shortcut: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  detail?: string | undefined;
  savedName?: string | undefined;
}) {
  const initial = useRef(checked);
  const changed = !disabled && initial.current !== checked ? (initial.current ? "On" : "Off") : undefined;
  return (
    <Box sx={runConfigToolsSx}>
      <Box data-session-tools>
        <ContextField
          label={label}
          shortcut={shortcut}
          toggle
          detail={detail}
          savedName={savedName ?? changed}
          disabled={disabled}
        >
          <Switch
            checked={checked}
            disabled={disabled}
            onChange={(_, value) => onChange(value)}
            slotProps={{ input: { "aria-label": label } }}
          />
        </ContextField>
      </Box>
    </Box>
  );
}
