import { Box } from "@mui/material";
import {
  ChatBubbleOutline,
  FolderOutlined,
} from "@mui/icons-material";
import { type SegmentedTabChangeSource, SegmentedTabs } from "./SegmentedTabs";
import { Kbd } from "./Kbd";

export type CreateVariant = "session" | "folder";

const CREATE_VARIANTS: readonly {
  value: CreateVariant;
  label: string;
  icon: React.JSX.Element;
}[] = [
  { value: "session", label: "Session", icon: <ChatBubbleOutline /> },
  { value: "folder", label: "Folder", icon: <FolderOutlined /> },
];

export function createVariantTabId(variant: CreateVariant): string {
  return `create-${variant}-tab`;
}

export function CreateVariantPicker(
  { value, disabled, onChange, keyboard = false, digitsAvailable = false }: {
    value: CreateVariant;
    disabled: boolean;
    onChange: (value: CreateVariant, source: SegmentedTabChangeSource) => void;
    /** Desktop: the modal grammar's tab keys (FOCUS.md "Modals"): `1`–`2`
     *  and `H/L`, each tab showing its digit. */
    keyboard?: boolean;
    /** The dialog is in Normal, where digits pick a tab. */
    digitsAvailable?: boolean;
  },
): React.JSX.Element {
  return (
    <SegmentedTabs
      value={value}
      onChange={onChange}
      aria-label="Create type"
      disabled={disabled}
      vimKeys={keyboard}
      options={CREATE_VARIANTS.map(({ value, label, icon }, index) => ({
        value,
        icon,
        label: keyboard
          ? (
            <Box component="span" sx={{ display: "inline-flex", alignItems: "center" }}>
              {label}
              <Kbd
                keys={String(index + 1)}
                availability={digitsAvailable ? "available" : "inactive"}
              />
            </Box>
          )
          : label,
        ...(keyboard ? { keyShortcuts: String(index + 1) } : {}),
        id: createVariantTabId(value),
        controls: "create-variant-panel",
        ariaLabel: label,
      }))}
    />
  );
}
