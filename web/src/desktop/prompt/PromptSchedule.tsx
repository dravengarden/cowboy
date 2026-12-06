import { Box, TextField } from "@mui/material";
import { useState } from "react";
import type { Delivery, DraftSchedule } from "../../protocol";
import {
  computeSchedulePreset,
  fireLabel,
  fireRel,
  parseDtLocal,
  SCHEDULE_QUICK_PRESET_LABELS,
  type ScheduleQuickPresetId,
  toDtLocal,
} from "../../scheduleTime";
import { Action, Text, Overlay, uiSize } from "../../ui";
import { PromptModalRoot } from "./PromptConfirmModal";
import { usePromptConfirmKeys } from "./usePromptConfirmKeys";

export function PromptSchedule({
  initial,
  editing,
  close,
  commit,
  unschedule,
}: {
  initial: DraftSchedule | null;
  editing: boolean;
  close: () => void;
  commit: (time: number, delivery: Delivery) => void;
  unschedule: () => void;
}) {
  const [value, setValue] = useState(initial ? toDtLocal(initial.fire_at_ms) : "");
  const [exact, setExact] = useState<{
    value: string;
    time: number;
    preset?: ScheduleQuickPresetId;
  } | null>(initial ? { value: toDtLocal(initial.fire_at_ms), time: initial.fire_at_ms } : null);
  const [position, setPosition] = useState<Delivery>(initial?.delivery ?? "back");
  const time = exact?.value === value ? exact.time : parseDtLocal(value);
  const valid = time !== null && time > Date.now();
  const confirm = (): void => {
    if (time !== null && time > Date.now()) commit(time, position);
  };
  const keys = usePromptConfirmKeys({ onConfirm: confirm, onCancel: close, form: true });
  return (
    <PromptModalRoot nodeRef={keys} onDismiss={close}>
      <Overlay
        intent="form"
        size="compact"
        title={editing ? "Schedule draft" : "Schedule send"}
        onClose={close}
        footer={
          <>
            {initial && (
              <Action variant="danger" onClick={unschedule}>
                Cancel schedule
              </Action>
            )}
            <Action variant="primary" shortcut="⌘↵" disabled={!valid} onClick={confirm}>
              {editing ? "Update" : "Schedule"}
            </Action>
          </>
        }
      >
        <Box sx={{ display: "grid", gap: uiSize(10) }}>
          <Text role="overline" tone="muted">
            Quick presets
          </Text>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(5) }}>
            {SCHEDULE_QUICK_PRESET_LABELS.map((preset) => (
              <Action
                key={preset.id}
                active={exact?.preset === preset.id}
                onClick={() => {
                  const fireAt = computeSchedulePreset(preset.id, Date.now());
                  const next = toDtLocal(fireAt);
                  setValue(next);
                  setExact({ value: next, time: fireAt, preset: preset.id });
                }}
              >
                {preset.label}
              </Action>
            ))}
          </Box>
          <TextField
            size="small"
            type="datetime-local"
            fullWidth
            value={value}
            slotProps={{ htmlInput: { "aria-label": "Send time", "data-desktop-vim": "off" } }}
            onChange={(event) => {
              setExact(null);
              setValue(event.target.value);
            }}
          />
          <Text role="overline" tone="muted">
            Queue position
          </Text>
          <Box sx={{ display: "flex", gap: uiSize(5) }}>
            <Action active={position === "back"} onClick={() => setPosition("back")}>
              End of queue
            </Action>
            <Action active={position === "front"} onClick={() => setPosition("front")}>
              Front of queue
            </Action>
          </Box>
          <Text role="caption" tone="secondary">
            Both wait for the current turn and respect a paused queue. The Controller sends the
            draft even if this window closes.
          </Text>
          <Text role="body">
            {valid && time !== null
              ? `${fireLabel(time)} · ${fireRel(time)}`
              : "Choose a future time"}
          </Text>
        </Box>
      </Overlay>
    </PromptModalRoot>
  );
}
