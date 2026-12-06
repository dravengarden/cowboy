import { Button, Chip, MenuItem, Stack, TextField, Typography } from "@mui/material";
import type { Candidate, Purpose, SkillChoices } from "./cowboySkillsModel";

export function SkillCandidateListEditor({
  label,
  items,
  choices,
  purpose,
  onChange,
  exclusion = false,
}: {
  label: string;
  items: Candidate[];
  choices: SkillChoices;
  purpose: Purpose;
  onChange: (items: Candidate[]) => void;
  exclusion?: boolean;
}) {
  const families = choices.families[purpose];
  const change = (index: number, item: Candidate) =>
    onChange(items.map((old, i) => (i === index ? item : old)));
  const first = choices.providers[0] ?? "";
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">{label}</Typography>
      {items.map((item, index) => (
        <Stack key={index} spacing={1}>
          <Stack direction="row" flexWrap="wrap" gap={1}>
            <TextField
              select
              size="small"
              label="Provider"
              value={item.provider}
              onChange={(e) =>
                change(index, {
                  ...item,
                  provider: e.target.value,
                  family: families[e.target.value]?.[0] ?? "",
                })
              }
            >
              {choices.providers.map((value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Family"
              value={item.family}
              onChange={(e) => change(index, { ...item, family: e.target.value })}
            >
              {(families[item.provider] ?? []).map((value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Effort"
              value={item.effort}
              onChange={(e) => change(index, { ...item, effort: e.target.value })}
            >
              {[...choices.efforts, ...(exclusion ? ["*"] : [])].map((value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Stack direction="row">
            <Button
              disabled={index === 0}
              onClick={() => {
                const next = [...items];
                [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                onChange(next);
              }}
            >
              Move up
            </Button>
            <Button onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove</Button>
          </Stack>
        </Stack>
      ))}
      <Button
        disabled={items.length >= (exclusion ? 8 : 6)}
        onClick={() =>
          onChange([
            ...items,
            {
              provider: first,
              family: families[first]?.[0] ?? "",
              effort: choices.efforts[0] ?? "",
            },
          ])
        }
      >
        Add candidate
      </Button>
    </Stack>
  );
}

export function SkillStrings({
  label,
  values,
  defaults,
  onChange,
}: {
  label: string;
  values: string[];
  defaults: string[];
  onChange: (values: string[]) => void;
}) {
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">{label}</Typography>
      {values.map((value, index) => (
        <Stack direction="row" key={value}>
          <Chip
            label={value.replaceAll("_", " ")}
            sx={{ maxWidth: "70%" }}
            onDelete={() => onChange(values.filter((v) => v !== value))}
          />
          <Button
            disabled={!index}
            onClick={() => {
              const next = [...values];
              [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
              onChange(next);
            }}
          >
            ↑
          </Button>
        </Stack>
      ))}
      <Stack direction="row" flexWrap="wrap">
        {defaults
          .filter((v) => !values.includes(v))
          .map((value) => (
            <Button key={value} onClick={() => onChange([...values, value])}>
              + {value}
            </Button>
          ))}
      </Stack>
    </Stack>
  );
}

export function SkillNumber({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <TextField
      size="small"
      type="number"
      label={label}
      value={value}
      inputProps={{ min, max }}
      onChange={(e) => onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value)))))}
    />
  );
}
