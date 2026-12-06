import { Stack } from "@mui/material";
import { useVimSetting, setVimSetting } from "../../vimSetting";
import { useComposerSourceMode, setComposerSourceMode } from "../../composerSourceMode";
import { useComposerDebugSetting, setComposerDebugSetting } from "../../composerDebugSetting";
import { reportComposerDebugModeChanged } from "../../composer/composerInputDebug";
import {
  ATTENTION_RETURN_OPTIONS,
  setAttentionReturn,
  useAttentionReturn,
} from "../../desktop/attention/attentionReturn";
import { ReviewSettingsContent } from "../../mobile/review/ReviewSettings";
import {
  DesktopSettingsRow,
  DesktopSettingsChoice,
  DesktopVimConfigRows,
} from "../DesktopSettingsPrimitives";
import { SettingsCard } from "./SettingsCard";
import { Choices } from "./Appearance";

export function EditorKeys() {
  const vim = useVimSetting();
  const source = useComposerSourceMode();
  const debug = useComposerDebugSetting();
  const attention = useAttentionReturn();
  return (
    <Stack spacing={1}>
      <SettingsCard title="Editing" shortcut="A" initiallyOpen>
        <DesktopSettingsRow
          shortcut="M"
          label="Vim"
          description="Modal editing"
          onReset={() => setVimSetting(false)}
        >
          <DesktopSettingsChoice
            active={vim}
            onClick={() => setVimSetting(!vim)}
            ariaLabel="Toggle Vim"
          >
            {vim ? "On" : "Off"}
          </DesktopSettingsChoice>
        </DesktopSettingsRow>
        <DesktopVimConfigRows shortcutsAvailable />
        <DesktopSettingsRow
          shortcut="E"
          label="Source mode"
          description="Literal Markdown"
          onReset={() => setComposerSourceMode(false)}
        >
          <DesktopSettingsChoice
            active={source}
            onClick={() => setComposerSourceMode(!source)}
            ariaLabel="Toggle source mode"
          >
            {source ? "On" : "Off"}
          </DesktopSettingsChoice>
        </DesktopSettingsRow>
        <DesktopSettingsRow
          shortcut="D"
          label="Debug mode"
          description="Composer input logs"
          onReset={() => {
            setComposerDebugSetting(false);
            reportComposerDebugModeChanged(false);
          }}
        >
          <DesktopSettingsChoice
            active={debug}
            onClick={() => {
              setComposerDebugSetting(!debug);
              reportComposerDebugModeChanged(!debug);
            }}
            ariaLabel="Toggle debug mode"
          >
            {debug ? "On" : "Off"}
          </DesktopSettingsChoice>
        </DesktopSettingsRow>
        <DesktopSettingsRow
          shortcut="R"
          label="After answering elsewhere"
          description="Return to the previous session or stay"
          onReset={() => setAttentionReturn("return")}
        >
          <Choices
            values={ATTENTION_RETURN_OPTIONS.map((o) => o.id)}
            value={attention}
            change={setAttentionReturn}
            label={(id) => ATTENTION_RETURN_OPTIONS.find((o) => o.id === id)!.label}
          />
        </DesktopSettingsRow>
      </SettingsCard>
      <SettingsCard title="Review settings" shortcut="B" initiallyOpen>
        <ReviewSettingsContent />
      </SettingsCard>
    </Stack>
  );
}
