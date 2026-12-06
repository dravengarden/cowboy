# Web colour usage audit

Static inventory of tracked source, including the v4 Drafts. No visual styles have changed. Run from the repository root:

```sh
nix develop -c bun tools/color-usage-audit.ts /tmp/cowboy-color-audit.json
```

JSON includes every matched occurrence, source coordinates, nearest declaration (heuristic), context and area. Counts overlap for nested expressions: e.g. alpha(hex) contributes both a computation and a literal. Variables include non-colour candidates. This is a lexical inventory, not a proof of all runtime colours: indirect aliases, inherited CSS, dynamic Provider manifests, external libraries, interpolated values and browser defaults require follow-up. Named words and hex fragments can be false positives. Areas are mutually exclusive filename-based classifications, not rendered ownership. Exclusions: tests/specs, fixture-suffixed files, fixtures directories, browser conformance files, generated-suffixed files, vendor/vendored/third_party, node_modules, dist and target; generated public app-icon SVGs and unrelated assets outside scope. All tracked CSS is included (including marketing CSS). App-icon catalog/style JSON is included as appearance seeds, not Provider marks.

## Totals

1434 files scanned; 6840 matches; 1916 literal candidates. Distinct literal spellings: 1081.

### Kinds

| Category | Count |
|---|---:|
| computed | 575 |
| function | 256 |
| hex | 1406 |
| named | 264 |
| palette | 2839 |
| token | 870 |
| variable | 630 |

### Areas

| Category | Count |
|---|---:|
| charts | 14 |
| code editor | 135 |
| design system | 618 |
| desktop | 533 |
| drafts | 597 |
| markdown | 344 |
| marketing CSS | 566 |
| mobile | 115 |
| provider marks | 1 |
| review/diff | 511 |
| shared/other | 3177 |
| transcript | 229 |

## Hard-coded bypass candidates

Literal occurrences outside central theme definitions should be moved to semantic roles unless intentionally fixed assets. Below includes seed definitions for comparison; transparent/currentColor are inheritance/compositing semantics rather than palette hues.

| File | Literal occurrences |
|---|---:|
| web/src/appIconCatalog.json | 900 |
| site/styles.css | 137 |
| web/src/mdlive/styles/inline-preview.css | 95 |
| web/src/ui/tokens/designTokens.ts | 68 |
| web/src/appIconStyles.json | 50 |
| web/src/mdlive/atomic-theme.ts | 47 |
| web/src/MarkdownImpl.tsx | 36 |
| web/src/appearanceThemes.ts | 28 |
| web/src/review/codeSyntaxTheme.ts | 24 |
| web/src/thoughtSurface.ts | 22 |
| web/src/tools/ShellCommandPreview.tsx | 20 |
| web/index.html | 19 |
| storybook/src/stories/Drafts/transcriptRichFixtures.ts | 18 |
| web/src/MermaidDiagram.tsx | 17 |
| web/src/tools/nestedMarkerColors.ts | 17 |
| storybook/src/stories/Drafts/DesktopCockpitV4.stories.tsx | 14 |
| web/passkey.html | 14 |
| web/src/app/AppMainPaneBody.tsx | 14 |
| storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx | 12 |
| web/src/ui/tokens/accentThemes.ts | 12 |

## Proposed semantic role clusters

These are migration suggestions, inferred from reference names and local declarations, not automatic replacements. Unresolved rows require manual inspection. Counts are source occurrences including overlapping expressions.

| Role | Count |
|---|---:|
| accent | 297 |
| accent.primary | 519 |
| accent.secondary | 11 |
| border.focus | 68 |
| border.subtle | 385 |
| brand.appAppearance | 950 |
| brand.provider | 1 |
| chart.series/axis | 14 |
| diff.added.bg | 4 |
| diff.added.fg | 9 |
| diff.modified.fg | 1 |
| diff.removed.bg | 4 |
| diff.removed.fg | 8 |
| editor.cursor | 23 |
| editor.selection | 7 |
| element.hover | 166 |
| element.selected | 78 |
| link | 29 |
| mention/highlight | 9 |
| quota.tone | 40 |
| scrim | 7 |
| shadow | 109 |
| status.error.bg | 10 |
| status.error.border | 19 |
| status.error.fg | 184 |
| status.error.solid | 1 |
| status.info.bg | 1 |
| status.info.border | 6 |
| status.info.fg | 66 |
| status.success.bg | 4 |
| status.success.border | 2 |
| status.success.fg | 67 |
| status.warning.bg | 8 |
| status.warning.border | 24 |
| status.warning.fg | 177 |
| status.warning.solid | 1 |
| surface.canvas | 124 |
| surface.elevated | 27 |
| surface.panel | 377 |
| surface.subtle | 47 |
| syntax.constant | 2 |
| syntax.function | 2 |
| syntax.keyword | 2 |
| syntax.number | 2 |
| syntax.operator | 2 |
| syntax.other | 8 |
| syntax.string | 2 |
| syntax.tag | 2 |
| syntax.type | 2 |
| terminal.ansi | 5 |
| text.disabled | 88 |
| text.muted | 58 |
| text.primary | 235 |
| text.secondary | 1174 |
| text/element.foreground | 436 |
| unresolved/context review | 936 |

The complete target contract should also reserve surface.canvas/panel/elevated/subtle; element.hover/selected; border.subtle/strong/focus; text.primary/secondary/muted/disabled; accent.primary/secondary and contrast text; status.info/success/warning/error each fg/bg/border/solid; diff.added/removed/modified each bg/fg/gutter; syntax.keyword/string/number/comment/function/type/variable/operator/punctuation/tag/attribute/constant/regex; terminal.ansi.black/red/green/yellow/blue/magenta/cyan/white and eight bright equivalents; editor.background/lineHighlight/selection/cursor/gutter/lineNumber/activeLineNumber/findMatch/indentGuide; scrollbar.track/thumb/hover; shadow; scrim; chart.series1 through series8 plus axis/grid; link; mention/highlight; focus ring; quota tone thresholds. Quota thresholds should remain behavioral, mapped to semantic tone independently of provider identity.

ProviderIcon renders installed manifest fill and gradient stops, not a fixed source palette. Keep original brand hues as asset metadata, with monochrome or contrast-safe variants for inaccessible backgrounds; never reuse brand hues as status. App appearance seeds are theme inputs, not provider branding.

## Distinct literals

Each spelling is counted separately; file counts and proposed clusters identify migration locations. Full line coordinates are in JSON.

