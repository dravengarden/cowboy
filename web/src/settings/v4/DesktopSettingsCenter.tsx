import { Box, Button, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  SETTINGS_V4_SECTIONS,
  settingsV4Section,
  type ControlCenterTab,
} from "../../desktop/controlCenterTabs";
import { CloseAction } from "../../ui/workbench/CloseAction";
import type { SettingsProductFocus } from "../../appSettings";
import type { Mode } from "../../theme";
import type { ProviderSettingsIntent } from "../../SettingsShell";
import { SettingsDesktopShortcutBar } from "../SettingsDesktopShortcutBar";
import { matchingSettingsSections } from "./settingsSearch";
import { useSettingsKeys } from "./useSettingsKeys";
import { Appearance } from "./Appearance";
import { EditorKeys } from "./EditorKeys";
import {
  AccountDiagnostics,
  AgentsSkills,
  MachinesPlacement,
  Notifications,
  UsageQuotas,
} from "./OperationalSections";
import { Section5ProvidersAccounts } from "./Section5ProvidersAccounts";

export function DesktopSettingsCenter({
  initialTab,
  initialSection,
  themeMode,
  onSetThemeMode,
  providerIntent,
  onClose,
}: {
  initialTab: ControlCenterTab;
  initialSection: SettingsProductFocus;
  themeMode: Mode;
  onSetThemeMode: (m: Mode) => void;
  providerIntent?: ProviderSettingsIntent | undefined;
  onClose: () => void;
}) {
  const [section, setSection] = useState(settingsV4Section(initialTab, initialSection));
  const [query, setQuery] = useState("");
  const [help, setHelp] = useState(false);
  const [breadcrumb, setBreadcrumb] = useState("");
  const matches = matchingSettingsSections(query);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(
    () => setSection(settingsV4Section(initialTab, initialSection)),
    [initialTab, initialSection, providerIntent?.requestId],
  );
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    setBreadcrumb("");
  }, [section]);
  useSettingsKeys({
    root,
    scroll,
    search,
    help,
    setHelp,
    query,
    setQuery,
    section,
    setSection,
    onClose,
  });
  const panels = [
    <Appearance themeMode={themeMode} onSetThemeMode={onSetThemeMode} />,
    <EditorKeys />,
    <Notifications />,
    <AgentsSkills />,
    <Section5ProvidersAccounts providerIntent={providerIntent} />,
    <MachinesPlacement />,
    <UsageQuotas logs={initialTab === "logs"} />,
    <AccountDiagnostics experiments={initialTab === "experiments"} />,
  ];
  return (
    <Stack
      ref={root}
      tabIndex={-1}
      data-desktop-modal-keys="own"
      onFocusCapture={(event) => {
        const card = (event.target as HTMLElement).closest<HTMLElement>("[data-settings-card]");
        setBreadcrumb(
          card?.querySelector("[aria-expanded='true']") ? (card.dataset.settingsCard ?? "") : "",
        );
      }}
      data-desktop-settings-workbench
      sx={{ flex: 1, minHeight: 0, outline: "none" }}
    >
      <Stack direction="row" alignItems="center" gap={2} py={1}>
        <Typography variant="h6" sx={{ flex: 1 }}>
          Settings Center
        </Typography>
        <TextField
          inputRef={search}
          size="small"
          placeholder="Search settings  /"
          value={query}
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            const first = matchingSettingsSections(next)[0];
            if (first !== undefined) setSection(first);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              root.current?.focus();
            }
          }}
          inputProps={{ "aria-label": "Search settings" }}
        />
        <CloseAction subject="settings" onClick={onClose} />
      </Stack>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "minmax(180px, 24%) minmax(0, 1fr)",
          flex: 1,
          minHeight: 0,
          borderTop: 1,
          borderColor: "divider",
        }}
      >
        <SectionNavigation matches={matches} section={section} setSection={setSection} />
        <Box
          ref={scroll}
          role="region"
          aria-label={SETTINGS_V4_SECTIONS[section]}
          data-settings-scroll
          sx={{ overflowY: "auto", px: 2, pb: 2, scrollPaddingTop: 85 }}
        >
          <Typography
            variant="h6"
            sx={{
              position: "sticky",
              top: 0,
              zIndex: 3,
              bgcolor: "background.paper",
              height: 42,
              display: "flex",
              alignItems: "center",
            }}
          >
            {section + 1} · {SETTINGS_V4_SECTIONS[section]}
            {breadcrumb && ` › ${breadcrumb}`}
          </Typography>
          <Box key={section}>{panels[section]}</Box>
        </Box>
      </Box>
      {help && (
        <Typography color="text.secondary">
          1–8 sections · / search · J/K next/previous · H/L choices · u reset · Esc back
        </Typography>
      )}
      <SettingsDesktopShortcutBar />
    </Stack>
  );
}

function SectionNavigation({
  matches,
  section,
  setSection,
}: {
  matches: number[];
  section: number;
  setSection: (value: number) => void;
}) {
  return (
    <Stack
      component="nav"
      aria-label="Settings sections"
      sx={{ overflowY: "auto", borderRight: 1, borderColor: "divider", py: 1, pr: 1 }}
    >
      {matches.length === 0 && <Typography color="text.secondary">No matching settings</Typography>}
      {SETTINGS_V4_SECTIONS.map(
        (label, index) =>
          matches.includes(index) && (
            <Button
              key={label}
              aria-current={section === index ? "page" : undefined}
              variant={section === index ? "contained" : "text"}
              onClick={() => setSection(index)}
              sx={{ justifyContent: "flex-start", textAlign: "left", textTransform: "none" }}
            >
              {index + 1} · {label}
            </Button>
          ),
      )}
    </Stack>
  );
}
