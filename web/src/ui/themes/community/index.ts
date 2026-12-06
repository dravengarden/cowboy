import type { ThemeDefinition } from "../types";
import { AYU_DARK, AYU_LIGHT, AYU_MIRAGE } from "./ayu";
import { CATPPUCCIN_LATTE, CATPPUCCIN_MACCHIATO, CATPPUCCIN_MOCHA } from "./catppuccin";
import { DRACULA_ALUCARD, DRACULA_DARK } from "./dracula";
import { EVERFOREST_DARK, EVERFOREST_LIGHT } from "./everforest";
import { GITHUB_DARK, GITHUB_DARK_DIMMED, GITHUB_LIGHT } from "./github";
import { GRUVBOX_DARK, GRUVBOX_LIGHT } from "./gruvbox";
import { KANAGAWA_DRAGON, KANAGAWA_LOTUS, KANAGAWA_WAVE } from "./kanagawa";
import { NORD_DARK } from "./nord";
import { ONE_DARK, ONE_LIGHT } from "./one";
import { ROSE_PINE_DAWN, ROSE_PINE_MAIN, ROSE_PINE_MOON } from "./rosePine";
import { SOLARIZED_DARK, SOLARIZED_LIGHT } from "./solarized";
import { TOKYO_NIGHT_DAY, TOKYO_NIGHT_NIGHT, TOKYO_NIGHT_STORM } from "./tokyoNight";
import { VITESSE_DARK, VITESSE_LIGHT } from "./vitesse";

/**
 * Community themes shipped beside Draven Garden (docs/design/color-system.md
 * §6), in picker order. Each records its upstream lineage in `source`.
 */
export const COMMUNITY_THEMES: readonly ThemeDefinition[] = [
  ONE_DARK,
  ONE_LIGHT,
  GITHUB_DARK,
  GITHUB_DARK_DIMMED,
  GITHUB_LIGHT,
  TOKYO_NIGHT_NIGHT,
  TOKYO_NIGHT_STORM,
  TOKYO_NIGHT_DAY,
  CATPPUCCIN_MOCHA,
  CATPPUCCIN_MACCHIATO,
  CATPPUCCIN_LATTE,
  ROSE_PINE_MAIN,
  ROSE_PINE_MOON,
  ROSE_PINE_DAWN,
  GRUVBOX_DARK,
  GRUVBOX_LIGHT,
  NORD_DARK,
  DRACULA_DARK,
  DRACULA_ALUCARD,
  SOLARIZED_DARK,
  SOLARIZED_LIGHT,
  EVERFOREST_DARK,
  EVERFOREST_LIGHT,
  KANAGAWA_WAVE,
  KANAGAWA_DRAGON,
  KANAGAWA_LOTUS,
  AYU_DARK,
  AYU_MIRAGE,
  AYU_LIGHT,
  VITESSE_DARK,
  VITESSE_LIGHT,
];