| Value | Count | Files (count) | Roles |
|---|---:|---|---|
| `#000` | 9 | web/src/MessagePreview.tsx (4), web/src/cmTheme.ts (1), web/src/providerActivityMarks.tsx (4) | text/element.foreground, unresolved/context review |
| `#000000` | 10 | web/src/appearanceThemes.ts (7), web/src/cmTheme.ts (2), web/src/ui/tokens/designTokens.ts (1) | text/element.foreground, unresolved/context review |
| `#0550ae` | 3 | web/src/mdlive/styles/inline-preview.css (3) | unresolved/context review |
| `#075985` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.type |
| `#0D1017` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#0a3069` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#0c0c10` | 1 | site/styles.css (1) | unresolved/context review |
| `#0e0e13` | 2 | web/src/ui/tokens/designTokens.ts (2) | unresolved/context review |
| `#101014` | 17 | site/styles.css (2), web/admin.html (1), web/index.html (4), web/src/appIconCatalog.json (6), web/src/appearanceThemes.ts (4) | brand.appAppearance, surface.panel, unresolved/context review |
| `#10121C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#101A27` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#101E35` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#11121D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#111321` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#111B2B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#111C32` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#111E32` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#116329` | 2 | web/src/mdlive/styles/inline-preview.css (2) | unresolved/context review |
| `#12101A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#12101B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#121E32` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#122745` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#141019` | 1 | site/styles.css (1) | surface.panel |
| `#14101D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#141414` | 1 | web/src/machineBrowser/MachineBrowserViewer.tsx (1) | unresolved/context review |
| `#141418` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#14142B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#14161c` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#142C46` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#142D32` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#151024` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#15111d` | 3 | web/passkey.html (3) | surface.panel, unresolved/context review |
| `#151629` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#152334` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#15803d` | 2 | web/src/ui/tokens/designTokens.ts (2) | unresolved/context review |
| `#161A24` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#166534` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.string |
| `#168ca3` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#17101B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#171220` | 1 | web/passkey.html (1) | text/element.foreground |
| `#171226` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#171B38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#172B46` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#172C40` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#172D4E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#172E28` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#1743B5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#181820` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#18253E` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#18263D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#182D5B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#18396F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#193D78` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#1C112B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#1C1B23` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#1C2944` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#1F2C3E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#1a1e29` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#1b1625` | 1 | site/styles.css (1) | unresolved/context review |
| `#1b1921` | 1 | site/styles.css (1) | unresolved/context review |
| `#1b5299` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#1d1828` | 1 | site/styles.css (1) | unresolved/context review |
| `#1d4ed8` | 2 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1), web/src/ui/tokens/designTokens.ts (1) | text/element.foreground, unresolved/context review |
| `#1d6f5f` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#1e1e1e` | 2 | web/src/mdlive/atomic-theme.ts (2) | editor.selection, surface.panel |
| `#1e2330` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#1f1a2c` | 1 | site/styles.css (1) | surface.panel |
| `#20182C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#202027` | 1 | web/src/appearanceThemes.ts (1) | unresolved/context review |
| `#20202b` | 2 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (2) | text/element.foreground |
| `#202126` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#20213D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#20232C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#202631` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#202740` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#202B4C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#21111D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#21132f` | 1 | site/styles.css (1) | unresolved/context review |
| `#211B21` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#211B34` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#211b34` | 1 | site/styles.css (1) | surface.panel |
| `#22c55e` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#231125` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#231429` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#231E29` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#232332` | 3 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (3) | text/element.foreground |
| `#232831` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#23399A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#233D85` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2357C6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#24212c` | 1 | site/styles.css (1) | unresolved/context review |
| `#24222C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#24292f` | 2 | web/src/mdlive/styles/inline-preview.css (2) | unresolved/context review |
| `#242C21` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#243351` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#243CA8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#244680` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#25153B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#252131` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.other |
| `#252342` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#25242C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#252525` | 3 | web/src/mdlive/atomic-theme.ts (1), web/src/mdlive/styles/inline-preview.css (2) | surface.panel |
| `#252631` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#254CCA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2559D5` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#2563eb` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#26132F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#26262B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#265B49` | 4 | web/src/appIconCatalog.json (2), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#26875d` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#27102E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#273D66` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#281811` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#28232B` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#282c34` | 5 | web/src/MarkdownImpl.tsx (1), web/src/markdown/MarkdownCodeBoundary.tsx (1), web/src/tools/blocks.tsx (3) | unresolved/context review |
| `#284FC0` | 4 | web/src/appIconCatalog.json (2), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#284FCC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2858DC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#28645e` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#287a3d` | 1 | site/styles.css (1) | unresolved/context review |
| `#292437` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#29252f` | 1 | site/styles.css (1) | unresolved/context review |
| `#292834` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#292A38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#293749` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#293DB4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#294889` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#294F9A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2B1D32` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#2B233E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2C2327` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2D2324` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2D2C30` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#2E251C` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#2b3242` | 2 | web/src/MermaidDiagram.tsx (2) | unresolved/context review |
| `#2d2d2d` | 7 | web/src/mdlive/atomic-theme.ts (1), web/src/mdlive/styles/inline-preview.css (6) | surface.panel |
| `#2f2f3f` | 2 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (2) | text/element.foreground |
| `#2f6f3c` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#302024` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#30203f` | 1 | site/styles.css (1) | unresolved/context review |
| `#302138` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#30213F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#302146` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#30231E` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#30232E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#30236E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#302622` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#302744` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#304563` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#304C72` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#314067` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3148B8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3153BA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3156A1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3158B4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3159AB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#315BA0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#321323` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#321C2A` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#322923` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#334F96` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#335FCC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#342725` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#342844` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#344B80` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#344C9A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#345B8D` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#3478c9` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#3489c9` | 1 | web/src/mobile/review/ReviewRepositoryRows.tsx (1) | unresolved/context review |
| `#34d399` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#351c24` | 1 | web/passkey.html (1) | surface.panel |
| `#352633` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#353d51` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#35445E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#35618B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#356b91` | 1 | web/src/MarkdownImpl.tsx (1) | text/element.foreground |
| `#362750` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#362B36` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#36a56a` | 1 | web/src/mobile/review/ReviewRepositoryRows.tsx (1) | unresolved/context review |
| `#3730a3` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.other |
| `#375B91` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#376f69` | 1 | web/src/MarkdownImpl.tsx (1) | text/element.foreground |
| `#382620` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#382D2B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#382D31` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#383a42` | 3 | web/src/MarkdownImpl.tsx (1), web/src/markdown/MarkdownCodeBoundary.tsx (1), web/src/tools/blocks.tsx (1) | text/element.foreground |
| `#385F91` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#393643` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#394D77` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#399854` | 1 | site/styles.css (1) | text/element.foreground |
| `#3A526F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3B268E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3D327B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3E6079` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#3E655A` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#3a3a44` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#3a964f` | 2 | site/styles.css (2) | surface.panel |
| `#3b82f6` | 3 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1), web/src/ProviderTranscript.tsx (1), web/src/thoughtSurface.ts (1) | text/element.foreground, unresolved/context review |
| `#3d3d3d` | 11 | web/src/mdlive/atomic-theme.ts (4), web/src/mdlive/styles/inline-preview.css (7) | border.subtle |
| `#401728` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#403CAC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#412A52` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#41404C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4285f4` | 1 | site/styles.css (1) | unresolved/context review |
| `#432C36` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#44247B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#442634` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#44403c` | 2 | site/styles.css (2) | text/element.foreground, unresolved/context review |
| `#457CCE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#464754` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#475569` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.operator |
| `#4777AD` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#482337` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#491D69` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4931BE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#494954` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#495E84` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#49ad63` | 2 | site/styles.css (2) | surface.panel |
| `#4A365F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4B5083` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4B5B73` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4C3229` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4C4D94` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4F5B83` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#4d6bfe` | 2 | site/styles.css (2) | text/element.foreground, unresolved/context review |
| `#4db565` | 1 | site/styles.css (1) | surface.panel |
| `#502936` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#503873` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#503E57` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#514048` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#514663` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#51C9FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#5231B7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#525260` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#52606D` | 1 | web/src/providerVisual.ts (1) | unresolved/context review |
| `#532A8A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#534550` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#54253A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#543B35` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#543C76` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#54ADC5` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#554963` | 1 | web/passkey.html (1) | border.subtle |
| `#55B3FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#55bfd0` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#562796` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#563343` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#565660` | 1 | web/src/appearanceThemes.ts (1) | unresolved/context review |
| `#574264` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#574C79` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#57606a` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#587D69` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#58BEFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#594F88` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#596579` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.other |
| `#5B447F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#5D4C43` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#5D88FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#5a6780` | 1 | web/src/MermaidDiagram.tsx (1) | border.subtle |
| `#5b21b6` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.keyword |
| `#5e5e6a` | 2 | web/src/tools/ShellCommandPreview.tsx (2) | text/element.foreground |
| `#602B3B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#605b6b` | 1 | site/styles.css (1) | unresolved/context review |
| `#60a5fa` | 3 | web/src/ProviderTranscript.tsx (1), web/src/thoughtSurface.ts (1), web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#614678` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#62376C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#624B8A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#62B5A0` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#62c995` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#632C78` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#633B79` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#63516F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#655047` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#662E42` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6639ba` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#663D82` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#663F38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6643AB` | 4 | web/src/appIconCatalog.json (2), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#665f74` | 2 | web/index.html (2) | text/element.foreground, unresolved/context review |
| `#666` | 8 | web/src/mdlive/atomic-theme.ts (3), web/src/mdlive/styles/inline-preview.css (5) | text/element.foreground |
| `#674774` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#674B70` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#67aaf5` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#6833A0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#684563` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#688CFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#692148` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6931B0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6940A2` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#694860` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#698FDD` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#69AEFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6AD0FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6B3654` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6D4D77` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6F43AA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#6a7a82` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#6c7382` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#6d28d9` | 1 | web/src/mdlive/styles/inline-preview.css (1) | link |
| `#6e7781` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#6ee7b7` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#6f707e` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#7024AF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7093FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#713177` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#713A37` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#71536E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#716b7d` | 1 | site/styles.css (1) | unresolved/context review |
| `#71BFFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#722938` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#72ADE5` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#7399C2` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#73D8FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#742039` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#743F39` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#74545F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#74c986` | 3 | site/styles.css (3) | surface.panel, text/element.foreground, unresolved/context review |
| `#75449C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#754B40` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#75C7FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#763920` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7655d9` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#766076` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#7661d8` | 1 | site/styles.css (1) | unresolved/context review |
| `#7696C4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#773C55` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#774355` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#78569F` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#78CED0` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#79415E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#79504C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7A234B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7B2459` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7B8794` | 1 | web/src/providerVisual.ts (1) | unresolved/context review |
| `#7B9980` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#7BC9FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7CB7FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#7a3b96` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#7ab8f5` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#7c3aed` | 10 | web/src/mdlive/atomic-theme.ts (3), web/src/mdlive/styles/inline-preview.css (7) | border.subtle, editor.selection, link, shadow, text/element.foreground, unresolved/context review |
| `#7c5ce0` | 1 | web/src/mobile/review/ReviewRepositoryRows.tsx (1) | unresolved/context review |
| `#7c7c94` | 2 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (2) | text/element.foreground |
| `#7dd3fc` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.type |
| `#7e22ce` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#7e8596` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#80515D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#80542E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#80646D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8159bd` | 1 | site/styles.css (1) | unresolved/context review |
| `#818cf8` | 6 | web/src/mdlive/atomic-theme.ts (3), web/src/mdlive/styles/inline-preview.css (3) | link |
| `#82071e` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#822B36` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8250df` | 5 | web/src/mdlive/styles/inline-preview.css (5) | editor.selection, unresolved/context review |
| `#82aaff` | 2 | web/src/mdlive/atomic-theme.ts (2) | text/element.foreground |
| `#83415E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#836747` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#84BDE9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#854d0e` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.constant |
| `#86452F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#868698` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#86d3c1` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#86efac` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.string |
| `#872E48` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#874E40` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#87603E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#888` | 13 | web/src/mdlive/atomic-theme.ts (4), web/src/mdlive/styles/inline-preview.css (9) | text/element.foreground |
| `#89c9be` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#89ddff` | 2 | web/src/mdlive/atomic-theme.ts (2) | text/element.foreground |
| `#8A5736` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8A603F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8B4B41` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8B55BF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8BD1B2` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#8C3E58` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8C89D0` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#8CABEF` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#8F3558` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8FDBFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#8a5318` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#8c3943` | 1 | web/passkey.html (1) | border.subtle |
| `#8c959f` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#8cc4ff` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#8cc98f` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#8f83a8` | 4 | site/styles.css (4) | text/element.foreground |
| `#8fa3c8` | 2 | web/src/MermaidDiagram.tsx (2) | border.subtle |
| `#8fb8d8` | 1 | web/src/MarkdownImpl.tsx (1) | text/element.foreground |
| `#90513F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#906CB6` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#925074` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#92CFF0` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#934437` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#935824` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#935E4C` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#93c5fd` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#944C73` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#94BFFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#94a3b8` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.other |
| `#953800` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#96BFFA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#974B38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#9776DB` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#9776db` | 2 | site/styles.css (2) | unresolved/context review |
| `#986249` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#996037` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#9B4935` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#9C354D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#9EB879` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#9a3412` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.number |
| `#9a5b13` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#9a7610` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#9d174d` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.function |
| `#9e4430` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#9e9eb0` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#9f86ff` | 2 | web/passkey.html (2) | surface.panel, text/element.foreground |
| `#A04437` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A18AFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A23F57` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A2C4FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A34635` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A35442` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A45538` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A45840` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A46B24` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A4C7E9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A56CFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A6A5EC` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#A6B4CE` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#A73152` | 4 | web/src/appIconCatalog.json (2), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#A7ABFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A84443` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A84B3D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A8E5DD` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#A91E69` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A95060` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A9B4C7` | 1 | web/src/providerVisual.ts (1) | unresolved/context review |
| `#A9BBEA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#A9D6FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AA2465` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AA483E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AA8DCB` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#AAD2FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AB3C60` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AB5930` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AB70FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AB86FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#ACC8EA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AD343B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AD534D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AD6B32` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AE315D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AF5E82` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#AF7052` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#AF9BFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#AFCFFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B09BEE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B0BFE0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B13879` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B1D8FA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B34D46` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B35E50` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B37D69` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#B43F4B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B4E6C8` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#B58AFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B6543C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B6CBE2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B85C74` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B879CE` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#B8CBFF` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#B8E8FA` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#B92A47` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#B99AF3` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#BB362B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BB83FF` | 5 | web/src/appIconCatalog.json (5) | brand.appAppearance |
| `#BBD8FB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BC704D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BD2934` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BD4B20` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BDA8D0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BDC6FA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BDCFF0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BDD2ED` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BDD9FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BE573B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BEA4E3` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#BED9C0` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#BFDDF4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C06A42` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C32371` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C33442` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C33761` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C37D98` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#C38F6E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C4BCDC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C53531` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#C59DD4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C64B3F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C68B65` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#C6CCFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#C8B7AC` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#C9D6FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CB699D` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#CBCBFF` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#CBD8FF` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#CC4826` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CC635D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CCD999` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#CDB594` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CDD5E3` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#CDDAFA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CE87FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CF8FA4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CFC3F5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#CFD5EF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D1B568` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#D1D8E5` | 1 | web/src/providerVisual.ts (1) | unresolved/context review |
| `#D39AFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D3A181` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#D3C6F8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D3DEFA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D4B7EE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D5BDF5` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#D5DFFA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D6332C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D6ADFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D7D2EF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D8C0FF` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#D8C9EE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D93448` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D97757` | 1 | web/src/composer/ComposerSessionControls.tsx (1) | text/element.foreground |
| `#D99664` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#D9A3B1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DA94D8` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#DAB9EB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DBBDE4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DBCBF0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DCC2FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DDA6CE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DED8EE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DEE4ED` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DEE6F0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#DFE9F4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E0C8F2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E2D1B8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E2E9F0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E35EFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E39167` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E3DCD6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E3EEFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E47577` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#E4A5C2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E4DFEB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E59DFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5B1FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5BAD4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5D9E1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5E1DA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5E5EA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E5EDFA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E6DDD2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E7A3AD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E7A655` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#E7C4F5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E7C69B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E7DCEB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E7ECC1` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#E7EDF4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E8A877` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E8BDD0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E8D7D9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E8E3C8` | 4 | web/src/appIconCatalog.json (4) | brand.appAppearance |
| `#E8E4DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9713B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9AA56` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9CCAA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9D4C5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9DDC7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9DDCC` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#E9DFC9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9E1EF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#E9E5DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EA8DB6` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#EAB66D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EAE3F2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EAF1F9` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#EAF3FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBA0A5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBC7A3` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBCC8D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBD1C8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBD58B` | 6 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2) | brand.appAppearance |
| `#EBDCC5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EBF2FC` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#ED4438` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EDACDB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EDB5BD` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#EDC5A2` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#EDD2A0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EE768C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EED9B8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EEDFC8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EEF0FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EF945B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EFB9C7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EFDFD7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EFE2FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EFE3F9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#EFEAFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0B2E5` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#F0BC8D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0C5D9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0D6B0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0DCE0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0DDE5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0DFE7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0E3FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0E4D2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F0EDFF` | 4 | web/src/appIconCatalog.json (4) | brand.appAppearance |
| `#F0F1E8` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#F178FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F1A4BC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F1BF70` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#F1D2CF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F1E5CF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F1E7FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F1EDE6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F28C7A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F2B89F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F2BC61` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F2C4CA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F2DDD0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F2E8DD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3B39A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3C4E6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3CC73` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3D9E1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3D9E7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3DEC1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3DFAD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3E6FF` | 4 | web/src/appIconCatalog.json (4) | brand.appAppearance |
| `#F3EEFF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F3F5FA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4A24E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4C477` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4C55E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4CCD1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4CE9C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4D26F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4D4AA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4D5AE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4DECF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4DFBD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4E2C9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4E2CF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4E3CB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4E3E7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4E9DC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F4EACF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F584FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F59B88` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5B178` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5B7CC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5CFDC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5D38C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5DCAC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5DCEC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5DDB7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5DDC4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5E1AB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5E1FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5E7D5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5EDE2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5EEE5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F5EEFC` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#F5F0E7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F64990` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6BE54` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6C9B7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6DCCB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6E3CA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6E5DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F6ECD9` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#F78336` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7A3FF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7C4D4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7CFBD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7DCCA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7E5BE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F7E7D0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F8A16B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F8DDD1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F8E7CE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F9917A` | 7 | web/src/appIconCatalog.json (4), web/src/appIconStyles.json (2), web/src/ui/tokens/accentThemes.ts (1) | brand.appAppearance, unresolved/context review |
| `#F9BBD2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F9C0A9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F9DEA5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#F9EDDD` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#FAA36D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FADEC0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FAE1D0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FAE9F1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FAF7F0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FBE3C1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FBE5C1` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FBEFF2` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#FF48AE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF4FA8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF55B0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF5F8D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF65B5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF68CB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF69BE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF6AAC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF6B9B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF70DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF725E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF735E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF7655` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF774E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF7752` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF7A38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF7A3D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF8C61` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF8EE0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF9167` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF92D0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF9538` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF955E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF966A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF967E` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF982D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF9DCF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FF9F63` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFA04B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFA126` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFA3B2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFA649` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFA943` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFAA4B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFAB42` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFAEBB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFAF38` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFAF75` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB0D8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB13B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB18A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB2CB` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFB344` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB4AD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB7A6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB7CA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB885` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFB9D7` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFBA91` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFBC4A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFC1CF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFC944` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCA37` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCB6A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCCA3` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCD70` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCD84` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCE97` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFCF53` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD055` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD05F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD079` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD094` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD0A0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD0CC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD1E2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD23F` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD28B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD386` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD46C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD55D` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD5AE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD640` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD6B2` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD86B` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD885` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFD8E8` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFDB4C` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFDEC0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFDFBE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE047` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE09A` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFE0BA` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE15A` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE1BE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE1CB` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE1CC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE1D4` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE2EE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE3D6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE4B0` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE4B5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE5A5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE5D8` | 4 | web/src/appIconCatalog.json (4) | brand.appAppearance |
| `#FFE9A6` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFE9EE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF0B4` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFF0CC` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF0D3` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#FFF0DC` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFF0DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF1CE` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFF1D5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF2DD` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF3DF` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF3E5` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF4DE` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFF4E9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF5DE` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF5E6` | 2 | web/src/appIconCatalog.json (2) | brand.appAppearance |
| `#FFF5FF` | 3 | web/src/appIconCatalog.json (3) | brand.appAppearance |
| `#FFF8E9` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFF8ED` | 1 | web/src/appIconCatalog.json (1) | brand.appAppearance |
| `#FFFFFF` | 8 | web/src/appIconCatalog.json (8) | brand.appAppearance |
| `#a49bb3` | 1 | site/styles.css (1) | unresolved/context review |
| `#a4a4b2` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#a5b4fc` | 4 | web/src/mdlive/styles/inline-preview.css (3), web/src/review/codeSyntaxTheme.ts (1) | link, syntax.other |
| `#a6a6b4` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#a78bfa` | 7 | web/src/inlineImages.ts (1), web/src/mdlive/atomic-theme.ts (3), web/src/mdlive/styles/inline-preview.css (3) | border.subtle, editor.cursor, unresolved/context review |
| `#a7c8c2` | 2 | site/styles.css (1), web/src/MarkdownImpl.tsx (1) | text/element.foreground |
| `#a88cf7` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#a899c4` | 3 | site/styles.css (1), web/index.html (2) | text/element.foreground, unresolved/context review |
| `#a8a8ba` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#a99fbb` | 1 | site/styles.css (1) | text/element.foreground |
| `#a9b8d6` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#abb2bf` | 3 | web/src/MarkdownImpl.tsx (1), web/src/markdown/MarkdownCodeBoundary.tsx (1), web/src/tools/blocks.tsx (1) | text/element.foreground |
| `#b45309` | 2 | web/src/ui/tokens/designTokens.ts (2) | unresolved/context review |
| `#b85f43` | 2 | site/styles.css (2) | text/element.foreground, unresolved/context review |
| `#b8651b` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#b8abc9` | 1 | web/passkey.html (1) | text/element.foreground |
| `#b91c1c` | 2 | web/src/review/codeSyntaxTheme.ts (1), web/src/ui/tokens/designTokens.ts (1) | syntax.other, unresolved/context review |
| `#b99af3` | 4 | site/styles.css (3), storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground, unresolved/context review |
| `#baa1ed` | 1 | web/src/deviceUiFixture.tsx (1) | text/element.foreground |
| `#bbf7d0` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#bdbdc9` | 1 | web/src/appearanceThemes.ts (1) | unresolved/context review |
| `#be123c` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.tag |
| `#bfdbfe` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#c2410c` | 1 | web/src/usage/UsageLogDetail.tsx (1) | unresolved/context review |
| `#c34b4b` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#c3e88d` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#c44f88` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#c4b5fd` | 2 | web/src/mdlive/styles/inline-preview.css (1), web/src/review/codeSyntaxTheme.ts (1) | syntax.keyword, unresolved/context review |
| `#c4becf` | 1 | site/styles.css (1) | unresolved/context review |
| `#c4c4d0` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#c792ea` | 3 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1), web/src/mdlive/atomic-theme.ts (1), web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#c7b0ff` | 2 | site/styles.css (2) | unresolved/context review |
| `#c9184a` | 1 | web/src/usage/UsageLogDetail.tsx (1) | unresolved/context review |
| `#c9bcff` | 1 | site/styles.css (1) | text/element.foreground |
| `#cbd5e1` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.operator |
| `#cf222e` | 2 | web/src/mdlive/styles/inline-preview.css (2) | unresolved/context review |
| `#cfc7df` | 1 | site/styles.css (1) | text/element.foreground |
| `#d0d7de` | 2 | web/src/mdlive/styles/inline-preview.css (1), web/src/messageCopyFormat.ts (1) | border.subtle |
| `#d4d4df` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#d8bd55` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#d8c0ff` | 5 | site/styles.css (5) | text/element.foreground, unresolved/context review |
| `#d8d1e8` | 1 | site/styles.css (1) | text/element.foreground |
| `#d98624` | 1 | web/src/mobile/review/ReviewRepositoryRows.tsx (1) | unresolved/context review |
| `#dc2626` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#dcddde` | 19 | web/src/mdlive/atomic-theme.ts (7), web/src/mdlive/styles/inline-preview.css (12) | text/element.foreground |
| `#ddd` | 1 | web/src/lightboxStageBrowserChecks.tsx (1) | text/element.foreground |
| `#dfb078` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#e0e0e0` | 1 | web/src/machineBrowser/MachineBrowserViewer.tsx (1) | text/element.foreground |
| `#e4917e` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `#e5b567` | 1 | storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (1) | text/element.foreground |
| `#e5dcfb` | 1 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1) | text/element.foreground |
| `#e8e4dc` | 2 | site/styles.css (2) | text/element.foreground, unresolved/context review |
| `#e8edf7` | 1 | web/src/MermaidDiagram.tsx (1) | unresolved/context review |
| `#eaeef2` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#ed7474` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#ed82b5` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#ede9fe` | 3 | site/styles.css (2), web/src/review/codeSyntaxTheme.ts (1) | syntax.other, text/element.foreground |
| `#ee9b45` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |
| `#eef1f7` | 1 | site/styles.css (1) | unresolved/context review |
| `#eeffff` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#f07178` | 2 | web/src/mdlive/atomic-theme.ts (2) | text/element.foreground |
| `#f0ecf8` | 1 | site/styles.css (1) | unresolved/context review |
| `#f0edf6` | 1 | site/styles.css (1) | unresolved/context review |
| `#f1e8fc` | 1 | site/styles.css (1) | unresolved/context review |
| `#f2f5fa` | 3 | web/src/MermaidDiagram.tsx (3) | unresolved/context review |
| `#f3f1fb` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#f4ecf7` | 1 | web/admin.html (1) | unresolved/context review |
| `#f5f5f8` | 1 | web/src/appearanceThemes.ts (1) | unresolved/context review |
| `#f6f1ff` | 2 | web/passkey.html (2) | text/element.foreground |
| `#f6f2ff` | 1 | site/styles.css (1) | text/element.foreground |
| `#f6f4fa` | 1 | site/styles.css (1) | unresolved/context review |
| `#f6f8fa` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `#f78c6c` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#f7fdff` | 6 | web/index.html (5), web/src/appearanceThemes.ts (1) | surface.panel, unresolved/context review |
| `#f87171` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#f9a8d4` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.function |
| `#faf9fc` | 1 | site/styles.css (1) | unresolved/context review |
| `#fafafa` | 5 | web/src/MarkdownImpl.tsx (1), web/src/markdown/MarkdownCodeBoundary.tsx (1), web/src/tools/blocks.tsx (3) | unresolved/context review |
| `#fb7185` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.other |
| `#fbbf24` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#fca5a5` | 2 | storybook/src/stories/Drafts/transcriptRichFixtures.ts (1), web/src/ui/tokens/designTokens.ts (1) | text/element.foreground, unresolved/context review |
| `#fcd34d` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `#fda4af` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.tag |
| `#fdba74` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.number |
| `#fde68a` | 1 | web/src/review/codeSyntaxTheme.ts (1) | syntax.constant |
| `#ff4d6d` | 1 | web/src/usage/UsageLogDetail.tsx (1) | unresolved/context review |
| `#ff5370` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#ff8a65` | 1 | web/src/usage/UsageLogDetail.tsx (1) | unresolved/context review |
| `#ffcb6b` | 1 | web/src/mdlive/atomic-theme.ts (1) | text/element.foreground |
| `#ffd7dc` | 1 | web/passkey.html (1) | text/element.foreground |
| `#fff` | 2 | web/src/documents/DraftEditorToolbars.tsx (1), web/src/pending/AttachmentPreviews.tsx (1) | surface.panel, text/element.foreground |
| `#ffffff` | 22 | site/styles.css (1), web/src/appearanceThemes.ts (12), web/src/cmTheme.ts (2), web/src/mdlive/styles/inline-preview.css (1), web/src/ui/tokens/designTokens.ts (6) | text/element.foreground, unresolved/context review |
| `currentcolor` | 45 | site/styles.css (8), storybook/src/stories/Drafts/DesktopCockpitV4.stories.tsx (12), web/src/ComposerTextarea.tsx (1), web/src/GitForkIcon.tsx (1), web/src/MarkdownImpl.tsx (1), web/src/ProviderIcon.tsx (1), web/src/ProviderTranscript.tsx (4), web/src/auth/CardeaPasskeyAction.tsx (2), web/src/composer/ComposerSessionControls.tsx (2), web/src/decisionShelf.ts (1), web/src/desktop/DesktopComposerToolbar.tsx (2), web/src/desktop/DesktopStatusLineView.tsx (1), web/src/documents/draftChromeIcons.tsx (1), web/src/loadingProgress.ts (1), web/src/mobile/review/ReviewRepositoryRows.tsx (2), web/src/providerSurface/ProviderActivity.tsx (2), web/src/providerSurface/ProviderMarks.tsx (1), web/src/ui/workbench/Navigator.tsx (2) | border.subtle, brand.provider, surface.panel, text/element.foreground, unresolved/context review |
| `rgba(0, 0, 0, 0.12)` | 1 | web/src/inlineImages.ts (1) | shadow |
| `rgba(0, 0, 0, 0.16)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | unresolved/context review |
| `rgba(0, 0, 0, 0.18)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | border.subtle |
| `rgba(0, 0, 0, 0.2)` | 3 | site/styles.css (3) | shadow, unresolved/context review |
| `rgba(0, 0, 0, 0.23)` | 1 | web/src/composer/composerEditorHelpers.ts (1) | unresolved/context review |
| `rgba(0, 0, 0, 0.26)` | 1 | site/styles.css (1) | shadow |
| `rgba(0, 0, 0, 0.28)` | 2 | web/src/PromptOriginNote.tsx (2) | unresolved/context review |
| `rgba(0, 0, 0, 0.3)` | 2 | site/styles.css (1), web/src/mdlive/styles/inline-preview.css (1) | shadow, unresolved/context review |
| `rgba(0, 0, 0, 0.32)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(0, 0, 0, 0.38)` | 2 | site/styles.css (1), web/src/ui/tokens/designTokens.ts (1) | shadow, unresolved/context review |
| `rgba(0, 0, 0, 0.56)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(0,0,0,0.03)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.05)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.07)` | 2 | web/src/app/AppMainPaneBody.tsx (2) | unresolved/context review |
| `rgba(0,0,0,0.10)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.20)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.24)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.45)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.46)` | 2 | web/src/app/AppMainPaneBody.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1) | unresolved/context review |
| `rgba(0,0,0,0.5)` | 3 | web/src/app/AppMainPaneBody.tsx (3) | shadow, unresolved/context review |
| `rgba(0,0,0,0.55)` | 3 | web/src/MarkdownImpl.tsx (2), web/src/pending/AttachmentPreviews.tsx (1) | text/element.foreground, unresolved/context review |
| `rgba(0,0,0,0.72)` | 1 | web/src/pending/AttachmentPreviews.tsx (1) | unresolved/context review |
| `rgba(102, 95, 116, 0.07)` | 1 | web/index.html (1) | unresolved/context review |
| `rgba(102, 95, 116, 0.16)` | 1 | web/index.html (1) | unresolved/context review |
| `rgba(111, 181, 255, 0.52)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(124, 58, 237, 0.28)` | 1 | web/src/mdlive/styles/inline-preview.css (1) | surface.panel |
| `rgba(124, 58, 237, 0.6)` | 1 | web/src/mdlive/styles/inline-preview.css (1) | surface.panel |
| `rgba(127,127,127,0.12)` | 4 | web/src/mobile/review/ReviewMediaPreview.tsx (4) | unresolved/context review |
| `rgba(128, 128, 128, 0.3)` | 1 | web/src/inlineImages.ts (1) | border.subtle |
| `rgba(128,128,128,0.12)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(130, 80, 185, 0.32)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(132, 104, 224, 0.15)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(139, 117, 230, 0.2)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(14, 14, 19, 0.16)` | 1 | web/src/ui/primitives/Action.tsx (1) | unresolved/context review |
| `rgba(14, 14, 19, 0.28)` | 1 | web/src/ui/primitives/Action.tsx (1) | unresolved/context review |
| `rgba(142, 121, 224, 0)` | 1 | site/styles.css (1) | surface.panel |
| `rgba(142, 121, 224, 0.2)` | 1 | site/styles.css (1) | surface.panel |
| `rgba(143, 184, 216, 0.24)` | 1 | web/src/MarkdownImpl.tsx (1) | border.subtle |
| `rgba(147, 197, 253, 0.08)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(147, 197, 253, 0.10)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(15, 18, 28, 0.36)` | 1 | web/src/ui/tokens/designTokens.ts (1) | scrim |
| `rgba(15, 23, 42, 0.032)` | 4 | web/src/PromptOriginNote.tsx (2), web/src/thoughtSurface.ts (1), web/src/toolBreath.ts (1) | unresolved/context review |
| `rgba(15, 23, 42, 0.04)` | 13 | web/src/ContinuityDivider.tsx (1), web/src/InlineHandoffStatusStrip.tsx (3), web/src/SessionHandoffSource.tsx (1), web/src/TranscriptItems.tsx (1), web/src/managedCalls/CallListViews.tsx (2), web/src/messageBubble.ts (1), web/src/thoughtSurface.ts (2), web/src/toolBreath.ts (2) | shadow, unresolved/context review |
| `rgba(15, 23, 42, 0.045)` | 10 | web/src/ContinuityDivider.tsx (1), web/src/InlineHandoffStatusStrip.tsx (1), web/src/PromptOriginNote.tsx (2), web/src/SessionHandoffSource.tsx (1), web/src/TranscriptItems.tsx (1), web/src/managedCalls/CallListViews.tsx (1), web/src/messageBubble.ts (1), web/src/thoughtSurface.ts (1), web/src/toolBreath.ts (1) | shadow, unresolved/context review |
| `rgba(15, 23, 42, 0.06)` | 2 | web/src/desktop/DesktopTabStrip.tsx (1), web/src/desktop/DesktopTabStripMenus.tsx (1) | unresolved/context review |
| `rgba(154, 103, 0, 0.38)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(158, 140, 252, 0.16)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(16, 16, 20, 0.06)` | 1 | site/styles.css (1) | shadow |
| `rgba(16, 16, 20, 0.08)` | 1 | site/styles.css (1) | shadow |
| `rgba(16, 16, 20, 0.16)` | 2 | site/styles.css (2) | shadow |
| `rgba(16, 16, 20, 0.9)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(16, 16, 24, 0.04)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 16, 24, 0.045)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | unresolved/context review |
| `rgba(16, 16, 24, 0.055)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 16, 24, 0.085)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 16, 24, 0.11)` | 1 | web/src/ui/tokens/designTokens.ts (1) | border.subtle |
| `rgba(16, 16, 24, 0.16)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 18, 28, 0.06)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 18, 28, 0.08)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16, 18, 28, 0.14)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(16,18,28,0.12)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | unresolved/context review |
| `rgba(167, 200, 194, 0.32)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(168, 153, 196, 0.08)` | 1 | web/index.html (1) | unresolved/context review |
| `rgba(168, 153, 196, 0.18)` | 1 | web/index.html (1) | unresolved/context review |
| `rgba(172, 154, 239, 0.26)` | 1 | site/styles.css (1) | border.subtle |
| `rgba(18, 20, 28, 0.18)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(18, 20, 28, 0.34)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(18, 20, 28, 0.48)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(185, 154, 243, 0.10)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(185, 154, 243, 0.12)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(194, 137, 245, 0.45)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(201, 188, 255, 0.15)` | 1 | site/styles.css (1) | border.subtle |
| `rgba(201, 188, 255, 0.36)` | 1 | site/styles.css (1) | border.subtle |
| `rgba(205, 189, 226, 0.14)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(205, 189, 226, 0.26)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(225, 183, 96, 0.5)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(231, 224, 246, 0.62)` | 1 | site/styles.css (1) | text/element.foreground |
| `rgba(231, 224, 255, 0.1)` | 2 | site/styles.css (2) | border.subtle |
| `rgba(231, 224, 255, 0.13)` | 2 | site/styles.css (2) | border.subtle |
| `rgba(231, 224, 255, 0.14)` | 2 | site/styles.css (2) | border.subtle |
| `rgba(231, 224, 255, 0.2)` | 1 | site/styles.css (1) | border.subtle |
| `rgba(245, 245, 248, 0.40)` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `rgba(247, 246, 250, 0.9)` | 2 | web/src/auth/PasskeyReauthLock.tsx (1), web/src/auth/ProductSessionGuard.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.09)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.12)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.15)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.18)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.26)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(248, 81, 73, 0.42)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(250, 249, 252, 0.92)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(251, 189, 8, 0.35)` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `rgba(251, 189, 8, 0.6)` | 1 | web/src/mdlive/styles/inline-preview.css (1) | unresolved/context review |
| `rgba(255, 213, 79, 0.26)` | 1 | web/src/cmTheme.ts (1) | unresolved/context review |
| `rgba(255, 235, 130, 0.9)` | 1 | web/src/cmTheme.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.025)` | 2 | web/src/ContinuityDivider.tsx (1), web/src/messageBubble.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.04)` | 1 | web/src/markdown/markdownStyles.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.05)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.055)` | 13 | web/src/ContinuityDivider.tsx (1), web/src/InlineHandoffStatusStrip.tsx (2), web/src/PromptOriginNote.tsx (2), web/src/SessionHandoffSource.tsx (1), web/src/TranscriptItems.tsx (1), web/src/thoughtSurface.ts (1), web/src/toolBreath.ts (3), web/src/ui/primitives/Keycap.tsx (1), web/src/ui/tokens/designTokens.ts (1) | shadow, unresolved/context review |
| `rgba(255, 255, 255, 0.06)` | 6 | site/styles.css (2), web/src/InlineHandoffStatusStrip.tsx (1), web/src/thoughtSurface.ts (1), web/src/ui/tokens/designTokens.ts (2) | unresolved/context review |
| `rgba(255, 255, 255, 0.065)` | 2 | web/src/messageBubble.ts (1), web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.07)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.075)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.08)` | 2 | web/src/thoughtSurface.ts (1), web/src/toolBreath.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.09)` | 1 | web/src/MermaidDiagram.tsx (1) | border.subtle |
| `rgba(255, 255, 255, 0.11)` | 1 | web/src/ui/tokens/designTokens.ts (1) | border.subtle |
| `rgba(255, 255, 255, 0.12)` | 1 | web/src/messageBubble.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.145)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.17)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.18)` | 1 | web/src/markdown/markdownStyles.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.22)` | 2 | web/src/markdown/markdownStyles.ts (1), web/src/ui/primitives/Action.tsx (1) | border.subtle, unresolved/context review |
| `rgba(255, 255, 255, 0.23)` | 1 | web/src/composer/composerEditorHelpers.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.24)` | 2 | web/src/thoughtSurface.ts (2) | unresolved/context review |
| `rgba(255, 255, 255, 0.26)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.32)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.36)` | 1 | web/src/ui/primitives/Action.tsx (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.46)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.68)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.7)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.72)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.76)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.82)` | 2 | web/src/thoughtSurface.ts (2) | unresolved/context review |
| `rgba(255, 255, 255, 0.85)` | 1 | web/src/ui/tokens/designTokens.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.9)` | 1 | web/src/ContinuityDivider.tsx (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.92)` | 2 | site/styles.css (1), web/src/messageBubble.ts (1) | surface.panel, unresolved/context review |
| `rgba(255, 255, 255, 0.96)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(255, 255, 255, 0.98)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(255,255,255,0.04)` | 1 | web/src/mobile/review/DocumentSymbolInspector.tsx (1) | shadow |
| `rgba(255,255,255,0.06)` | 1 | web/src/ui/primitives/Keycap.tsx (1) | unresolved/context review |
| `rgba(255,255,255,0.14)` | 1 | web/src/TranscriptFileChip.tsx (1) | unresolved/context review |
| `rgba(255,255,255,0.18)` | 2 | web/src/TranscriptFileChip.tsx (1), web/src/ui/primitives/Keycap.tsx (1) | shadow, surface.panel |
| `rgba(255,255,255,0.28)` | 1 | web/src/TranscriptFileChip.tsx (1) | border.subtle |
| `rgba(255,255,255,0.4)` | 1 | web/src/markdown/markdownStyles.ts (1) | border.subtle |
| `rgba(255,255,255,0.82)` | 3 | web/src/MarkdownImpl.tsx (3) | text/element.foreground, unresolved/context review |
| `rgba(255,255,255,0.85)` | 1 | web/src/markdown/markdownStyles.ts (1) | border.subtle |
| `rgba(255,255,255,0.98)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(32, 32, 39, 0.42)` | 1 | web/src/tools/ShellCommandPreview.tsx (1) | text/element.foreground |
| `rgba(34, 24, 52, 0.04)` | 1 | site/styles.css (1) | shadow |
| `rgba(40, 27, 70, 0.18)` | 1 | site/styles.css (1) | shadow |
| `rgba(40,44,52,0.7)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(40,44,52,0.95)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.09)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.12)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.15)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.18)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.28)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(46, 160, 67, 0.42)` | 1 | web/src/mobile/review/CodeViewer.tsx (1) | unresolved/context review |
| `rgba(46, 34, 75, 0.15)` | 1 | site/styles.css (1) | shadow |
| `rgba(46,160,67,0.12)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(50, 39, 79, 0.08)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(52, 39, 82, 0.2)` | 1 | site/styles.css (1) | shadow |
| `rgba(53, 107, 145, 0.09)` | 1 | web/src/MarkdownImpl.tsx (1) | surface.panel |
| `rgba(53, 107, 145, 0.18)` | 1 | web/src/MarkdownImpl.tsx (1) | border.subtle |
| `rgba(55, 111, 105, 0.25)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(58, 150, 79, 0.1)` | 2 | site/styles.css (2) | shadow |
| `rgba(59, 130, 246, 0.055)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(59, 130, 246, 0.08)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(59, 130, 246, 0.14)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(59, 130, 246, 0.24)` | 1 | web/src/thoughtSurface.ts (1) | unresolved/context review |
| `rgba(6, 6, 10, 0.66)` | 1 | web/src/ui/tokens/designTokens.ts (1) | scrim |
| `rgba(63,185,80,0.18)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(65, 48, 99, 0.1)` | 1 | site/styles.css (1) | shadow |
| `rgba(7, 5, 13, 0.88)` | 2 | web/src/auth/PasskeyReauthLock.tsx (1), web/src/auth/ProductSessionGuard.tsx (1) | unresolved/context review |
| `rgba(73, 173, 99, 0.18)` | 1 | site/styles.css (1) | shadow |
| `rgba(77, 181, 101, 0.12)` | 1 | site/styles.css (1) | shadow |
| `rgba(77, 55, 103, 0.13)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(77, 55, 103, 0.24)` | 1 | site/styles.css (1) | unresolved/context review |
| `rgba(9, 105, 218, 0.38)` | 1 | web/src/MarkdownImpl.tsx (1) | unresolved/context review |
| `rgba(90, 146, 184, 0.14)` | 1 | web/src/MarkdownImpl.tsx (1) | surface.panel |
| `transparent` | 218 | site/styles.css (8), storybook/src/stories/Drafts/DesktopCockpitV4.stories.tsx (2), storybook/src/stories/Drafts/DesktopDocReview.tsx (1), storybook/src/stories/Drafts/DesktopKeyboardModals.tsx (6), storybook/src/stories/Drafts/DesktopPromptPane.tsx (3), storybook/src/stories/Drafts/DesktopRunConfigModal.tsx (4), storybook/src/stories/Drafts/DesktopSurfaceContent.tsx (1), storybook/src/stories/Drafts/DesktopToolInspectorModal.tsx (3), storybook/src/stories/Drafts/DesktopWorkspaceSidebar.tsx (3), storybook/src/stories/Drafts/MobileCockpitSheets.tsx (2), storybook/src/stories/Drafts/MobileCockpitV4.stories.tsx (3), storybook/src/stories/Drafts/MobileWorkbenchPane.tsx (1), storybook/src/stories/Drafts/RedesignedTranscriptParts.tsx (2), web/index.html (2), web/passkey.html (1), web/src/App.tsx (2), web/src/AppIconSettings.tsx (1), web/src/CallNoticeLine.tsx (1), web/src/ComposerTextarea.tsx (2), web/src/ComposerToolbarSettings.tsx (1), web/src/ContinuityDivider.tsx (1), web/src/DeliveryPicker.tsx (1), web/src/ExperimentsPanel.tsx (1), web/src/InfoSheet.tsx (3), web/src/ManagedCallsDock.tsx (2), web/src/MarkdownImpl.tsx (1), web/src/MermaidDiagram.tsx (2), web/src/MessageActions.tsx (4), web/src/MessageForkAction.tsx (3), web/src/MessagePreview.tsx (2), web/src/PendingPanel.tsx (2), web/src/PlanDock.tsx (1), web/src/PromptOriginNote.tsx (1), web/src/ProviderAccountIdentity.tsx (2), web/src/ProviderTranscript.tsx (4), web/src/ReliableListItemButton.tsx (1), web/src/SegmentedTabs.tsx (3), web/src/SessionDestinationTree.tsx (1), web/src/SessionList.tsx (2), web/src/SessionStartSettings.tsx (1), web/src/ToolDetailsBrowser.tsx (1), web/src/app/AppMainPaneBody.tsx (3), web/src/app/AppTopBar.tsx (4), web/src/cmTheme.ts (4), web/src/composer/ComposerMobileCard.tsx (2), web/src/composer/ComposerSessionControls.tsx (2), web/src/composer/ComposerWorkspaceStack.tsx (1), web/src/composer/composerEditorHelpers.ts (1), web/src/decisionShelf.ts (1), web/src/desktop/DesktopComposerToolbar.tsx (1), web/src/desktop/DesktopEditorFormatRow.tsx (1), web/src/desktop/DesktopEmbeddedControl.ts (2), web/src/desktop/DesktopPaneCollapse.tsx (1), web/src/desktop/DesktopSessionsRail.tsx (2), web/src/desktop/DesktopSidebarAction.tsx (2), web/src/desktop/DesktopTabStrip.tsx (2), web/src/desktop/DesktopTabStripMenus.tsx (2), web/src/desktop/DesktopTopBarUsage.tsx (2), web/src/desktop/commands/DesktopLeaderMenu.tsx (1), web/src/desktop/commands/DesktopRecentDialog.tsx (1), web/src/desktop/commands/commandRegistryStore.ts (1), web/src/desktop/composerToolbarLayout.ts (1), web/src/desktop/desktopFocusPrimitives.ts (1), web/src/desktop/desktopScrollbar.ts (1), web/src/desktop/review/ReviewAllChangesStream.tsx (1), web/src/desktop/review/ReviewChangesOverview.tsx (1), web/src/documents/DraftWorkspace.tsx (1), web/src/explore/ExploreMobilePageDock.tsx (1), web/src/explore/ExplorePageTurnFooter.tsx (1), web/src/lineage/LineageTreeViews.tsx (1), web/src/machineBrowser/MachineBrowserViewer.tsx (3), web/src/machineBrowser/viewerSession.ts (1), web/src/managedCalls/CallListViews.tsx (2), web/src/mdlive/atomic-theme.ts (3), web/src/mdlive/styles/inline-preview.css (5), web/src/messageBubble.ts (1), web/src/mobile/review/ReviewBottomChrome.tsx (1), web/src/mobile/review/ReviewComparePicker.tsx (1), web/src/mobile/review/ReviewDrawerShell.tsx (1), web/src/mobile/review/ReviewOutline.tsx (1), web/src/mobile/review/ReviewTabStrip.tsx (2), web/src/pending/PendingPanelListContent.tsx (1), web/src/pending/PendingRowEditView.tsx (1), web/src/pending/PendingRowReadView.tsx (2), web/src/providerManagement/ProviderRowCard.tsx (1), web/src/providerSurface/ProviderActivity.tsx (1), web/src/sessions/SessionListMenus.tsx (1), web/src/settings/DesktopSettingsPrimitives.tsx (3), web/src/tasks/DesktopTasksView.tsx (1), web/src/tasks/MobileTasksSheet.tsx (4), web/src/tasks/TaskRoster.tsx (1), web/src/theme.ts (11), web/src/tools/ToolDetailsPanels.tsx (2), web/src/tools/ToolTranscriptContext.tsx (2), web/src/tools/blocks.tsx (2), web/src/transcript/TranscriptBubbleViews.tsx (2), web/src/transcript/TranscriptEmptyViews.tsx (1), web/src/ui/primitives/Action.tsx (2), web/src/ui/primitives/Field.tsx (1), web/src/ui/primitives/FocusFrame.tsx (1), web/src/ui/primitives/Row.tsx (1), web/src/ui/tokens/designTokens.ts (7), web/src/ui/workbench/ChoiceMenu.tsx (1), web/src/ui/workbench/ChromeBar.tsx (1), web/src/ui/workbench/DraftEditor.tsx (1), web/src/ui/workbench/FuzzyPicker.tsx (4), web/src/ui/workbench/Navigator.tsx (1), web/src/ui/workbench/QuotaStrip.tsx (4), web/src/ui/workbench/TabStrip.tsx (3), web/src/usage/ProviderUsageDetailsAccordion.tsx (1) | border.focus, border.subtle, editor.cursor, mention/highlight, quota.tone, shadow, surface.panel, text/element.foreground, unresolved/context review |
| `violet` | 1 | web/src/tools/nestedMarkerColors.ts (1) | unresolved/context review |

