import { InputAdornment, TextField } from "@mui/material";
import { Search } from "@mui/icons-material";

/** Filter paired with a MenuList. The Desktop dispatcher owns the option
 * cursor via aria-controls; touch retains the native editing behavior. */
export function OptionListFilter({
  value,
  onChange,
  placeholder,
  label,
  choicesId,
  fullWidth = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  choicesId?: string | undefined;
  fullWidth?: boolean;
}) {
  return (
    <TextField
      size="small"
      fullWidth={fullWidth}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      slotProps={{
        htmlInput: { "aria-label": label, ...(choicesId ? { "aria-controls": choicesId } : {}) },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <Search fontSize="small" />
            </InputAdornment>
          ),
        },
      }}
    />
  );
}
