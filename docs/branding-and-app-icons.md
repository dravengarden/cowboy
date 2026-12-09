# Matrix brand and app icons

The official Matrix logo is the **Matrix Mini-Console** (`matrix-console`): a
matte graphite display chassis with a machined silver bevel rim, a subtle
emerald power indicator LED, and three staggered white-tipped emerald digital
rain columns recessed behind dark glass.

Multi-logo icon switching in Settings is retired for now so every platform
ships one unified brand mark, while UI color themes are owned independently by
the semantic theme engine (`docs/design/color-system.md`).

## Surfaces and installation

- **Website header/footer and README** use transparent vector marks
  (`site/assets/matrix-wordmark.svg` and `site/assets/matrix-readme-mark.svg`)
  with a soft drop shadow and subtle dark outer hairline so the silver bevel
  reads crisply on both light and dark pages.
- **Browser tabs** use an optically bolded 1:1 square vector favicon
  (`web/public/matrix-favicon-v1.svg`, `site/assets/matrix-tab-icon.svg`) with
  an explicit 16/32/48px multi-frame ICO fallback (`matrix-favicon-v1.ico`).
- **PWA and web notifications** use versioned `/matrix-app-icon-{180,192,512}-v1.png`
  and padded maskable `/matrix-app-icon-maskable-512-v1.png` assets on a deep
  matte `#0E1215` tile (`manifest.webmanifest` keeps `id: "/"` and `scope: "/"`).
  Compatibility aliases (`apple-touch-icon.png`, `favicon.ico`, `favicon.svg`,
  and legacy `cowboy-app-icon-*-v10.png`) carry the same current artwork so
  existing bookmarks upgrade cleanly.
- **Native shells (iOS, macOS, Android, Tauri)** ship the same canonical icon
  from `AppIcon.appiconset`, `apps/native-shell/tauri/icons/`,
  `apps/macos-installer/Resources/Cowboy.icns`, and
  `apps/native-shell/loader/cowboy-icon.png`. Alternate Curlseal icon sets are
  no longer bundled in the Apple asset catalog.

## Reproducible assets

`assets/brand/matrix-console-mark.svg` is the canonical pure-vector master, and
`tools/build-matrix-icons.py` (invoked by `tools/build-brand-icons.py`) exports
every web, native shell, loader, README, and website asset deterministically
with no external image generation.

Run from the repository root in the pinned shell, with ImageMagick on `PATH`:

```sh
nix develop -c python3 tools/build-matrix-icons.py
```
