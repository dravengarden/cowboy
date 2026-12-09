import { compactModelDisplayLabel } from "../modelPresentation";
import {
  Box,
  ButtonBase,
  FormControl,
  MenuItem,
  Select,
  Stack,
  type SxProps,
  type Theme,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { createContext, type HTMLAttributes, useContext, useEffect, useRef } from "react";
import { HintTooltip } from "../HintTooltip";
import type { ConfigOption } from "../protocol";
import type { ProviderConfigOptionPresentation } from "../providerConfigOptions";
import {
  activeRunConfigPreset,
  type RunConfigDraft,
  type RunConfigPreset,
  presetDetail,
  runConfigPresetChanges,
} from "../runConfigPresets";
import { Keycap, UI_ICON, UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui";
import { tokenVar } from "../ui/themes/variables";
import { CacheImpactMark } from "../ui/workbench/CacheImpact";
import { type CacheImpactContext, classifyCacheImpact } from "./cacheImpactPolicy";
import { nextRunConfigChoiceIndex } from "./runConfigKeyboard";
import { RUN_CONFIG_STEP_EVENT } from "./runConfigNavigation";
import { optionLabel, optionShortcut } from "./runConfigOptions";

/** Presets (1-9) and option letters (M/E/F/…) only act on the focused pane. */
export const RunConfigPaneActiveContext = createContext<boolean>(true);

/** The Model chooser is still a real Select: M opens its full list and
 * H/L step it in place, even for Providers with many advertised models. */
const modelSelectSx = {
  minHeight: uiSize(24),
  borderRadius: `${UI_RADIUS.control}px`,
  fontSize: UI_TYPE.xs,
  fontWeight: UI_WEIGHT.medium,
  bgcolor: tokenVar("surface.panel"),
  "& .MuiSelect-select": { pl: uiSize(6), pr: uiSize(22), py: uiSize(4), minHeight: 0 },
  "& .MuiSelect-icon": {
    fontSize: UI_ICON.sm,
    width: UI_ICON.sm,
    height: UI_ICON.sm,
    right: uiSize(4),
  },
  "& .MuiOutlinedInput-notchedOutline": { borderColor: tokenVar("border.subtle") },
  "&:hover .MuiOutlinedInput-notchedOutline": { borderColor: tokenVar("border.strong") },
  "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
    borderWidth: 1,
    borderColor: tokenVar("accent.solid"),
  },
} satisfies SxProps<Theme>;

const choiceGroupSx: SxProps<Theme> = {
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  gap: uiSize(2),
  p: uiSize(2),
  borderRadius: `${UI_RADIUS.control}px`,
  bgcolor: tokenVar("surface.panel"),
  border: `1px solid ${tokenVar("border.subtle")}`,
  "& .MuiToggleButtonGroup-grouped": {
    borderRadius: `${UI_RADIUS.inset}px`,
    border: "1px solid transparent",
    ml: 0,
    color: tokenVar("text.secondary"),
    "&.Mui-selected": {
      color: tokenVar("accent.fg"),
      bgcolor: tokenVar("accent.bg"),
      borderColor: tokenVar("accent.border"),
    },
    "&.Mui-selected:hover": { bgcolor: tokenVar("accent.bg") },
  },
};

const choiceButtonSx: SxProps<Theme> = {
  minHeight: uiSize(24),
  px: uiSize(6),
  py: uiSize(2),
  flex: "0 1 auto",
  minWidth: 0,
  maxWidth: "100%",
  fontSize: UI_TYPE.xs,
  fontWeight: UI_WEIGHT.strong,
  lineHeight: 1.2,
  textTransform: "none",
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  textAlign: "center",
};

/** "was Opus 5.5": the agent's value under a field the draft changes. */
function UnsavedFrom({ name, title }: { name: string; title?: string | undefined }) {
  return (
    <Typography
      variant="caption"
      color="warning.main"
      noWrap
      title={title ?? `Unsaved · the agent runs ${name}`}
      sx={{ display: "block", fontSize: UI_TYPE.xs, fontWeight: UI_WEIGHT.strong }}
    >
      was {name}
    </Typography>
  );
}

interface ChoiceProps {
  option: ConfigOption;
  disabled: boolean;
  setValue: (value: string) => void;
}

function OptionSegments({ option, disabled, setValue }: ChoiceProps) {
  return (
    <ToggleButtonGroup
      disabled={disabled}
      exclusive
      size="small"
      aria-label={optionLabel(option)}
      value={String(option.currentValue)}
      onChange={(_event, value: string | null): void => {
        if (value !== null) setValue(value);
      }}
      sx={choiceGroupSx}
    >
      {option.options.map((candidate) => (
        <ToggleButton
          data-config-choice
          key={String(candidate.value)}
          value={String(candidate.value)}
          title={optionLabel(option) === "Model" ? String(candidate.value) : undefined}
          sx={choiceButtonSx}
        >
          {optionLabel(option) === "Model" ? compactModelDisplayLabel(candidate.name) : candidate.name}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

function ModelChoices(props: ChoiceProps) {
  const { option, disabled, setValue } = props;
  // Short model lists fit in wrapping segments. Keep the real full-list
  // picker as a trailing caret, not a duplicate long label. Large lists
  // use the same picker on its own so a single field never floods a pane.
  const inline = option.options.length <= 6;
  return (
    <Box
      sx={{
        display: "flex",
        gap: uiSize(4),
        justifyContent: "flex-end",
        alignItems: "center",
        minWidth: 0,
      }}
    >
      {inline && <OptionSegments {...props} />}
      <FormControl
        fullWidth={!inline}
        size="small"
        sx={inline ? { width: uiSize(24), flexShrink: 0 } : { minWidth: 0 }}
      >
        <Select
          disabled={disabled}
          value={String(option.currentValue)}
          SelectDisplayProps={
            {
              "data-config-choice": "true",
              "data-config-select": "true",
              "aria-label": "Model",
              title: String(option.currentValue),
            } as HTMLAttributes<HTMLDivElement>
          }
          onChange={(event): void => setValue(String(event.target.value))}
          aria-label="Model"
          sx={[
            modelSelectSx,
            inline && {
              "& .MuiSelect-select": {
                // The selected name remains the actual accessible value of
                // the Select (and its popup's current option).
                color: "transparent",
                overflow: "hidden",
                textOverflow: "clip",
                padding: 0,
                width: "100%",
                minWidth: 0,
              },
              "& .MuiSelect-icon": { right: "50%", transform: "translateX(50%)" },
              "& .MuiSelect-iconOpen": { transform: "translateX(50%) rotate(180deg)" },
            },
          ]}
        >
          {option.options.map((candidate) => (
            <MenuItem key={String(candidate.value)} value={String(candidate.value)} title={String(candidate.value)} dense>
              {optionLabel(option) === "Model" ? compactModelDisplayLabel(candidate.name) : candidate.name}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    </Box>
  );
}

export function ConfigOptionControl({
  option,
  presentation,
  cacheImpactContext,
  disabled,
  savedName,
  savedTitle,
  onChange,
}: {
  option: ConfigOption;
  presentation?: ProviderConfigOptionPresentation | undefined;
  cacheImpactContext?: CacheImpactContext | null | undefined;
  disabled: boolean;
  /** The agent's value when the draft changes it. */
  savedName?: string | undefined;
  savedTitle?: ((name: string) => string) | undefined;
  onChange: (id: string, value: string | boolean) => void;
}): React.JSX.Element {
  const paneActive = useContext(RunConfigPaneActiveContext);
  const label = optionLabel(option);
  const shortcut = optionShortcut(option);
  const rowRef = useRef<HTMLDivElement>(null);
  const setValue = (value: string): void => {
    const selected = option.options.find((candidate) => String(candidate.value) === value);
    if (selected) onChange(option.id, selected.value);
  };
  // H/L on the Model picker steps rather than opening its list.
  const stepRef = useRef<(delta: -1 | 1) => void>(() => undefined);
  stepRef.current = (delta): void => {
    if (disabled) return;
    const current = option.options.findIndex(
      (candidate) => String(candidate.value) === String(option.currentValue),
    );
    const next = nextRunConfigChoiceIndex(option.options.length, current, delta, false);
    const choice = option.options[next];
    if (choice && next !== current) setValue(String(choice.value));
  };
  useEffect(() => {
    const row = rowRef.current;
    if (!row || label !== "Model") return undefined;
    const step = (event: Event): void => {
      event.preventDefault();
      stepRef.current((event as CustomEvent<{ delta: -1 | 1 }>).detail.delta);
    };
    row.addEventListener(RUN_CONFIG_STEP_EVENT, step);
    return (): void => row.removeEventListener(RUN_CONFIG_STEP_EVENT, step);
  }, [label]);
  const breaksCache =
    classifyCacheImpact(
      option.id,
      {
        configuration: { options: presentation ? [presentation] : [] },
      },
      cacheImpactContext,
    ) === "breaks_cache";
  return (
    <Box
      ref={rowRef}
      data-config-row
      data-config-option={option.id}
      data-config-shortcut={shortcut?.toLowerCase()}
      data-config-changed={savedName !== undefined || undefined}
      sx={{
        minWidth: 0,
        display: "grid",
        gridTemplateColumns: `minmax(0, ${uiSize(130)}) minmax(0, 1fr)`,
        alignItems: "center",
        gap: uiSize(6),
      }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Tooltip title={option.description ?? ""} placement="right">
          <Stack direction="row" alignItems="center" sx={{ gap: uiSize(4) }}>
            {shortcut && (
              <Keycap
                keys={shortcut}
                size="xs"
                state={!disabled && paneActive ? "available" : "inactive"}
              />
            )}
            <Typography
              sx={{
                fontSize: UI_TYPE.md,
                fontWeight: UI_WEIGHT.medium,
                color: tokenVar("text.primary"),
                cursor: option.description ? "help" : "default",
                minWidth: 0,
                overflowWrap: "anywhere",
              }}
            >
              {label}
            </Typography>
            {breaksCache && <CacheImpactMark />}
          </Stack>
        </Tooltip>
        {savedName !== undefined && (
          <UnsavedFrom name={label === "Model" ? compactModelDisplayLabel(savedName) : savedName} title={savedTitle?.(savedName) ?? (label === "Model" ? savedName : undefined)} />
        )}
      </Box>
      <Box sx={{ minWidth: 0, display: "flex", justifyContent: "flex-end" }}>
        {label === "Model" ? (
          <ModelChoices option={option} disabled={disabled} setValue={setValue} />
        ) : (
          <OptionSegments option={option} disabled={disabled} setValue={setValue} />
        )}
      </Box>
    </Box>
  );
}

export function RecommendedPresetControls({
  presets,
  options,
  draft,
  onChange,
}: {
  presets: readonly RunConfigPreset[];
  options: readonly ConfigOption[];
  draft?: RunConfigDraft | undefined;
  onChange: (id: string, value: string | boolean) => void;
}): React.JSX.Element {
  const paneActive = useContext(RunConfigPaneActiveContext);
  const active = activeRunConfigPreset(presets, options, draft);
  return (
    <Box
      data-config-row
      sx={{ display: "flex", flexDirection: "column", gap: uiSize(4), minWidth: 0 }}
    >
      <Typography
        sx={{
          fontSize: UI_TYPE.sm,
          fontWeight: UI_WEIGHT.strong,
          color: tokenVar("text.secondary"),
        }}
      >
        Recommended
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${uiSize(150)}), 1fr))`,
          gap: uiSize(8),
        }}
      >
        {presets.map((preset, index) => {
          const selected = active?.id === preset.id;
          return (
            <ButtonBase
              key={preset.id}
              data-config-preset={index}
              data-config-choice
              aria-pressed={selected}
              onClick={(): void => {
                for (const change of runConfigPresetChanges(preset, options)) {
                  onChange(change.configId, change.value);
                }
              }}
              sx={{
                minWidth: 0,
                p: uiSize(7),
                borderRadius: `${UI_RADIUS.control}px`,
                border: `1px solid ${tokenVar(selected ? "accent.border" : "border.subtle")}`,
                bgcolor: tokenVar(selected ? "accent.bg" : "surface.panel"),
                justifyContent: "flex-start",
                alignItems: "flex-start",
                flexDirection: "column",
                textAlign: "left",
                gap: uiSize(3),
                "&:hover": { bgcolor: tokenVar(selected ? "accent.bg" : "element.hover") },
              }}
            >
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(4),
                  width: "100%",
                  minWidth: 0,
                }}
              >
                <HintTooltip title={preset.name}>
                  <Typography
                    noWrap
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: UI_TYPE.md,
                      fontWeight: UI_WEIGHT.strong,
                      color: tokenVar(selected ? "accent.fg" : "text.primary"),
                    }}
                  >
                    {preset.name}
                  </Typography>
                </HintTooltip>
                {index < 9 && (
                  <Keycap
                    keys={String(index + 1)}
                    size="xs"
                    state={paneActive ? "available" : "inactive"}
                  />
                )}
              </Box>
              <HintTooltip title={preset.detail}>
                <Typography
                  sx={{
                    fontSize: UI_TYPE.xs,
                    color: tokenVar("text.secondary"),
                    lineHeight: 1.35,
                    display: "-webkit-box",
                    WebkitBoxOrient: "vertical",
                    WebkitLineClamp: 2,
                    overflow: "hidden",
                    overflowWrap: "anywhere",
                  }}
                >
                  {preset.isDefault && (
                    <Box
                      component="span"
                      sx={{ color: tokenVar("accent.fg"), fontWeight: UI_WEIGHT.strong }}
                    >
                      Default ·{" "}
                    </Box>
                  )}
                  {presetDetail(preset) || preset.detail}
                </Typography>
              </HintTooltip>
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
