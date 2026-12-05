import { Box, Stack, Switch, Typography } from "@mui/material";

const LABEL = "Prefer Sol for delegated work";

/** Create form: shown for new Opus, Fable, Neon and Astra sessions. */
export function CreateSolDelegationToggle({
  checked,
  caption,
  disabled,
  onChange,
}: {
  checked: boolean;
  caption: string;
  disabled: boolean;
  onChange: (value: boolean) => void;
}): React.JSX.Element {
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      spacing={1.5}
      data-create-sol-delegation={checked ? "on" : "off"}
      sx={{ pl: 0.5 }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2">{LABEL}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          {caption}
        </Typography>
      </Box>
      <Switch
        checked={checked}
        disabled={disabled}
        onChange={(_, value): void => onChange(value)}
        inputProps={{ "aria-label": LABEL }}
      />
    </Stack>
  );
}