## Computed colours

Inputs are the full source expression, including nested calls and conditional opacity. Dynamic CSS functions are included here as well.

| Location | Expression | Candidate role |
|---|---|---|
| site/styles.css:78 | `color-mix(in srgb, var(--brand-purple) 8%, transparent)` | unresolved/context review |
| site/styles.css:79 | `color-mix(in srgb, var(--brand-lilac) 5%, transparent)` | unresolved/context review |
| site/styles.css:150 | `color-mix(in srgb, var(--brand-purple) 28%, transparent)` | surface.panel |
| site/styles.css:154 | `color-mix(in srgb, var(--secondary) 72%, white)` | unresolved/context review |
| site/styles.css:280 | `color-mix(in srgb, var(--line) 82%, transparent)` | border.subtle |
| site/styles.css:282 | `color-mix(in srgb, var(--paper) 58%, transparent)` | surface.panel |
| site/styles.css:398 | `color-mix(in srgb, var(--line-strong) 78%, transparent)` | border.subtle |
| site/styles.css:448 | `color-mix(in srgb, var(--line) 84%, transparent)` | border.subtle |
| site/styles.css:450 | `color-mix(in srgb, var(--canvas) 74%, var(--paper))` | surface.panel |
| site/styles.css:484 | `color-mix(in srgb, var(--primary) 9%, transparent)` | unresolved/context review |
| site/styles.css:489 | `color-mix(in srgb, var(--paper) 76%, transparent)` | surface.panel |
| site/styles.css:611 | `color-mix(in srgb, var(--primary) 68%, transparent)` | border.subtle |
| site/styles.css:669 | `color-mix(in srgb, var(--brand-purple) 22%, transparent)` | shadow |
| site/styles.css:674 | `color-mix(in srgb, var(--brand-purple) 85%, white)` | surface.panel |
| site/styles.css:675 | `color-mix(in srgb, var(--brand-purple) 28%, transparent)` | shadow |
| site/styles.css:680 | `color-mix(in srgb, var(--paper) 76%, transparent)` | surface.panel |
| site/styles.css:787 | `color-mix(in srgb, var(--paper) 93%, transparent)` | surface.panel |
| site/styles.css:805 | `color-mix(in srgb, var(--primary) 62%, var(--line-strong))` | text/element.foreground |
| site/styles.css:811 | `color-mix(in srgb, var(--primary) 25%, transparent)` | shadow |
| site/styles.css:920 | `color-mix(in srgb, var(--primary) 34%, var(--line))` | border.subtle |
| site/styles.css:922 | `color-mix(in srgb, var(--primary-wash) 56%, var(--paper))` | surface.panel |
| site/styles.css:923 | `color-mix(in srgb, var(--primary) 10%, transparent)` | shadow |
| site/styles.css:972 | `color-mix(in srgb, var(--primary) 47%, var(--line))` | text/element.foreground |
| site/styles.css:993 | `color-mix(in srgb, var(--node-accent) 24%, var(--line))` | accent |
| site/styles.css:996 | `color-mix(in srgb, var(--paper) 98%, white)` | unresolved/context review |
| site/styles.css:996 | `color-mix(in srgb, var(--primary-wash) 54%, var(--paper))` | unresolved/context review |
| site/styles.css:1000 | `color-mix(in srgb, var(--node-accent) 8%, transparent)` | accent |
| site/styles.css:1045 | `color-mix(in srgb, currentColor 18%, transparent)` | shadow |
| site/styles.css:1052 | `color-mix(in srgb, currentColor 42%, var(--line-strong))` | border.subtle |
| site/styles.css:1054 | `color-mix(in srgb, currentColor 19%, transparent)` | unresolved/context review |
| site/styles.css:1055 | `color-mix(in srgb, var(--paper) 84%, white)` | unresolved/context review |
| site/styles.css:1055 | `color-mix(in srgb, var(--canvas-strong) 82%, var(--paper))` | unresolved/context review |
| site/styles.css:1058 | `color-mix(in srgb, currentColor 8%, transparent)` | unresolved/context review |
| site/styles.css:1068 | `color-mix(in srgb, currentColor 33%, transparent)` | shadow |
| site/styles.css:1082 | `color-mix(in srgb, currentColor 45%, transparent)` | shadow |
| site/styles.css:1112 | `color-mix(in srgb, currentColor 30%, var(--line-strong))` | border.subtle |
| site/styles.css:1114 | `color-mix(in srgb, currentColor 13%, var(--canvas-strong))` | surface.panel |
| site/styles.css:1132 | `color-mix(in srgb, currentColor 32%, var(--line-strong))` | surface.panel |
| site/styles.css:1142 | `color-mix(in srgb, currentColor 38%, var(--line-strong))` | surface.panel |
| site/styles.css:1153 | `color-mix(in srgb, currentColor 36%, var(--line-strong))` | border.subtle |
| site/styles.css:1155 | `color-mix(in srgb, var(--paper) 94%, white)` | surface.panel |
| site/styles.css:1155 | `color-mix(in srgb, currentColor 9%, var(--canvas-strong))` | surface.panel |
| site/styles.css:1158 | `color-mix(in srgb, currentColor 8%, transparent)` | unresolved/context review |
| site/styles.css:1168 | `color-mix(in srgb, currentColor 22%, var(--line))` | border.subtle |
| site/styles.css:1170 | `color-mix(in srgb, var(--ink) 7%, var(--paper))` | surface.panel |
| site/styles.css:1186 | `color-mix(in srgb, currentColor 32%, var(--ink-faint))` | surface.panel |
| site/styles.css:1206 | `color-mix(in srgb, var(--node-accent) 32%, var(--line))` | accent |
| site/styles.css:1225 | `color-mix(in srgb, currentColor 14%, var(--line))` | border.subtle |
| site/styles.css:1227 | `color-mix(in srgb, var(--paper) 84%, transparent)` | surface.panel |
| site/styles.css:1242 | `color-mix(in srgb, currentColor 11%, transparent)` | surface.panel |
| site/styles.css:1539 | `color-mix(in srgb, var(--primary) 10%, var(--line))` | border.subtle |
| site/styles.css:1541 | `color-mix(in srgb, var(--paper) 98%, white)` | unresolved/context review |
| site/styles.css:1541 | `color-mix(in srgb, var(--primary-wash) 22%, var(--paper))` | unresolved/context review |
| site/styles.css:1553 | `color-mix(in srgb, var(--primary) 8%, transparent)` | surface.panel |
| site/styles.css:1640 | `color-mix(in srgb, var(--primary) 16%, var(--line))` | border.subtle |
| site/styles.css:1642 | `color-mix(in srgb, var(--primary-wash) 72%, var(--paper))` | surface.panel |
| site/styles.css:1650 | `color-mix(in srgb, var(--primary) 64%, transparent)` | border.subtle |
| site/styles.css:1652 | `color-mix(in srgb, var(--primary-wash) 52%, transparent)` | surface.panel |
| site/styles.css:1664 | `color-mix(in srgb, var(--primary) 38%, transparent)` | shadow |
| site/styles.css:1790 | `color-mix(in srgb, var(--brand-lilac) 8%, transparent)` | surface.panel |
| site/styles.css:1954 | `color-mix(in srgb, var(--plugin-accent) 7%, transparent)` | accent |
| site/styles.css:1961 | `color-mix(in srgb, var(--plugin-accent) 43%, transparent)` | accent |
| site/styles.css:2006 | `color-mix(in srgb, var(--plugin-accent) 22%, transparent)` | accent |
| site/styles.css:2008 | `color-mix(in srgb, var(--plugin-accent) 9%, var(--paper))` | accent |
| site/styles.css:2339 | `color-mix(in srgb, var(--primary) 25%, transparent)` | surface.panel |
| site/styles.css:2357 | `color-mix(in srgb, var(--primary) 42%, var(--line))` | text/element.foreground |
| site/styles.css:2436 | `color-mix(in srgb, var(--paper) 88%, transparent)` | surface.panel |
| site/styles.css:2533 | `color-mix(in srgb, var(--node-accent) 31%, var(--line))` | accent |
| site/styles.css:2536 | `color-mix(in srgb, var(--node-accent) 13%, transparent)` | accent |
| site/styles.css:2537 | `color-mix(in srgb, var(--paper) 98%, white)` | unresolved/context review |
| site/styles.css:2537 | `color-mix(in srgb, var(--primary-wash) 48%, var(--paper))` | unresolved/context review |
| site/styles.css:2540 | `color-mix(in srgb, var(--node-accent) 8%, transparent)` | accent |
| site/styles.css:2919 | `color-mix(in srgb, var(--primary) 28%, var(--line))` | border.subtle |
| site/styles.css:2921 | `color-mix(in srgb, var(--paper) 88%, var(--primary-wash))` | surface.panel |
| site/styles.css:2923 | `color-mix(in srgb, var(--primary) 17%, transparent)` | shadow |
| site/styles.css:2951 | `color-mix(in srgb, var(--primary) 64%, var(--line))` | border.subtle |
| site/styles.css:3118 | `color-mix(in srgb, var(--primary) 14%, transparent)` | shadow |
| storybook/src/stories/Drafts/DesktopBtwOverlay.tsx:99 | `color-mix(in srgb, ${tokens.surface.elevated} 94%, transparent)` | surface.elevated |
| storybook/src/stories/Drafts/DesktopWorkspaceSidebar.tsx:870 | `color-mix(in srgb, ${tokens.accent.main} ${tokens.mode === "dark" ? 22 : 16}%, ${tokens.surface.subtle})` | surface.subtle |
| storybook/src/stories/Drafts/PrototypeDevWidget.tsx:384 | `color-mix(in srgb, ${tokens.surface.elevated} 82%, transparent)` | surface.elevated |
| storybook/src/stories/Drafts/PrototypeDevWidget.tsx:426 | `color-mix(in srgb, ${tokens.surface.elevated} 92%, transparent)` | surface.elevated |
| web/src/AccountBadge.tsx:14 | `alpha(theme.palette.text.secondary, theme.palette.mode === "dark" ? 0.22 : 0.14)` | text.secondary |
| web/src/CallApprovalOverlay.tsx:90 | `alpha(               t.palette.primary.main,               t.palette.mode === "dark" ? 0.16 : 0.12,             )` | accent.primary |
| web/src/CallApprovalOverlay.tsx:93 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.16 : 0.12)` | accent.primary |
| web/src/ConfirmConsequence.tsx:41 | `alpha(color, theme.palette.mode === "dark" ? 0.32 : 0.24)` | unresolved/context review |
| web/src/ConfirmConsequence.tsx:43 | `alpha(             color,             theme.palette.mode === "dark" ? 0.12 : 0.07,           )` | surface.panel |
| web/src/ContinuityDivider.tsx:41 | `alpha(theme.palette.text.primary, dark ? (muted ? 0.06 : 0.085) : (muted ? 0.045 : 0.065))` | text.primary |
| web/src/ContinuityDivider.tsx:54 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/ContinuityDivider.tsx:90 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.075 : 0.055)` | text.primary |
| web/src/ContinuityDivider.tsx:93 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.13 : 0.09)` | text.primary |
| web/src/ContinuityDivider.tsx:145 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.10)` | accent.primary |
| web/src/ContinuityDivider.tsx:147 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.24 : 0.16)` | accent.primary |
| web/src/ContinuityDivider.tsx:205 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.15 : 0.1)` | accent.primary |
| web/src/DraftMoveSurfaces.tsx:58 | `alpha(             theme.palette.background.paper,             theme.palette.mode === "dark" ? 0.96 : 0.94,           )` | surface.panel |
| web/src/DraftMoveSurfaces.tsx:66 | `alpha(               theme.palette.common.black,               theme.palette.mode === "dark" ? 0.42 : 0.18,             )` | unresolved/context review |
| web/src/ElicitationFields.tsx:284 | `alpha(t.palette.primary.main, 0.55)` | accent.primary |
| web/src/ElicitationFields.tsx:286 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.18 : 0.08)` | accent.primary |
| web/src/ElicitationFields.tsx:287 | `alpha(t.palette.background.paper, 0.6)` | surface.panel |
| web/src/ElicitationFields.tsx:290 | `alpha(t.palette.primary.main, 0.4)` | accent.primary |
| web/src/HintTooltip.tsx:161 | `alpha(theme.palette.common.white, 0.3)` | border.subtle |
| web/src/HintTooltip.tsx:162 | `alpha(theme.palette.common.white, 0.1)` | unresolved/context review |
| web/src/InfoMetricVisuals.tsx:212 | `darken(theme.palette.warning.main, 0.3)` | status.warning.fg |
| web/src/InlineHandoffStatusStrip.tsx:108 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/InlineHandoffStatusStrip.tsx:117 | `color-mix(in srgb, ${theme.palette.background.paper} ${dark ? 92 : 95}%, ${theme.palette.primary.main})` | surface.panel |
| web/src/InlineHandoffStatusStrip.tsx:154 | `color-mix(in srgb, ${fill} ${dark ? (isBlocked ? 88 : 87) : (isBlocked ? 94 : 90)}%, ${accent})` | accent |
| web/src/InlineHandoffStatusStrip.tsx:157 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/InlineHandoffStatusStrip.tsx:158 | `alpha(accent, 0.14)` | accent |
| web/src/InlineHandoffStatusStrip.tsx:160 | `alpha(accent, 0.22)` | accent |
| web/src/InlineHandoffStatusStrip.tsx:161 | `alpha(accent, 0.12)` | accent |
| web/src/MessageActions.tsx:128 | `alpha(theme.palette.text.primary, dark ? 0.72 : 0.66)` | text.primary |
| web/src/MessageActions.tsx:145 | `alpha(accent, dark ? 0.14 : 0.08)` | accent |
| web/src/MessageActions.tsx:153 | `alpha(accent, dark ? 0.2 : 0.11)` | accent |
| web/src/MessageActions.tsx:159 | `alpha(accent, dark ? 0.14 : 0.08)` | accent |
| web/src/MessageActions.tsx:181 | `alpha(theme.palette.common.white, 0.14)` | unresolved/context review |
| web/src/MessageActions.tsx:182 | `alpha(theme.palette.common.black, 0.11)` | unresolved/context review |
| web/src/MessageActions.tsx:231 | `alpha(theme.palette.common.black, 0.36)` | unresolved/context review |
| web/src/MessageActions.tsx:232 | `alpha(theme.palette.common.black, 0.08)` | unresolved/context review |
| web/src/MessageActions.tsx:372 | `alpha(theme.palette.background.paper, dark ? 0.92 : 0.94)` | surface.panel |
| web/src/MessageActions.tsx:374 | `alpha(theme.palette.common.white, 0.13)` | unresolved/context review |
| web/src/MessageActions.tsx:375 | `alpha(theme.palette.common.black, 0.09)` | unresolved/context review |
| web/src/MessageActions.tsx:378 | `alpha(theme.palette.common.black, 0.36)` | unresolved/context review |
| web/src/MessageActions.tsx:379 | `alpha(theme.palette.common.black, 0.44)` | unresolved/context review |
| web/src/MessageActions.tsx:380 | `alpha(theme.palette.common.white, 0.1)` | unresolved/context review |
| web/src/MessageActions.tsx:383 | `alpha(theme.palette.common.black, 0.06)` | unresolved/context review |
| web/src/MessageActions.tsx:384 | `alpha(theme.palette.common.black, 0.12)` | unresolved/context review |
| web/src/MessageActions.tsx:385 | `alpha(theme.palette.common.white, 0.95)` | unresolved/context review |
| web/src/MessageActions.tsx:707 | `alpha(theme.palette.primary.main, 0.28)` | shadow |
| web/src/MessageActions.tsx:709 | `alpha(                   theme.palette.primary.main,                   theme.palette.mode === "dark" ? 0.06 : 0.035,                 )` | accent.primary |
| web/src/MessageForkAction.tsx:59 | `alpha(theme.palette.primary.main, 0.45)` | accent.primary |
| web/src/MessageForkAction.tsx:61 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.14 : 0.08)` | accent.primary |
| web/src/ObsidianSheet.tsx:114 | `alpha(t.palette.text.primary, t.palette.mode === "dark" ? 0.24 : 0.18)` | text.primary |
| web/src/ObsidianSheet.tsx:406 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.38 : 0.12)` | unresolved/context review |
| web/src/PermissionOverlay.tsx:129 | `alpha(                 isQuestion ? t.palette.primary.main : t.palette.warning.main,                 t.palette.mode === "dark" ? 0.16 : 0.12,               )` | status.warning.fg |
| web/src/PermissionOverlay.tsx:134 | `alpha(                 isQuestion ? t.palette.primary.main : t.palette.warning.main,                 t.palette.mode === "dark" ? 0.16 : 0.12,               )` | status.warning.fg |
| web/src/PlanDock.tsx:454 | `alpha(t.palette.primary.main, 0.025)` | accent.primary |
| web/src/PlanDock.tsx:456 | `alpha(t.palette.primary.main, 0.05)` | accent.primary |
| web/src/PreparingConversation.tsx:49 | `alpha(theme.palette.error.main, theme.palette.mode === "dark" ? 0.4 : 0.25)` | status.error.fg |
| web/src/PreparingConversation.tsx:51 | `alpha(theme.palette.background.paper, theme.palette.mode === "dark" ? 0.72 : 0.85)` | surface.panel |
| web/src/PreparingConversation.tsx:52 | `alpha(theme.palette.common.black, theme.palette.mode === "dark" ? 0.22 : 0.05)` | shadow |
| web/src/ProviderManagement.tsx:498 | `alpha(theme.palette.primary.main, 0.055)` | accent.primary |
| web/src/ProviderManagement.tsx:502 | `alpha(theme.palette.error.main, 0.045)` | status.error.bg |
| web/src/ProviderTranscript.tsx:57 | `alpha(accent, 0.72)` | accent |
| web/src/ProviderTranscript.tsx:62 | `alpha(tone, dark ? 0.8 : 0.78)` | unresolved/context review |
| web/src/ProviderTranscript.tsx:431 | `alpha(                   accent,                   theme.palette.mode === "dark" ? 0.13 : 0.07,                 )` | accent |
| web/src/ProviderUpdateCard.tsx:62 | `alpha(theme.palette.info.main, 0.35)` | status.info.border |
| web/src/ProviderUpdateCard.tsx:63 | `alpha(theme.palette.info.main, 0.08)` | status.info.fg |
| web/src/ReliableListItemButton.tsx:69 | `alpha(                   theme.palette.primary.main,                   theme.palette.action.selectedOpacity,                 )` | element.selected |
| web/src/SessionCacheGlanceCue.tsx:130 | `alpha(theme.palette[attentionTone].main, 0.08)` | unresolved/context review |
| web/src/SessionCacheGlanceCue.tsx:131 | `alpha(theme.palette[attentionTone].main, 0.14)` | unresolved/context review |
| web/src/SessionCacheSparkline.tsx:54 | `alpha(theme.palette.text.primary, 0.03)` | chart.series/axis |
| web/src/SessionCacheSparkline.tsx:78 | `alpha(theme.palette.warning.main, 0.55)` | chart.series/axis |
| web/src/SessionCacheSparkline.tsx:128 | `alpha(theme.palette.text.disabled, 0.35)` | chart.series/axis |
| web/src/SessionCallsBadgeView.tsx:28 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.12)` | accent.primary |
| web/src/SessionContextCue.tsx:259 | `alpha(theme.palette.primary.main, 0.45)` | accent.primary |
| web/src/SessionContextCue.tsx:260 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.2 : 0.1)` | accent.primary |
| web/src/SessionFoldControl.tsx:222 | `alpha(t.palette.primary.main, 0.75)` | accent.primary |
| web/src/SessionHandoffCancel.tsx:71 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.08 : 0.06)` | text.primary |
| web/src/SessionHandoffCancel.tsx:74 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.14 : 0.1)` | text.primary |
| web/src/SessionHandoffSource.tsx:76 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.2 : 0.1)` | accent.primary |
| web/src/SessionHandoffSource.tsx:128 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/SessionHandoffSource.tsx:226 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.1)` | accent.primary |
| web/src/SessionHandoffSource.tsx:228 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.24 : 0.16)` | accent.primary |
| web/src/SessionMachineBadge.tsx:51 | `alpha(             machine.unavailable ? theme.palette.warning.main : theme.palette.text.secondary,             theme.palette.mode === "dark" ? 0.22 : 0.14,           )` | status.warning.fg |
| web/src/SessionStatusBarView.tsx:72 | `alpha(main, 0.4)` | border.subtle |
| web/src/SessionStatusBarView.tsx:73 | `alpha(main, tone === "neutral" ? 0.08 : 0.14)` | unresolved/context review |
| web/src/SessionUpdateBadge.tsx:37 | `alpha(theme.palette.info.main, theme.palette.mode === "dark" ? 0.22 : 0.14)` | status.info.fg |
| web/src/SettingsShell.tsx:599 | `alpha(theme.palette.background.paper, 0.94)` | surface.panel |
| web/src/ShortcutKeycap.tsx:78 | `alpha(theme.palette.primary.contrastText, inactive ? 0.2 : active ? 0.72 : 0.36)` | unresolved/context review |
| web/src/ShortcutKeycap.tsx:81 | `alpha(theme.palette.text.disabled, 0.18)` | text.disabled |
| web/src/ShortcutKeycap.tsx:83 | `alpha(theme.palette.primary.main, 0.72)` | accent.primary |
| web/src/ShortcutKeycap.tsx:85 | `alpha(                 theme.palette.primary.main,                 0.34,               )` | accent.primary |
| web/src/ShortcutKeycap.tsx:91 | `alpha(                 theme.palette.primary.main,                 quiet ? 0.28 : 0.42,               )` | accent.primary |
| web/src/ShortcutKeycap.tsx:96 | `alpha(theme.palette.divider, quiet ? 0.52 : 0.78)` | border.subtle |
| web/src/ShortcutKeycap.tsx:100 | `alpha(theme.palette.primary.contrastText, inactive ? 0.08 : active ? 0.24 : 0.14)` | unresolved/context review |
| web/src/ShortcutKeycap.tsx:103 | `alpha(theme.palette.action.disabledBackground, 0.12)` | surface.panel |
| web/src/ShortcutKeycap.tsx:105 | `alpha(theme.palette.primary.main, 0.18)` | accent.primary |
| web/src/ShortcutKeycap.tsx:107 | `alpha(                 theme.palette.background.paper,                 0.94,               )` | surface.panel |
| web/src/ShortcutKeycap.tsx:113 | `alpha(                 theme.palette.primary.main,                 quiet ? 0.055 : 0.1,               )` | accent.primary |
| web/src/ShortcutKeycap.tsx:118 | `alpha(theme.palette.background.paper, quiet ? 0.24 : 0.88)` | surface.panel |
| web/src/ShortcutKeycap.tsx:133 | `alpha(theme.palette.primary.main, 0.13)` | accent.primary |
| web/src/ShortcutKeycap.tsx:133 | `alpha(theme.palette.common.white, 0.12)` | unresolved/context review |
| web/src/ShortcutKeycap.tsx:138 | `alpha(                   theme.palette.common.black,                   theme.palette.mode === "dark" ? 0.22 : 0.09,                 )` | unresolved/context review |
| web/src/TaskRow.tsx:71 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.6 : 0.54)` | accent.primary |
| web/src/ToolStatusSlot.tsx:21 | `alpha(theme.palette.text.secondary, theme.palette.mode === "dark" ? 0.45 : 0.38)` | text.secondary |
| web/src/TranscriptItems.tsx:608 | `alpha(theme.palette.common.black, 0.28)` | shadow |
| web/src/TranscriptItems.tsx:620 | `alpha(theme.palette.primary.main, 0.09)` | accent.primary |
| web/src/TriggerSessions.tsx:85 | `alpha(t.palette.info.main, opacity)` | status.info.fg |
| web/src/TriggerSessions.tsx:87 | `alpha(t.palette.success.main, opacity)` | status.success.fg |
| web/src/TriggerSessions.tsx:89 | `alpha(t.palette.warning.main, opacity)` | status.warning.fg |
| web/src/TriggerSessions.tsx:91 | `alpha(t.palette.error.main, opacity)` | status.error.fg |
| web/src/TriggerSessions.tsx:93 | `alpha(t.palette.text.secondary, opacity)` | text.secondary |
| web/src/TriggerSessions.tsx:155 | `alpha(t.palette.text.secondary, t.palette.mode === "dark" ? 0.16 : 0.1)` | text.secondary |
| web/src/TriggerSessions.tsx:231 | `alpha(t.palette.primary.main, SELECTED_ROW_FILL)` | element.selected |
| web/src/TriggerSessions.tsx:235 | `alpha(t.palette.primary.main, SELECTED_ROW_FILL + 0.04)` | element.selected |
| web/src/TriggerSessions.tsx:243 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.5 : 0.18)` | unresolved/context review |
| web/src/agentTools/AgentToolsPrimitives.tsx:188 | `alpha(theme.palette.primary.main, 0.13)` | accent.primary |
| web/src/agentTools/AgentToolsPrimitives.tsx:189 | `alpha(theme.palette.background.default, 0.34)` | surface.canvas |
| web/src/agentTools/AgentToolsPrimitives.tsx:349 | `alpha(theme.palette.background.default, 0.34)` | surface.canvas |
| web/src/app/AppTopBar.tsx:152 | `alpha(t.palette.primary.main, 0.38)` | accent.primary |
| web/src/app/AppTopBar.tsx:154 | `alpha(t.palette.primary.main, 0.13)` | accent.primary |
| web/src/app/AppTopBar.tsx:155 | `alpha(t.palette.primary.main, 0.08)` | shadow |
| web/src/appearanceThemes.ts:7 | `rgb(b)` | unresolved/context review |
| web/src/appearanceThemes.ts:9 | `rgb(a)` | unresolved/context review |
| web/src/appearanceThemes.ts:17 | `rgb(hex)` | unresolved/context review |
| web/src/appearanceThemes.ts:29 | `mixColor(seed, dark ? "#ffffff" : "#000000", step / 100)` | unresolved/context review |
| web/src/appearanceThemes.ts:38 | `rgba(${rgb(hex).join(", ")}, ${alpha})` | unresolved/context review |
| web/src/appearanceThemes.ts:38 | `rgb(hex)` | unresolved/context review |
| web/src/appearanceThemes.ts:46 | `mixColor(canvas, "#ffffff", 0.055)` | unresolved/context review |
| web/src/appearanceThemes.ts:48 | `readable(style.themeColor, controlSurface, dark)` | unresolved/context review |
| web/src/appearanceThemes.ts:49 | `readable(     icon.brim === style.themeColor ? icon.crown : icon.brim,     controlSurface,     dark,   )` | unresolved/context review |
| web/src/appearanceThemes.ts:58 | `mixColor(primary, "#ffffff", 0.16)` | unresolved/context review |
| web/src/appearanceThemes.ts:59 | `readable(mixColor(primary, "#000000", 0.16), controlSurface, dark)` | unresolved/context review |
| web/src/appearanceThemes.ts:59 | `mixColor(primary, "#000000", 0.16)` | unresolved/context review |
| web/src/appearanceThemes.ts:64 | `mixColor(secondary, "#ffffff", 0.16)` | unresolved/context review |
| web/src/appearanceThemes.ts:65 | `readable(         mixColor(secondary, "#000000", 0.16),         controlSurface,         dark,       )` | unresolved/context review |
| web/src/appearanceThemes.ts:66 | `mixColor(secondary, "#000000", 0.16)` | unresolved/context review |
| web/src/appearanceThemes.ts:77 | `rgba(dark ? "#ffffff" : "#000000", 0.12)` | unresolved/context review |
| web/src/appearanceThemes.ts:79 | `rgba(dark ? "#ffffff" : "#000000", dark ? 0.08 : 0.04)` | unresolved/context review |
| web/src/appearanceThemes.ts:80 | `rgba(dark ? "#ffffff" : "#000000", dark ? 0.16 : 0.08)` | unresolved/context review |
| web/src/auth/ProductLoginPage.tsx:308 | `alpha(theme.palette.text.primary, 0.08)` | text.primary |
| web/src/auth/ProductLoginPage.tsx:311 | `alpha(theme.palette.common.black, 0.035)` | unresolved/context review |
| web/src/cache/PromptCacheSections.tsx:159 | `alpha(theme.palette.text.primary, 0.025)` | text.primary |
| web/src/cmTheme.ts:51 | `alpha("#ffffff", 0.06)` | unresolved/context review |
| web/src/cmTheme.ts:52 | `alpha("#000000", 0.04)` | unresolved/context review |
| web/src/cmTheme.ts:56 | `alpha(accent, 0.3)` | accent |
| web/src/cmTheme.ts:59 | `alpha(accent, dark ? 0.16 : 0.08)` | accent |
| web/src/cmTheme.ts:60 | `alpha(accent, dark ? 0.32 : 0.18)` | editor.selection |
| web/src/cmTheme.ts:61 | `alpha(accent, 0.16)` | accent |
| web/src/cmTheme.ts:62 | `alpha(accent, 0.3)` | accent |
| web/src/cmTheme.ts:155 | `alpha(           theme.palette.primary.main,           theme.palette.mode === "dark" ? 0.3 : 0.2,         )` | accent.primary |
| web/src/cmTheme.ts:162 | `alpha(           theme.palette.primary.main,           theme.palette.mode === "dark" ? 0.24 : 0.14,         )` | accent.primary |
| web/src/composer/ComposerDesktopWorkbench.tsx:212 | `alpha(t.palette.primary.main, 0.08)` | accent.primary |
| web/src/composer/ComposerMobileCard.tsx:132 | `alpha(t.palette.background.paper, t.palette.mode === "dark" ? 0.18 : 0.34)` | surface.panel |
| web/src/composer/ComposerSessionControls.tsx:180 | `alpha(theme.palette.text.secondary, 0.38)` | text.secondary |
| web/src/composerImageSelection.tsx:145 | `alpha(             t.palette.background.paper,             t.palette.mode === "dark" ? 0.74 : 0.82,           )` | surface.panel |
| web/src/composerSheet/ComposerSheetControls.tsx:154 | `alpha(theme.palette.primary.main, 0.13)` | accent.primary |
| web/src/composerSheet/ComposerSheetControls.tsx:155 | `alpha(theme.palette.background.default, 0.34)` | surface.canvas |
| web/src/decisionShelf.ts:36 | `alpha(t.palette.text.primary, 0.05)` | text.primary |
| web/src/decisionShelf.ts:84 | `alpha(t.palette.text.primary, dark ? 0.08 : 0.05)` | text.primary |
| web/src/decisionShelf.ts:109 | `alpha(accent, dark ? 0.06 : 0.035)` | accent |
| web/src/decisionShelf.ts:121 | `alpha(accent, dark ? 0.3 : 0.2)` | accent |
| web/src/decisionShelf.ts:136 | `alpha(accent, dark ? 0.2 : 0.12)` | accent |
| web/src/decisionShelf.ts:137 | `alpha(accent, 0)` | accent |
| web/src/decisionShelf.ts:139 | `alpha(shade, dark ? 0.32 : 0.09)` | unresolved/context review |
| web/src/decisionShelf.ts:140 | `alpha(shade, 0)` | unresolved/context review |
| web/src/delegation/DelegatedInputsStrip.tsx:45 | `alpha(t.palette.warning.main, 0.06)` | status.warning.border |
| web/src/delegation/DelegatedInputsStrip.tsx:48 | `alpha(t.palette.warning.main, t.palette.mode === "dark" ? 0.14 : 0.1)` | status.warning.fg |
| web/src/desktop/ConnectionNoticeStrip.tsx:60 | `alpha(theme.palette[notice.tone].main, 0.32)` | border.subtle |
| web/src/desktop/ConnectionNoticeStrip.tsx:61 | `alpha(theme.palette[notice.tone].main, 0.1)` | unresolved/context review |
| web/src/desktop/DesktopApprovalDockView.tsx:77 | `alpha(theme.palette[tone].main, 0.45)` | border.subtle |
| web/src/desktop/DesktopApprovalDockView.tsx:78 | `alpha(theme.palette[tone].main, theme.palette.mode === "dark" ? 0.12 : 0.07)` | unresolved/context review |
| web/src/desktop/DesktopComposerToolbar.tsx:541 | `alpha(theme.palette.text.secondary, 0.42)` | text.secondary |
| web/src/desktop/DesktopEmbeddedControl.ts:48 | `alpha(theme.palette.primary.main, 0.68)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:50 | `alpha(theme.palette.primary.main, 0.5)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:54 | `alpha(         theme.palette.background.paper,         open ? (theme.palette.mode === "dark" ? 0.78 : 0.82) : 0.46,       )` | surface.panel |
| web/src/desktop/DesktopEmbeddedControl.ts:59 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:64 | `alpha(theme.palette.primary.main, 0.52)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:65 | `alpha(theme.palette.primary.main, 0.06)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:106 | `alpha(theme.palette.primary.main, 0.34)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:107 | `alpha(theme.palette.primary.main, 0.065)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:109 | `alpha(theme.palette.primary.main, 0.07)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:121 | `alpha(theme.palette.primary.main, 0.18)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:122 | `alpha(theme.palette.primary.main, 0.045)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:126 | `alpha(theme.palette.primary.main, 0.44)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:127 | `alpha(theme.palette.primary.main, 0.09)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:146 | `alpha(theme.palette.primary.main, 0.22)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:147 | `alpha(theme.palette.background.paper, 0.96)` | surface.panel |
| web/src/desktop/DesktopEmbeddedControl.ts:150 | `alpha(           theme.palette.common.white,           theme.palette.mode === "dark" ? 0.035 : 0.42,         )` | unresolved/context review |
| web/src/desktop/DesktopEmbeddedControl.ts:158 | `alpha(           theme.palette.common.black,           theme.palette.mode === "dark" ? 0.48 : 0.22,         )` | unresolved/context review |
| web/src/desktop/DesktopEmbeddedControl.ts:171 | `alpha(         theme.palette.common.black,         theme.palette.mode === "dark" ? 0.56 : 0.34,       )` | unresolved/context review |
| web/src/desktop/DesktopEmbeddedControl.ts:190 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/desktop/DesktopEmbeddedControl.ts:211 | `alpha(         theme.palette.mode === "dark"           ? theme.palette.common.white           : theme.palette.common.black,         theme.palette.mode === "dark" ? 0.035 : 0.018,       )` | unresolved/context review |
| web/src/desktop/DesktopEmbeddedControl.ts:226 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.11)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:100 | `alpha(theme.palette.primary.main, 0.28)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:101 | `alpha(theme.palette.primary.main, 0.06)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:105 | `alpha(theme.palette.primary.main, 0.16)` | shadow |
| web/src/desktop/DesktopPaneCollapse.tsx:131 | `alpha(theme.palette.background.paper, 0.24)` | surface.panel |
| web/src/desktop/DesktopPaneCollapse.tsx:138 | `alpha(theme.palette.primary.main, 0.05)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:143 | `alpha(theme.palette.primary.main, 0.5)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:188 | `alpha(theme.palette.primary.main, 0.12)` | accent.primary |
| web/src/desktop/DesktopPaneCollapse.tsx:272 | `alpha(theme.palette.primary.main, 0.5)` | shadow |
| web/src/desktop/DesktopPendingBufferEditor.tsx:230 | `alpha(t.palette.primary.main, 0.08)` | accent.primary |
| web/src/desktop/DesktopPendingListChrome.tsx:122 | `alpha(t.palette.warning.main, 0.16)` | status.warning.fg |
| web/src/desktop/DesktopPromptBufferBar.tsx:200 | `alpha(           props.kind === "queued"             ? theme.palette.warning.main             : props.kind === "scheduled"             ? theme.palette.info.main             : theme.palette.primary.main,           props.flashHint ? 0.14 : 0.06,         )` | status.warning.fg |
| web/src/desktop/DesktopPromptCompanionRail.tsx:106 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.08 : 0.04)` | accent.primary |
| web/src/desktop/DesktopPromptCompanionRail.tsx:174 | `alpha(theme.palette.action.hover, theme.palette.mode === "dark" ? 0.45 : 0.7)` | element.hover |
| web/src/desktop/DesktopPromptCompanionRail.tsx:330 | `alpha(theme.palette.common.black, theme.palette.mode === "dark" ? 0.14 : 0.015)` | unresolved/context review |
| web/src/desktop/DesktopProviderUsage.tsx:130 | `alpha(theme.palette.primary.main, 0.24)` | accent.primary |
| web/src/desktop/DesktopProviderUsage.tsx:193 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/desktop/DesktopSessionsRail.tsx:138 | `alpha(theme.palette.primary.main, 0.55)` | accent.primary |
| web/src/desktop/DesktopSessionsRail.tsx:262 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/desktop/DesktopSessionsRail.tsx:266 | `alpha(theme.palette.primary.main, 0.13)` | accent.primary |
| web/src/desktop/DesktopSessionsRail.tsx:458 | `alpha(theme.palette.primary.main, 0.5)` | shadow |
| web/src/desktop/DesktopShortcutBar.tsx:41 | `alpha(theme.palette.background.paper, 0.94)` | surface.panel |
| web/src/desktop/DesktopSidebarAction.tsx:95 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.12)` | accent.primary |
| web/src/desktop/DesktopSidebarAction.tsx:109 | `alpha(theme.palette.primary.main, active ? 0.16 : 0.07)` | accent.primary |
| web/src/desktop/DesktopSidebarAction.tsx:114 | `alpha(theme.palette.primary.main, 0.16)` | shadow |
| web/src/desktop/DesktopStatusLineView.tsx:256 | `alpha(theme.palette.background.paper, 0.56)` | surface.panel |
| web/src/desktop/DesktopStatusLineView.tsx:313 | `alpha(theme.palette.error.main, 0.12)` | status.error.fg |
| web/src/desktop/DesktopTabStrip.tsx:396 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.24 : 0.032)` | unresolved/context review |
| web/src/desktop/DesktopTabStrip.tsx:483 | `alpha(t.palette.primary.main, 0.28)` | accent.primary |
| web/src/desktop/DesktopTabStrip.tsx:495 | `alpha(t.palette.primary.main, 0.16)` | accent.primary |
| web/src/desktop/DesktopTabStrip.tsx:503 | `alpha(t.palette.primary.main, 0.2)` | accent.primary |
| web/src/desktop/DesktopTabStripMenus.tsx:73 | `alpha(t.palette.background.default, 0.92)` | surface.canvas |
| web/src/desktop/DesktopTabStripMenus.tsx:74 | `alpha(t.palette.background.paper, 0.92)` | surface.panel |
| web/src/desktop/DesktopTabStripMenus.tsx:248 | `alpha(t.palette.primary.main, 0.28)` | accent.primary |
| web/src/desktop/DesktopTabStripMenus.tsx:260 | `alpha(t.palette.primary.main, 0.16)` | accent.primary |
| web/src/desktop/DesktopTopBarSessionActions.tsx:131 | `alpha(theme.palette.info.main, 0.45)` | status.info.border |
| web/src/desktop/DesktopTopBarSessionActions.tsx:132 | `alpha(theme.palette.info.main, 0.08)` | status.info.fg |
| web/src/desktop/DesktopTopBarSessionActions.tsx:135 | `alpha(theme.palette.info.main, 0.14)` | status.info.fg |
| web/src/desktop/DesktopWorkspace.tsx:317 | `alpha(theme.palette.background.paper, 0.24)` | surface.panel |
| web/src/desktop/RunConfigControls.tsx:47 | `alpha(theme.palette.background.default, 0.42)` | surface.canvas |
| web/src/desktop/RunConfigControls.tsx:49 | `alpha(theme.palette.divider, 0.78)` | border.subtle |
| web/src/desktop/RunConfigControls.tsx:52 | `alpha(theme.palette.primary.main, 0.42)` | accent.primary |
| web/src/desktop/RunConfigControls.tsx:67 | `alpha(theme.palette.background.default, 0.48)` | surface.canvas |
| web/src/desktop/RunConfigControls.tsx:69 | `alpha(theme.palette.divider, 0.62)` | border.subtle |
| web/src/desktop/RunConfigControls.tsx:76 | `alpha(theme.palette.primary.main, 0.14)` | accent.primary |
| web/src/desktop/RunConfigControls.tsx:78 | `alpha(theme.palette.primary.main, 0.28)` | accent.primary |
| web/src/desktop/RunConfigControls.tsx:81 | `alpha(theme.palette.primary.main, 0.18)` | accent.primary |
| web/src/desktop/RunConfigControls.tsx:320 | `alpha(theme.palette.primary.main, 0.14)` | accent.primary |
| web/src/desktop/RunConfigControls.tsx:321 | `alpha(theme.palette.background.default, 0.42)` | surface.canvas |
| web/src/desktop/RunConfigurationDialogView.tsx:89 | `alpha(theme.palette.background.default, 0.32)` | surface.canvas |
| web/src/desktop/RunConfigurationDialogView.tsx:93 | `alpha(theme.palette.primary.main, 0.7)` | accent.primary |
| web/src/desktop/RunConfigurationDialogView.tsx:94 | `alpha(theme.palette.primary.main, 0.28)` | shadow |
| web/src/desktop/RunConfigurationDialogView.tsx:106 | `alpha(theme.palette.warning.main, 0.07)` | status.warning.fg |
| web/src/desktop/RunConfigurationDialogView.tsx:110 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/desktop/RunConfigurationDialogView.tsx:190 | `alpha(theme.palette.warning.main, 0.08)` | status.warning.fg |
| web/src/desktop/commands/DesktopCommandPalette.tsx:117 | `alpha(theme.palette.primary.main, 0.3)` | accent.primary |
| web/src/desktop/commands/DesktopCommandPalette.tsx:119 | `alpha(theme.palette.background.paper, 0.52)` | surface.panel |
| web/src/desktop/commands/DesktopCommandPalette.tsx:125 | `alpha(theme.palette.primary.main, 0.16)` | accent.primary |
| web/src/desktop/commands/DesktopLeaderMenu.tsx:368 | `alpha(theme.palette.background.paper, 0.96)` | surface.panel |
| web/src/desktop/commands/DesktopRecentDialog.tsx:166 | `alpha(theme.palette.primary.main, 0.3)` | accent.primary |
| web/src/desktop/commands/DesktopRecentDialog.tsx:168 | `alpha(theme.palette.background.paper, 0.52)` | surface.panel |
| web/src/desktop/commands/DesktopRecentDialog.tsx:253 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/desktop/commands/DesktopRecentDialog.tsx:255 | `alpha(theme.palette.primary.main, 0.35)` | accent.primary |
| web/src/desktop/commands/ShortcutCatalogViews.tsx:43 | `alpha(           active ? theme.palette.primary.main : theme.palette.divider,           active ? 0.34 : 0.72,         )` | border.subtle |
| web/src/desktop/commands/ShortcutCatalogViews.tsx:48 | `alpha(           active ? theme.palette.primary.main : theme.palette.background.default,           active ? 0.055 : 0.28,         )` | surface.canvas |
| web/src/desktop/commands/ShortcutCatalogViews.tsx:113 | `alpha(theme.palette.divider, 0.9)` | border.subtle |
| web/src/desktop/commands/ShortcutCatalogViews.tsx:115 | `alpha(theme.palette.background.paper, 0.52)` | surface.panel |
| web/src/desktop/desktopFocusPrimitives.ts:36 | `color-mix(in srgb, ${theme.palette.primary.main} ${String(weight)}%, ${theme.palette.background.default})` | surface.canvas |
| web/src/desktop/desktopFocusPrimitives.ts:49 | `alpha(     theme.palette.primary.main,     theme.palette.mode === "dark" ? 0.11 : 0.065,   )` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:63 | `alpha(     theme.palette.primary.main,     theme.palette.mode === "dark" ? 0.055 : 0.03,   )` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:167 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.14 : 0.022)` | unresolved/context review |
| web/src/desktop/desktopFocusPrimitives.ts:188 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.14 : 0.1)` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:196 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.12 : 0.08)` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:210 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.08 : 0.05)` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:224 | `alpha(t.palette.primary.main, currentRowFill + 0.04)` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:228 | `alpha(t.palette.primary.main, 0.105)` | accent.primary |
| web/src/desktop/desktopFocusPrimitives.ts:230 | `alpha(t.palette.primary.main, 0.09)` | border.focus |
| web/src/desktop/desktopScrollbar.ts:13 | `alpha(theme.palette.text.primary, 0.2)` | text.primary |
| web/src/desktop/desktopScrollbar.ts:22 | `alpha(theme.palette.text.primary, 0.16)` | text.primary |
| web/src/desktop/desktopScrollbar.ts:29 | `alpha(theme.palette.text.primary, 0.28)` | text.primary |
| web/src/desktop/review/DesktopReviewDocument.tsx:145 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.11)` | accent.primary |
| web/src/desktop/review/DesktopReviewNavigator.tsx:92 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.11)` | accent.primary |
| web/src/desktop/review/DesktopWorkViewTabs.tsx:75 | `alpha(theme.palette[tone].main, theme.palette.mode === "dark" ? 0.22 : 0.14)` | unresolved/context review |
| web/src/desktop/review/DesktopWorkViewTabs.tsx:146 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.18 : 0.11)` | accent.primary |
| web/src/desktop/review/ReviewAllChangesStream.tsx:193 | `alpha(theme.palette.success.main, theme.palette.mode === "dark" ? 0.14 : 0.09)` | diff.added.fg |
| web/src/desktop/review/ReviewAllChangesStream.tsx:194 | `alpha(theme.palette.error.main, theme.palette.mode === "dark" ? 0.14 : 0.09)` | status.error.fg |
| web/src/desktop/review/ReviewAllChangesStream.tsx:195 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.1 : 0.05)` | accent.primary |
| web/src/desktop/review/ReviewAllChangesStream.tsx:197 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.08)` | accent.primary |
| web/src/desktop/review/ReviewAllChangesStream.tsx:198 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.12)` | shadow |
| web/src/desktop/review/ReviewAllChangesStream.tsx:224 | `alpha(theme.palette.warning.main, theme.palette.mode === "dark" ? 0.14 : 0.08)` | status.warning.border |
| web/src/desktop/review/ReviewAllChangesStream.tsx:288 | `alpha(theme.palette.background.paper, 0.96)` | surface.panel |
| web/src/desktop/review/ReviewAllChangesStream.tsx:288 | `alpha(theme.palette.background.default, 0.96)` | surface.canvas |
| web/src/desktop/review/ReviewChangesOverview.tsx:124 | `alpha(theme.palette.action.hover, theme.palette.mode === "dark" ? 0.35 : 0.55)` | element.hover |
| web/src/desktop/review/ReviewChangesOverview.tsx:151 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.14)` | accent.primary |
| web/src/desktop/review/ReviewChangesOverview.tsx:160 | `alpha(theme.palette.text.primary, 0.08)` | text.primary |
| web/src/desktop/review/ReviewInlineCommentBar.tsx:124 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.08 : 0.04)` | accent.primary |
| web/src/desktop/review/ReviewInlineCommentBar.tsx:229 | `alpha(theme.palette.action.hover, 0.7)` | element.hover |
| web/src/desktop/review/reviewDiffDecorations.ts:56 | `alpha(theme.palette.success.main, dark ? 0.16 : 0.12)` | diff.added.bg |
| web/src/desktop/review/reviewDiffDecorations.ts:57 | `alpha(theme.palette.error.main, dark ? 0.16 : 0.1)` | diff.removed.bg |
| web/src/desktop/review/splitSideExtensions.ts:72 | `alpha(theme.palette.success.main, dark ? 0.16 : 0.12)` | diff.added.bg |
| web/src/desktop/review/splitSideExtensions.ts:73 | `alpha(theme.palette.error.main, dark ? 0.16 : 0.1)` | diff.removed.bg |
| web/src/desktop/review/splitSideExtensions.ts:75 | `alpha(theme.palette.text.primary, 0.05)` | text.primary |
| web/src/documents/DraftEditorToolbars.tsx:50 | `alpha(       t.palette.common.black,       t.palette.mode === "dark" ? 0.5 : 0.06,     )` | unresolved/context review |
| web/src/documents/DraftEditorToolbars.tsx:53 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.45 : 0.07)` | unresolved/context review |
| web/src/explore/ExplorePageList.tsx:56 | `alpha(theme.palette.background.paper, 0.78)` | surface.panel |
| web/src/explore/ExplorePageList.tsx:115 | `alpha(theme.palette.primary.main, 0.075)` | accent.primary |
| web/src/explore/ExplorePageList.tsx:123 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/explore/ExplorePageList.tsx:124 | `alpha(theme.palette.primary.main, 0.14)` | shadow |
| web/src/frostedGlass.ts:22 | `alpha(t.palette.background.default, dark ? 0.58 : 0.64)` | surface.canvas |
| web/src/frostedGlass.ts:34 | `alpha(t.palette.background.default, dark ? 0.72 : 0.78)` | surface.canvas |
| web/src/frostedGlass.ts:44 | `alpha(t.palette.background.default, dark ? 0.46 : 0.54)` | surface.canvas |
| web/src/frostedGlass.ts:47 | `alpha(t.palette.common.black, dark ? 0.5 : 0.18)` | shadow |
| web/src/frostedGlass.ts:55 | `alpha(toneMain, dark ? 0.16 : 0.2)` | unresolved/context review |
| web/src/frostedGlass.ts:57 | `alpha(t.palette.background.default, dark ? 0.34 : 0.4)` | surface.canvas |
| web/src/frostedGlass.ts:65 | `alpha(t.palette.common.black, dark ? 0.5 : 0.18)` | unresolved/context review |
| web/src/frostedGlass.ts:67 | `alpha(t.palette.common.black, dark ? 0.4 : 0.12)` | unresolved/context review |
| web/src/lineage/LineageTreeViews.tsx:120 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.22 : 0.12)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:161 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.16 : 0.12)` | text.primary |
| web/src/lineage/LineageTreeViews.tsx:172 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.16 : 0.12)` | text.primary |
| web/src/lineage/LineageTreeViews.tsx:186 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.24 : 0.14)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:270 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.09)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:272 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.13 : 0.07)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:275 | `alpha(theme.palette.primary.main, 0.38)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:281 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.14 : 0.07)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:378 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.14 : 0.08)` | accent.primary |
| web/src/lineage/LineageTreeViews.tsx:380 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.2 : 0.13)` | accent.primary |
| web/src/managedCalls/CallBadges.tsx:51 | `alpha(main, theme.palette.mode === "dark" ? 0.22 : 0.14)` | unresolved/context review |
| web/src/managedCalls/CallListViews.tsx:308 | `color-mix(in srgb, ${paper} ${dark ? 88 : 90}%, ${theme.palette.primary.main})` | accent.primary |
| web/src/managedCalls/CallListViews.tsx:310 | `color-mix(in srgb, ${paper} ${dark ? 90 : 95}%, ${theme.palette.error.main})` | status.error.fg |
| web/src/managedCalls/CallListViews.tsx:313 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/managedCalls/CallListViews.tsx:313 | `rgba(255, 255, 255, ${active ? 0.09 : 0.055})` | unresolved/context review |
| web/src/managedCalls/CallListViews.tsx:315 | `alpha(theme.palette.primary.main, 0.14)` | accent.primary |
| web/src/managedCalls/CallListViews.tsx:573 | `alpha(           theme.palette.primary.main,           theme.palette.mode === "dark" ? 0.22 : 0.12,         )` | accent.primary |
| web/src/managedCalls/CallListViews.tsx:578 | `alpha(             theme.palette.primary.main,             theme.palette.mode === "dark" ? 0.32 : 0.2,           )` | accent.primary |
| web/src/markdown/markdownStyles.ts:39 | `alpha(accent, dark ? 0.72 : 0.65)` | accent |
| web/src/markdown/markdownStyles.ts:44 | `color-mix(in srgb, ${accent} 13%, rgba(255, 255, 255, 0.04))` | accent |
| web/src/markdown/markdownStyles.ts:45 | `alpha(accent, 0.07)` | accent |
| web/src/markdown/markdownStyles.ts:46 | `alpha(dark ? theme.palette.primary.light : accent, dark ? 0.16 : 0.14)` | accent |
| web/src/markdown/markdownStyles.ts:47 | `color-mix(in srgb, ${theme.palette.text.primary} ${dark ? 82 : 76}%, ${accentSoft})` | text.primary |
| web/src/mdlive/atomic-theme.ts:76 | `color-mix(in srgb, #7c3aed 28%, #1e1e1e 72%)` | editor.selection |
| web/src/mdlive/atomic-theme.ts:120 | `color-mix(in srgb, #7c3aed 26%, transparent 74%)` | unresolved/context review |
| web/src/mdlive/atomic-theme.ts:125 | `color-mix(in srgb, #7c3aed 60%, transparent 40%)` | unresolved/context review |
| web/src/mdlive/styles/inline-preview.css:117 | `color-mix(in srgb, #7c3aed 72%, white 28%)` | border.subtle |
| web/src/mdlive/styles/inline-preview.css:129 | `color-mix(in srgb, #2d2d2d 88%, black 12%)` | surface.panel |
| web/src/mdlive/styles/inline-preview.css:131 | `color-mix(in srgb, var(--atomic-editor-accent, #7c3aed) 45%, var(--atomic-editor-border, #3d3d3d) 55%)` | accent |
| web/src/mdlive/styles/inline-preview.css:151 | `color-mix(in srgb, #2d2d2d 88%, black 12%)` | surface.panel |
| web/src/mdlive/styles/inline-preview.css:213 | `color-mix(in srgb, var(--atomic-editor-link, #818cf8) 82%, white 18%)` | link |
| web/src/mdlive/styles/inline-preview.css:243 | `color-mix(in srgb, var(--atomic-editor-link-hover, #a5b4fc) 84%, white 16%)` | link |
| web/src/mdlive/styles/inline-preview.css:421 | `color-mix(in srgb, #2d2d2d 88%, black 12%)` | surface.panel |
| web/src/mdlive/styles/inline-preview.css:671 | `color-mix(in srgb, var(--atomic-editor-accent-soft, #a78bfa) 28%, transparent 72%)` | accent |
| web/src/mdlive/styles/inline-preview.css:681 | `color-mix(in srgb, var(--atomic-editor-accent-soft, #a78bfa) 42%, transparent 58%)` | accent |
| web/src/mdlive/styles/inline-preview.css:687 | `color-mix(in srgb, var(--atomic-editor-accent-soft, #a78bfa) 28%, transparent 72%)` | accent |
| web/src/mdlive/styles/inline-preview.css:721 | `color-mix(in srgb, #8250df 16%, transparent 84%)` | unresolved/context review |
| web/src/mdlive/styles/inline-preview.css:722 | `color-mix(in srgb, #8250df 30%, transparent 70%)` | unresolved/context review |
| web/src/mdlive/styles/inline-preview.css:723 | `color-mix(in srgb, #8250df 18%, transparent 82%)` | editor.selection |
| web/src/messageBubble.ts:56 | `color-mix(in srgb, ${theme.palette.background.default} 84%, ${theme.palette.primary.main})` | surface.canvas |
| web/src/messageBubble.ts:79 | `color-mix(in srgb, ${canvas} 78%, ${primary})` | unresolved/context review |
| web/src/messageBubble.ts:83 | `alpha(primary, 0.28)` | border.subtle |
| web/src/messageBubble.ts:87 | `alpha(theme.palette.common.black, 0.34)` | shadow |
| web/src/messageBubble.ts:99 | `alpha(theme.palette.primary.main, 0.20)` | shadow |
| web/src/messageBubble.ts:112 | `alpha(theme.palette.common.black, 0.30)` | unresolved/context review |
| web/src/mobile/MobileConnectionBanner.tsx:124 | `alpha(theme.palette.info.main, opacity)` | status.info.fg |
| web/src/mobile/MobileSyncPill.tsx:136 | `alpha(theme.palette.background.paper, 0.96)` | surface.panel |
| web/src/mobile/MobileSyncPill.tsx:137 | `alpha(theme.palette[tone].main, 0.16)` | surface.panel |
| web/src/mobile/MobileSyncPill.tsx:138 | `alpha(theme.palette[tone].main, 0.16)` | unresolved/context review |
| web/src/mobile/MobileSyncPill.tsx:140 | `alpha(theme.palette[tone].main, 0.28)` | border.subtle |
| web/src/mobile/MobileSyncPill.tsx:219 | `alpha(theme.palette.warning.main, 0.08)` | status.warning.fg |
| web/src/mobile/review/CodeViewer.tsx:328 | `alpha(theme.palette.primary.main, 0.34)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:330 | `alpha(theme.palette.primary.main, 0.18)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:334 | `alpha(theme.palette.primary.main, 0.24)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:336 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:340 | `alpha(theme.palette.primary.main, 0)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:342 | `alpha(theme.palette.primary.main, 0)` | accent.primary |
| web/src/mobile/review/CodeViewer.tsx:354 | `alpha(theme.palette.primary.main, 0.18)` | accent.primary |
| web/src/mobile/review/DocumentLoadErrorView.tsx:44 | `alpha(theme.palette.error.main, 0.1)` | status.error.fg |
| web/src/mobile/review/DocumentSymbolInspector.tsx:149 | `alpha(theme.palette.primary.main, 0.12)` | accent.primary |
| web/src/mobile/review/DocumentSymbolInspector.tsx:225 | `alpha(theme.palette.primary.main, 0.08)` | accent.primary |
| web/src/mobile/review/ReviewOutline.tsx:135 | `alpha(theme.palette.warning.main, 0.24)` | status.warning.fg |
| web/src/mobile/review/ReviewOutline.tsx:360 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/mobile/review/ReviewOutline.tsx:364 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/mobile/review/ReviewOutline.tsx:368 | `alpha(theme.palette.primary.main, 0.14)` | accent.primary |
| web/src/mobile/review/ReviewOutline.tsx:376 | `alpha(theme.palette.text.secondary, 0.18)` | text.secondary |
| web/src/mobile/review/ReviewOutline.tsx:406 | `alpha(categoryColor(theme, category), 0.12)` | unresolved/context review |
| web/src/mobileComposerSurface.ts:16 | `alpha(     theme.palette.primary.main,     theme.palette.mode === "dark" ? 0.5 : 0.42,   )` | accent.primary |
| web/src/mobileComposerSurface.ts:26 | `alpha(     theme.palette.primary.main,     theme.palette.mode === "dark" ? 0.36 : 0.28,   )` | accent.primary |
| web/src/mobileComposerSurface.ts:39 | `alpha(primary, dark ? 0.18 : 0.08)` | unresolved/context review |
| web/src/mobileComposerSurface.ts:40 | `alpha(primary, dark ? 0.26 : 0.14)` | unresolved/context review |
| web/src/mobileComposerSurface.ts:41 | `alpha(theme.palette.common.black, dark ? 0.24 : 0.09)` | unresolved/context review |
| web/src/pending/OptimisticDraftRowView.tsx:72 | `alpha(t.palette.error.main, 0.06)` | status.error.fg |
| web/src/pending/OptimisticDraftRowView.tsx:74 | `alpha(t.palette.primary.main, 0.05)` | accent.primary |
| web/src/pending/OptimisticDraftRowView.tsx:76 | `alpha(t.palette.info.main, 0.06)` | status.info.fg |
| web/src/pending/PendingRowReadView.tsx:365 | `alpha(t.palette.info.main, 0.14)` | status.info.fg |
| web/src/pending/PendingRowReadView.tsx:368 | `alpha(t.palette.info.main, 0.22)` | status.info.fg |
| web/src/pending/pendingRowHelpers.ts:41 | `alpha(t.palette.primary.main, 0.05)` | accent.primary |
| web/src/pending/pendingRowHelpers.ts:52 | `alpha(t.palette.primary.main, 0.025)` | accent.primary |
| web/src/sessions/SessionListBadges.tsx:137 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/sessions/SessionListBadges.tsx:195 | `alpha(theme.palette.primary.main, 0.3)` | accent.primary |
| web/src/sessions/SessionListBadges.tsx:195 | `alpha(theme.palette.common.black, 0.35)` | unresolved/context review |
| web/src/sessions/SessionListBadges.tsx:241 | `alpha(theme.palette.common.black, theme.palette.mode === "dark" ? 0.6 : 0.5)` | unresolved/context review |
| web/src/sessions/SessionListChildRows.tsx:87 | `alpha(theme.palette.warning.main, dark ? 0.2 : 0.12)` | status.warning.fg |
| web/src/sessions/SessionListChildRows.tsx:88 | `alpha(theme.palette.warning.main, dark ? 0.45 : 0.35)` | status.warning.border |
| web/src/sessions/SessionListChildRows.tsx:93 | `alpha(theme.palette.primary.main, dark ? 0.18 : 0.1)` | accent.primary |
| web/src/sessions/SessionListChildRows.tsx:94 | `alpha(theme.palette.primary.main, dark ? 0.42 : 0.3)` | accent.primary |
| web/src/sessions/SessionListChildRows.tsx:122 | `alpha(theme.palette.warning.main, dark ? 0.28 : 0.18)` | status.warning.fg |
| web/src/sessions/SessionListChildRows.tsx:124 | `alpha(theme.palette.primary.main, dark ? 0.26 : 0.16)` | accent.primary |
| web/src/sessions/SessionListChildRows.tsx:249 | `alpha(t.palette.primary.main, CURRENT_ROW_FILL)` | accent.primary |
| web/src/sessions/SessionListChildRows.tsx:253 | `alpha(t.palette.primary.main, CURRENT_ROW_FILL + 0.04)` | accent.primary |
| web/src/sessions/SessionListChrome.tsx:32 | `alpha(theme.palette.text.primary, 0.025)` | text.primary |
| web/src/sessions/SessionListRows.tsx:412 | `alpha(t.palette.primary.main, CURRENT_ROW_FILL)` | accent.primary |
| web/src/sessions/SessionListRows.tsx:416 | `alpha(t.palette.primary.main, CURRENT_ROW_FILL + 0.04)` | accent.primary |
| web/src/sessions/SessionListRows.tsx:434 | `alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.5 : 0.18)` | unresolved/context review |
| web/src/sessions/SessionListRows.tsx:690 | `alpha(theme.palette.text.secondary, theme.palette.mode === "dark" ? 0.22 : 0.14)` | text.secondary |
| web/src/sessions/SessionListTopBar.tsx:88 | `alpha(theme.palette.primary.main, 0.1)` | accent.primary |
| web/src/sessions/SessionListTopBar.tsx:144 | `alpha(theme.palette.primary.main, 0.055)` | accent.primary |
| web/src/sessions/sessionListRowStyles.ts:101 | `alpha(t.palette.primary.main, 0.16)` | accent.primary |
| web/src/sessions/sessionListRowStyles.ts:102 | `alpha(t.palette.primary.main, 0.55)` | shadow |
| web/src/sessions/sessionListRowStyles.ts:105 | `alpha(t.palette.primary.main, 0.07)` | accent.primary |
| web/src/tasks/DesktopTasksView.tsx:79 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.2 : 0.12)` | accent.primary |
| web/src/tasks/MobileTasksSheet.tsx:29 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.2 : 0.12)` | accent.primary |
| web/src/tasks/MobileTasksSheet.tsx:49 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.24 : 0.15)` | accent.primary |
| web/src/tasks/MobileTasksSheet.tsx:119 | `alpha(theme.palette.common.black, theme.palette.mode === "dark" ? 0.28 : 0.08)` | shadow |
| web/src/tasks/MobileTasksSheet.tsx:133 | `alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.08 : 0.05)` | text.primary |
| web/src/tasks/MobileTasksSheet.tsx:271 | `alpha(theme.palette.background.paper, 0.85)` | surface.panel |
| web/src/tasks/TaskResultReader.tsx:47 | `alpha(theme.palette.error.main, 0.35)` | status.error.border |
| web/src/tasks/TaskResultReader.tsx:47 | `alpha(theme.palette.error.main, theme.palette.mode === "dark" ? 0.14 : 0.06)` | status.error.border |
| web/src/tasks/TaskResultReader.tsx:110 | `alpha(theme.palette.background.paper, theme.palette.mode === "dark" ? 0.8 : 0.86)` | scrim |
| web/src/tasks/TaskResultReader.tsx:192 | `alpha(theme.palette.warning.main, 0.45)` | status.warning.border |
| web/src/tasks/TaskResultReader.tsx:192 | `alpha(theme.palette.warning.main, theme.palette.mode === "dark" ? 0.14 : 0.08)` | status.warning.border |
| web/src/tasks/TaskRoster.tsx:183 | `alpha(theme.palette.warning.main, 0.45)` | status.warning.border |
| web/src/tasks/TaskRoster.tsx:183 | `alpha(theme.palette.error.main, 0.4)` | status.error.border |
| web/src/tasks/TaskRoster.tsx:184 | `alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.16 : 0.1)` | editor.cursor |
| web/src/tasks/TaskRoster.tsx:184 | `alpha(theme.palette.background.paper, theme.palette.mode === "dark" ? 0.52 : 0.72)` | editor.cursor |
| web/src/theme.ts:37 | `color-mix(in srgb, ${theme.palette.primary.main} ${     String(weight)   }%, ${theme.palette.background.default})` | surface.canvas |
| web/src/theme.ts:46 | `alpha(     theme.palette.primary.main,     theme.palette.mode === "dark" ? 0.075 : 0.045,   )` | accent.primary |
| web/src/theme.ts:133 | `alpha(palette.text.secondary, 0.07)` | text.secondary |
| web/src/theme.ts:134 | `alpha(palette.text.secondary, 0.16)` | text.secondary |
| web/src/thoughtSurface.ts:36 | `alpha(accent, 0.30)` | accent |
| web/src/thoughtSurface.ts:36 | `alpha(accentLight, 0.90)` | accent |
| web/src/thoughtSurface.ts:36 | `alpha(accentLight, 0.90)` | accent |
| web/src/thoughtSurface.ts:36 | `alpha(accent, 0.30)` | accent |
| web/src/thoughtSurface.ts:37 | `alpha(accent, 0.22)` | accent |
| web/src/thoughtSurface.ts:37 | `alpha(accent, 0.74)` | accent |
| web/src/thoughtSurface.ts:37 | `alpha(accent, 0.98)` | accent |
| web/src/thoughtSurface.ts:37 | `alpha(accent, 0.74)` | accent |
| web/src/thoughtSurface.ts:37 | `alpha(accent, 0.22)` | accent |
| web/src/thoughtSurface.ts:41 | `alpha(accentLight, 0.30)` | accent |
| web/src/thoughtSurface.ts:41 | `alpha(accent, 0.12)` | accent |
| web/src/thoughtSurface.ts:42 | `alpha(accent, 0.20)` | accent |
| web/src/thoughtSurface.ts:42 | `alpha(accent, 0.07)` | accent |
| web/src/thoughtSurface.ts:84 | `color-mix(in srgb, ${fill} ${dark ? 87 : 90}%, ${accent})` | accent |
| web/src/thoughtSurface.ts:87 | `alpha(accent, 0.22)` | accent |
| web/src/thoughtSurface.ts:88 | `alpha(accent, 0.12)` | accent |
| web/src/thoughtSurface.ts:90 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/thoughtSurface.ts:150 | `color-mix(in srgb, ${fill} ${dark ? 86 : 88}%, ${THOUGHT_BLUE})` | unresolved/context review |
| web/src/thoughtSurface.ts:163 | `color-mix(in srgb, ${fill} ${dark ? 91 : 94.5}%, ${THOUGHT_BLUE})` | unresolved/context review |
| web/src/thoughtSurface.ts:165 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/toolBreath.ts:28 | `color-mix(in srgb, ${fill} ${dark ? 80 : 88}%, ${theme.palette.primary.main})` | accent.primary |
| web/src/toolBreath.ts:72 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/toolBreath.ts:88 | `color-mix(in srgb, ${fill} ${dark ? 86 : 88}%, ${accent})` | accent |
| web/src/toolBreath.ts:91 | `alpha(accent, dark ? 0.24 : 0.14)` | accent |
| web/src/toolBreath.ts:92 | `alpha(accent, 0.09)` | accent |
| web/src/toolBreath.ts:112 | `color-mix(in srgb, ${fill} ${dark ? 88 : 94.5}%, ${tone})` | unresolved/context review |
| web/src/toolBreath.ts:113 | `alpha(tone, dark ? 0.12 : 0.065)` | surface.panel |
| web/src/toolBreath.ts:116 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/toolBreath.ts:116 | `alpha(tone, 0.14)` | unresolved/context review |
| web/src/toolBreath.ts:127 | `color-mix(in srgb, ${fill} ${dark ? 89 : 94.5}%, ${tone})` | unresolved/context review |
| web/src/toolBreath.ts:128 | `alpha(tone, dark ? 0.12 : 0.07)` | surface.panel |
| web/src/toolBreath.ts:131 | `alpha(theme.palette.common.black, 0.28)` | unresolved/context review |
| web/src/toolBreath.ts:131 | `alpha(tone, 0.14)` | unresolved/context review |
| web/src/toolBreath.ts:148 | `color-mix(in srgb, ${fill} ${dark ? 93 : 95}%, ${accent})` | accent |
| web/src/tools/Collapsible.tsx:44 | `alpha(theme.palette.background.default, 0.88)` | surface.canvas |
| web/src/tools/Collapsible.tsx:118 | `alpha(theme.palette.primary.main, 0.035)` | accent.primary |
| web/src/tools/Collapsible.tsx:172 | `alpha(paper, 0)` | surface.panel |
| web/src/tools/Collapsible.tsx:172 | `alpha(paper, 0.92)` | surface.panel |
| web/src/tools/ToolDetailsPanels.tsx:161 | `alpha(theme.palette.background.default, 0.52)` | surface.canvas |
| web/src/transcript/DelegatedInputRows.tsx:179 | `alpha(t.palette[accent].main, t.palette.mode === "dark" ? 0.45 : 0.35)` | accent |
| web/src/transcript/DelegatedInputRows.tsx:180 | `alpha(t.palette[accent].main, t.palette.mode === "dark" ? 0.1 : 0.05)` | accent |
| web/src/transcript/DelegatedInputRows.tsx:188 | `alpha(t.palette[accent].main, 0.28)` | accent |
| web/src/transcript/DelegatedInputRows.tsx:189 | `alpha(t.palette[accent].main, t.palette.mode === "dark" ? 0.1 : 0.05)` | accent |
| web/src/transcript/TranscriptEmptyViews.tsx:219 | `alpha(theme.palette.primary.main, 0.05)` | accent.primary |
| web/src/transcript/TranscriptEmptyViews.tsx:231 | `alpha(theme.palette.text.secondary, mine ? 0.08 : 0.12)` | text.secondary |
| web/src/transcript/TranscriptEmptyViews.tsx:678 | `alpha(theme.palette.primary.main, 0.045)` | accent.primary |
| web/src/ui/primitives/Notice.tsx:37 | `color-mix(in srgb, ${tokens.surface.panel} ${urgent ? 90 : 94}%, ${palette.solid})` | surface.panel |
| web/src/ui/primitives/Notice.tsx:52 | `color-mix(in srgb, ${tokens.border.subtle} 60%, ${palette.solid})` | border.subtle |
| web/src/ui/tokens/designTokens.ts:209 | `rgba(${String(rgb[0])}, ${String(rgb[1])}, ${String(rgb[2])}, ${String(alphaValue)})` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:233 | `mixHex(canvas, "#ffffff", 0.028)` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:233 | `mixHex(canvas, "#000000", 0.024)` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:234 | `mixHex(canvas, "#ffffff", 0.052)` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:235 | `mixHex(canvas, "#ffffff", 0.088)` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:239 | `color-mix(in srgb, ${seed.primary} ${String(focusWeight)}%, ${canvas})` | border.focus |
| web/src/ui/tokens/designTokens.ts:240 | `color-mix(in srgb, ${seed.primary} ${String(focusItemWeight)}%, ${canvas})` | border.focus |
| web/src/ui/tokens/designTokens.ts:250 | `rgbaHex(solid, dark ? 0.14 : 0.1, "transparent")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:251 | `rgbaHex(solid, dark ? 0.3 : 0.28, solid)` | border.subtle |
| web/src/ui/tokens/designTokens.ts:264 | `rgbaHex(seed.primary, dark ? 0.16 : 0.1, "rgba(128,128,128,0.12)")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:282 | `rgbaHex(seed.primary, dark ? 0.15 : 0.09, "transparent")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:283 | `rgbaHex(seed.primary, dark ? 0.36 : 0.28, seed.primary)` | border.subtle |
| web/src/ui/tokens/designTokens.ts:284 | `rgbaHex(seed.primary, dark ? 0.065 : 0.04, "transparent")` | border.focus |
| web/src/ui/tokens/designTokens.ts:285 | `rgbaHex(seed.primary, dark ? 0.12 : 0.07, "transparent")` | border.focus |
| web/src/ui/tokens/designTokens.ts:298 | `rgbaHex(seed.primary, dark ? 0.15 : 0.095, "transparent")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:299 | `rgbaHex(seed.primary, dark ? 0.34 : 0.28, seed.primary)` | border.subtle |
| web/src/ui/tokens/designTokens.ts:303 | `makeTone(infoSolid, "#93c5fd", "#1d4ed8")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:304 | `makeTone(successSolid, "#6ee7b7", "#15803d")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:305 | `makeTone(warningSolid, "#fcd34d", "#b45309")` | unresolved/context review |
| web/src/ui/tokens/designTokens.ts:306 | `makeTone(errorSolid, "#fca5a5", "#b91c1c")` | unresolved/context review |
| web/src/ui/workbench/Decision.tsx:87 | `color-mix(in srgb, ${warn.solid} ${tokens.mode === "dark" ? "5%" : "4%"}, ${tokens.surface.elevated})` | surface.elevated |
| web/src/ui/workbench/PaneSplitter.tsx:51 | `color-mix(in srgb, ${tokens.surface.elevated} 95%, transparent)` | surface.elevated |
| web/src/ui/workbench/TabStrip.tsx:143 | `color-mix(in srgb, ${tokens.accent.main} 12%, ${tokens.surface.elevated})` | surface.elevated |
| web/src/ui/workbench/TabStrip.tsx:144 | `color-mix(in srgb, ${tokens.accent.main} 8%, ${tokens.surface.elevated})` | surface.elevated |
| web/src/usage/UsageLogsView.tsx:203 | `alpha(theme.palette.text.primary, 0.035)` | text.primary |
| web/src/widgets/WidgetInputs.tsx:203 | `alpha(t.palette.primary.main, 0.55)` | accent.primary |
| web/src/widgets/WidgetInputs.tsx:205 | `alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.18 : 0.08)` | accent.primary |
| web/src/widgets/WidgetInputs.tsx:206 | `alpha(t.palette.background.paper, 0.6)` | surface.panel |
| web/src/widgets/WidgetInputs.tsx:209 | `alpha(t.palette.primary.main, 0.4)` | accent.primary |

## Near duplicates

Opaque hex RGB values only, normalized to RGB. CIE76 ΔE ≤ 2 under D65; close values need not have the same semantic role. Alpha, named and functional representations are not compared.

| Colour A | Colour B | ΔE |
|---|---|---:|
| #0c0c10 | #0e0e13 | 1.07 |
| #0c0c10 | #101014 | 1.44 |
| #0e0e13 | #101014 | 0.80 |
| #101014 | #141418 | 1.71 |
| #10121C | #11121D | 0.90 |
| #10121C | #12101A | 1.64 |
| #10121C | #12101B | 1.66 |
| #101E35 | #111C32 | 1.31 |
| #11121D | #12101A | 1.69 |
| #11121D | #12101B | 1.30 |
| #111C32 | #121E32 | 1.92 |
| #111E32 | #121E32 | 0.31 |
| #12101A | #12101B | 0.78 |
| #12101A | #141019 | 1.16 |
| #12101B | #141019 | 1.76 |
| #12101B | #14101D | 1.84 |
| #12101B | #15111d | 1.56 |
| #14101D | #15111d | 0.69 |
| #14101D | #171220 | 1.74 |
| #142C46 | #172B46 | 1.44 |
| #151024 | #171226 | 1.01 |
| #15111d | #17101B | 1.61 |
| #15111d | #171220 | 1.98 |
| #181820 | #1b1921 | 1.18 |
| #181820 | #1C1B23 | 1.68 |
| #18253E | #18263D | 1.63 |
| #1b1625 | #1d1828 | 1.23 |
| #1b1921 | #1C1B23 | 1.02 |
| #1d1828 | #1f1a2c | 1.73 |
| #202027 | #202126 | 1.58 |
| #20202b | #24212c | 1.56 |
| #20202b | #24222C | 1.62 |
| #202631 | #232831 | 1.77 |
| #231E29 | #24212c | 1.57 |
| #24212c | #24222C | 0.94 |
| #24222C | #25242C | 1.74 |
| #24222C | #29252f | 1.88 |
| #25242C | #28232B | 1.88 |
| #252631 | #292834 | 1.62 |
| #254CCA | #284FCC | 1.49 |
| #28232B | #29252f | 1.72 |
| #292834 | #292A38 | 1.75 |
| #30203f | #30213F | 0.87 |
| #302622 | #322923 | 1.87 |
| #302744 | #342844 | 1.60 |
| #345B8D | #385F91 | 1.64 |
| #383a42 | #3a3a44 | 1.62 |
| #399854 | #3a964f | 1.92 |
| #464754 | #494954 | 1.62 |
| #503873 | #543C76 | 1.85 |
| #75C7FF | #7BC9FF | 1.51 |
| #87603E | #8A603F | 1.48 |
| #a4a4b2 | #a6a6b4 | 0.75 |
| #BBD8FB | #BDD9FF | 1.72 |
| #BBD8FB | #bfdbfe | 1.17 |
| #BDD9FF | #bfdbfe | 1.74 |
| #C9D6FF | #CBD8FF | 1.27 |
| #cbd5e1 | #CDD5E3 | 1.30 |
| #cbd5e1 | #D1D8E5 | 1.77 |
| #CDD5E3 | #D1D8E5 | 1.28 |
| #CFC3F5 | #D3C6F8 | 1.20 |
| #D3DEFA | #D5DFFA | 0.73 |
| #D8C0FF | #DCC2FF | 1.52 |
| #D8C9EE | #DBCBF0 | 0.86 |
| #dcddde | #ddd | 0.63 |
| #dcddde | #e0e0e0 | 1.28 |
| #ddd | #e0e0e0 | 1.06 |
| #DEE4ED | #DEE6F0 | 1.03 |
| #DEE4ED | #E2E9F0 | 1.98 |
| #DEE6F0 | #DFE9F4 | 1.25 |
| #DEE6F0 | #E2E9F0 | 1.91 |
| #E2E9F0 | #E7EDF4 | 1.52 |
| #E3DCD6 | #E5E1DA | 1.94 |
| #E4DFEB | #E9E1EF | 1.78 |
| #E5E1DA | #e8e4dc | 1.15 |
| #E5E1DA | #E8E4DF | 1.52 |
| #E5E1DA | #E9E5DF | 1.53 |
| #E5EDFA | #e8edf7 | 1.83 |
| #E7A655 | #E9AA56 | 1.95 |
| #E7DCEB | #E9E1EF | 1.93 |
| #E7EDF4 | #e8edf7 | 1.60 |
| #E7EDF4 | #eaeef2 | 1.73 |
| #E7EDF4 | #EAF1F9 | 1.48 |
| #E7EDF4 | #eef1f7 | 1.96 |
| #e8e4dc | #E8E4DF | 1.55 |
| #e8e4dc | #E9E5DF | 1.11 |
| #E8E4DF | #E9E5DF | 0.61 |
| #e8edf7 | #EAF1F9 | 1.74 |
| #e8edf7 | #EBF2FC | 1.74 |
| #E9DDC7 | #E9DFC9 | 0.94 |
| #E9DDC7 | #EBDCC5 | 1.29 |
| #E9DDC7 | #EEDFC8 | 1.55 |
| #E9E1EF | #EAE3F2 | 0.90 |
| #eaeef2 | #eef1f7 | 1.60 |
| #EAF1F9 | #EBF2FC | 1.10 |
| #EAF1F9 | #eef1f7 | 1.71 |
| #EAF3FF | #EBF2FC | 1.23 |
| #EBC7A3 | #EDC5A2 | 1.72 |
| #EBDCC5 | #EEDFC8 | 1.06 |
| #ede9fe | #EFEAFF | 0.55 |
| #ede9fe | #f1e8fc | 1.80 |
| #EEDFC8 | #F4E2C9 | 1.98 |
| #EEDFC8 | #F4E3CB | 1.79 |
| #eef1f7 | #f2f5fa | 1.46 |
| #eef1f7 | #F3F5FA | 1.57 |
| #EFE2FF | #F0E3FF | 0.62 |
| #EFE3F9 | #F1E7FF | 1.78 |
| #EFE3F9 | #F3E6FF | 1.97 |
| #EFEAFF | #F0EDFF | 1.91 |
| #EFEAFF | #f1e8fc | 1.53 |
| #F0DDE5 | #F0DFE7 | 0.92 |
| #F0E3FF | #F3E6FF | 1.85 |
| #F0E4D2 | #F5E7D5 | 1.42 |
| #f0ecf8 | #f0edf6 | 1.60 |
| #f0ecf8 | #f3f1fb | 2.00 |
| #f0ecf8 | #f4ecf7 | 1.51 |
| #f0ecf8 | #F5EEFC | 1.76 |
| #f0edf6 | #f3f1fb | 1.48 |
| #F0EDFF | #F3EEFF | 0.98 |
| #F1E5CF | #F7E7D0 | 1.88 |
| #F1E7FF | #F3E6FF | 1.18 |
| #F1EDE6 | #F5EEE5 | 1.58 |
| #F1EDE6 | #F5F0E7 | 1.52 |
| #F2DDD0 | #F4DECF | 1.17 |
| #F2E8DD | #F4E9DC | 1.16 |
| #F2E8DD | #F5EDE2 | 1.76 |
| #f2f5fa | #F3F5FA | 0.35 |
| #f2f5fa | #f5f5f8 | 1.46 |
| #f2f5fa | #f6f4fa | 1.82 |
| #f2f5fa | #f6f8fa | 1.88 |
| #F3D9E7 | #F5DCEC | 1.50 |
| #F3EEFF | #F5EEFC | 1.68 |
| #F3EEFF | #f6f1ff | 1.83 |
| #f3f1fb | #f6f2ff | 1.79 |
| #F3F5FA | #f5f5f8 | 1.23 |
| #F3F5FA | #f6f4fa | 1.49 |
| #F3F5FA | #f6f8fa | 1.82 |
| #F4D4AA | #F4D5AE | 1.68 |
| #F4DECF | #F6DCCB | 1.95 |
| #F4DECF | #FAE1D0 | 1.99 |
| #F4E2C9 | #F4E3CB | 0.73 |
| #F4E2C9 | #F6E3CA | 0.57 |
| #F4E2C9 | #F8E7CE | 1.73 |
| #F4E3CB | #F6E3CA | 0.95 |
| #F4E3CB | #F7E7D0 | 1.52 |
| #F4E3CB | #F8E7CE | 1.46 |
| #F4E9DC | #F5EDE2 | 1.96 |
| #f4ecf7 | #F5EEFC | 1.72 |
| #F5B7CC | #F9BBD2 | 1.81 |
| #F5EDE2 | #F5EEE5 | 1.14 |
| #F5EDE2 | #F5F0E7 | 1.74 |
| #F5EEE5 | #F5F0E7 | 0.91 |
| #F5EEFC | #f6f1ff | 1.14 |
| #F5EEFC | #f6f2ff | 1.64 |
| #f5f5f8 | #f6f4fa | 1.70 |
| #f5f5f8 | #f6f8fa | 1.23 |
| #f5f5f8 | #faf9fc | 1.50 |
| #F6DCCB | #F7DCCA | 0.66 |
| #F6DCCB | #FAE1D0 | 1.73 |
| #F6E3CA | #F8E7CE | 1.47 |
| #F6ECD9 | #F9EDDD | 1.79 |
| #f6f1ff | #f6f2ff | 0.67 |
| #f6f8fa | #f7fdff | 2.00 |
| #f6f8fa | #faf9fc | 1.31 |
| #f6f8fa | #fafafa | 1.46 |
| #F7DCCA | #FAE1D0 | 1.90 |
| #F7E7D0 | #F8E7CE | 1.11 |
| #F8A16B | #FAA36D | 0.73 |
| #F9917A | #FF967E | 1.94 |
| #F9EDDD | #FFF0DF | 1.75 |
| #faf9fc | #fafafa | 1.58 |
| #fafafa | #fff | 1.73 |
| #FBE3C1 | #FBE5C1 | 1.33 |
| #FF725E | #FF735E | 0.54 |
| #FF7655 | #FF7752 | 1.87 |
| #FFA943 | #FFAB42 | 1.46 |
| #FFAF38 | #FFB13B | 1.24 |
| #FFCB6A | #ffcb6b | 0.46 |
| #ffcb6b | #FFCD70 | 1.94 |
| #FFCF53 | #FFD055 | 0.74 |
| #FFD5AE | #FFD6B2 | 1.68 |
| #FFDEC0 | #FFDFBE | 1.55 |
| #FFDFBE | #FFE1BE | 1.32 |
| #FFE0BA | #FFE1BE | 1.66 |
| #FFE1CB | #FFE1CC | 0.51 |
| #FFE1D4 | #FFE3D6 | 0.94 |
| #FFE1D4 | #FFE5D8 | 1.89 |
| #FFE3D6 | #FFE5D8 | 0.94 |
| #FFF0CC | #FFF1CE | 0.72 |
| #FFF0D3 | #FFF1D5 | 0.72 |
| #FFF0DC | #FFF0DF | 1.53 |
| #FFF0DC | #FFF2DD | 1.03 |
| #FFF0DC | #FFF3DF | 1.39 |
| #FFF0DF | #FFF3DF | 2.00 |
| #FFF2DD | #FFF3DF | 0.71 |
| #FFF2DD | #FFF4DE | 1.03 |
| #FFF2DD | #FFF5DE | 1.66 |
| #FFF3DF | #FFF4DE | 1.09 |
| #FFF3DF | #FFF5DE | 1.73 |
| #FFF3E5 | #FFF4E9 | 1.62 |
| #FFF3E5 | #FFF5E6 | 1.02 |
| #FFF4DE | #FFF5DE | 0.66 |
| #FFF4E9 | #FFF8ED | 1.82 |
| #FFF5E6 | #FFF8E9 | 1.37 |

## Static contrast risks

Conservative same-line foreground/background hex pairs only (opaque). WCAG relative luminance ratio; below 3 fails large/UI, below 4.5 fails normal text. Adjacent values, inheritance, compositing and dynamic themes are not evaluated; absence of a warning is not evidence of compliance.

| Location | Foreground | Background | Ratio | Risk |
|---|---|---|---:|---|
