"""Export Matrix's approved Mini-Console brand mark across web, native shells, README, and website.

Run from repository root:
    nix develop -c python3 tools/build-matrix-icons.py

All raster icons, favicons, ICNS/ICO bundles, and vector marks derive from one
deterministic pure-SVG master so every platform stays bit-reproducible.
"""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "web/public"
SITE_ASSETS = ROOT / "site/assets"
TILE_BG = "#0E1215"
MANIFEST_BG = "#0E1211"


def render_svg_source(variant: str = "tile", id_prefix: str = "matrix-mark") -> str:
    """Build deterministic vector SVG for the approved Matrix Mini-Console mark.

    Variants:
      - "tile":     1024x1024 opaque dark-carbon app icon tile
      - "maskable": 1024x1024 opaque tile with chassis scaled inside Android's 80% safe zone
      - "wordmark": tightly framed transparent console for inline website navbar/footer
      - "readme":   tightly framed transparent console for GitHub README (light & dark safe)
      - "tab":      square 1:1 optically bolded vector favicon crisp at 16px and 32px
    """
    p = id_prefix
    if variant in ("tile", "maskable"):
        viewbox = "0 0 1024 1024"
        attrs = 'width="1024" height="1024"'
    elif variant == "wordmark":
        viewbox = "124 166 776 704"
        attrs = 'width="776" height="704" class="brand-icon" focusable="false" aria-hidden="true"'
    elif variant == "readme":
        viewbox = "124 166 776 704"
        attrs = 'width="776" height="704"'
    elif variant == "tab":
        viewbox = "140 140 744 744"
        attrs = 'width="512" height="512"'
    else:
        raise ValueError(f"unknown variant: {variant}")

    if variant == "tab":
        cols = [
            (336, 300, 74, 390, 62, 468, 68, 552, 82),
            (482, 396, 72, 484, 62, 562, 68, 646, 82),
            (628, 344, 70, 430, 62, 508, 62, 586, 82),
        ]
        col_w = 60
        col_r = 16
    else:
        cols = [
            (361, 308, 70, 390, 56, 462, 64, 540, 72),
            (490, 412, 68, 494, 56, 566, 64, 644, 72),
            (619, 356, 66, 436, 56, 508, 48, 568, 72),
        ]
        col_w = 44
        col_r = 10

    defs = [
        f'<linearGradient id="{p}-rim" x1="0" y1="196" x2="0" y2="828" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#C6CBCF"/>'
        '<stop offset="0.12" stop-color="#8D939A"/>'
        '<stop offset="0.52" stop-color="#7E848B"/>'
        '<stop offset="0.88" stop-color="#6B7178"/>'
        '<stop offset="1" stop-color="#8A9097"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-bezel" x1="0" y1="204" x2="0" y2="820" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#484C52"/>'
        '<stop offset="0.10" stop-color="#3B3F45"/>'
        '<stop offset="0.50" stop-color="#2E3237"/>'
        '<stop offset="0.92" stop-color="#23262B"/>'
        '<stop offset="1" stop-color="#282C31"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-recess" x1="0" y1="238" x2="0" y2="784" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#191D21"/>'
        '<stop offset="0.88" stop-color="#1D2126"/>'
        '<stop offset="0.96" stop-color="#3E4249"/>'
        '<stop offset="1" stop-color="#4B4F56"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-screen" x1="0" y1="258" x2="0" y2="768" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#292E32"/>'
        '<stop offset="0.18" stop-color="#202529"/>'
        '<stop offset="0.55" stop-color="#171B1F"/>'
        '<stop offset="1" stop-color="#12161A"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-tail" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#245C45" stop-opacity="0.60"/>'
        '<stop offset="0.48" stop-color="#2A7E5A" stop-opacity="0.90"/>'
        '<stop offset="1" stop-color="#309F6E" stop-opacity="1"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-mid" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#24BA6C"/>'
        '<stop offset="1" stop-color="#2CC677"/>'
        "</linearGradient>",
        f'<linearGradient id="{p}-mint" x1="0" y1="0" x2="0" y2="1">'
        '<stop offset="0" stop-color="#48DD9D"/>'
        '<stop offset="1" stop-color="#5EE5AC"/>'
        "</linearGradient>",
    ]

    if variant != "tab":
        defs.append(
            f'<radialGradient id="{p}-led-glow" cx="778" cy="798" r="22" gradientUnits="userSpaceOnUse">'
            '<stop offset="0" stop-color="#5CF5A2" stop-opacity="0.68"/>'
            '<stop offset="0.45" stop-color="#2AD87E" stop-opacity="0.22"/>'
            '<stop offset="1" stop-color="#2AD87E" stop-opacity="0"/>'
            "</radialGradient>"
        )
        shadow_opacity = "0.62" if variant in ("tile", "maskable") else "0.26"
        defs.append(
            f'<filter id="{p}-shadow" x="100" y="150" width="824" height="740" filterUnits="userSpaceOnUse">'
            f'<feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#05080A" flood-opacity="{shadow_opacity}"/>'
            "</filter>"
        )
        defs.append(
            f'<filter id="{p}-glow" x="280" y="260" width="464" height="510" filterUnits="userSpaceOnUse">'
            '<feGaussianBlur stdDeviation="15"/>'
            "</filter>"
        )
        defs.append(
            f'<filter id="{p}-soft" x="290" y="270" width="444" height="490" filterUnits="userSpaceOnUse">'
            '<feGaussianBlur stdDeviation="6.5"/>'
            "</filter>"
        )

    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{viewbox}" {attrs}>']
    parts.append("<defs>" + "".join(defs) + "</defs>")

    if variant in ("tile", "maskable"):
        parts.append(f'<rect width="1024" height="1024" fill="{TILE_BG}"/>')

    if variant == "maskable":
        parts.append('<g transform="translate(512 512) scale(0.88) translate(-512 -512)">')

    shadow_attr = f' filter="url(#{p}-shadow)"' if variant != "tab" else ""
    parts.append(f'<g class="matrix-chassis"{shadow_attr}>')
    if variant not in ("tile", "maskable"):
        outer_op = "0.75" if variant == "tab" else "0.52"
        outer_pad = 6 if variant == "tab" else 3
        parts.append(
            f'<rect x="{158 - outer_pad}" y="{196 - outer_pad}" '
            f'width="{708 + 2 * outer_pad}" height="{632 + 2 * outer_pad}" '
            f'rx="{60 + outer_pad}" fill="#14181C" fill-opacity="{outer_op}"/>'
        )
    parts.append(f'<rect x="158" y="196" width="708" height="632" rx="60" fill="url(#{p}-rim)"/>')
    parts.append('<rect x="165" y="203" width="694" height="618" rx="54" fill="#181C20"/>')
    parts.append(f'<rect x="168" y="206" width="688" height="612" rx="51" fill="url(#{p}-bezel)"/>')
    parts.append(
        '<rect x="169" y="207" width="686" height="610" rx="50" '
        'fill="none" stroke="#626870" stroke-opacity="0.28" stroke-width="2"/>'
    )
    parts.append(f'<rect x="198" y="238" width="628" height="546" rx="34" fill="url(#{p}-recess)"/>')
    parts.append('<rect x="210" y="252" width="604" height="520" rx="26" fill="#0C1013"/>')
    parts.append(f'<rect x="214" y="258" width="596" height="510" rx="23" fill="url(#{p}-screen)"/>')
    parts.append(
        '<path d="M238 259 H786" stroke="#666E74" stroke-opacity="0.46" '
        'stroke-width="2.5" stroke-linecap="round"/>'
    )
    parts.append("</g>")

    if variant != "tab":
        parts.append(f'<g class="matrix-rain-glow" filter="url(#{p}-glow)" opacity="0.54">')
        for x, _y1, _h1, y2, h2, y3, h3, y4, h4 in cols:
            parts.append(f'<rect x="{x}" y="{y2}" width="{col_w}" height="{h2}" rx="{col_r}" fill="#22C573" opacity="0.34"/>')
            parts.append(f'<rect x="{x}" y="{y3}" width="{col_w}" height="{h3}" rx="{col_r}" fill="#48E4A2" opacity="0.54"/>')
            parts.append(
                f'<rect x="{x - 2}" y="{y4 - 2}" width="{col_w + 4}" height="{h4 + 4}" '
                f'rx="{col_r + 2}" fill="#6BF4BD" opacity="0.96"/>'
            )
        parts.append("</g>")
        parts.append(f'<g class="matrix-rain-halo" filter="url(#{p}-soft)" opacity="0.44">')
        for x, _y1, _h1, _y2, _h2, _y3, _h3, y4, h4 in cols:
            parts.append(f'<rect x="{x}" y="{y4}" width="{col_w}" height="{h4}" rx="{col_r}" fill="#B9FFE2"/>')
        parts.append("</g>")

    parts.append('<g class="matrix-rain">')
    for x, y1, h1, y2, h2, y3, h3, y4, h4 in cols:
        parts.append(f'<rect x="{x}" y="{y1}" width="{col_w}" height="{h1}" rx="{col_r}" fill="url(#{p}-tail)"/>')
        parts.append(f'<rect x="{x}" y="{y2}" width="{col_w}" height="{h2}" rx="{col_r}" fill="url(#{p}-mid)"/>')
        parts.append(f'<rect x="{x}" y="{y3}" width="{col_w}" height="{h3}" rx="{col_r}" fill="url(#{p}-mint)"/>')
        parts.append(f'<rect x="{x}" y="{y4}" width="{col_w}" height="{h4}" rx="{col_r}" fill="#FFFFFF"/>')
    parts.append("</g>")

    parts.append('<g class="matrix-led">')
    if variant != "tab":
        parts.append(f'<circle cx="778" cy="798" r="22" fill="url(#{p}-led-glow)"/>')
    led_outer_r = "9" if variant == "tab" else "6"
    led_inner_r = "4" if variant == "tab" else "3"
    parts.append(f'<circle cx="778" cy="798" r="{led_outer_r}" fill="#43EB93"/>')
    parts.append(f'<circle cx="778" cy="798" r="{led_inner_r}" fill="#C9FFE2"/>')
    parts.append("</g>")

    if variant == "maskable":
        parts.append("</g>")

    parts.append("</svg>\n")
    return "".join(parts)


def magick(*args: object) -> None:
    subprocess.run(["magick", *map(str, args)], check=True)


def render_png(source_svg: Path, destination: Path, size: int, *, rgba: bool = False) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    fmt = "PNG32:" if rgba else "PNG24:"
    magick(
        "-background",
        "none",
        source_svg,
        "-resize",
        f"{size}x{size}",
        "-strip",
        "-define",
        "png:exclude-chunk=date,time",
        fmt + str(destination),
    )


def render_ico(tab_svg: Path, destination: Path, png_targets: dict[int, Path] | None = None) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        frames: list[Path] = []
        for size in (16, 32, 48):
            frame = tmp_dir / f"tab-{size}.png"
            render_png(tab_svg, frame, size, rgba=True)
            frames.append(frame)
            if png_targets and size in png_targets:
                png_targets[size].parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(frame, png_targets[size])
        magick(*frames, destination)


def png_width(path: Path) -> int:
    return struct.unpack(">I", path.read_bytes()[16:20])[0]


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def main() -> None:
    master_svg = ROOT / "assets/brand/matrix-console-mark.svg"
    master_svg.parent.mkdir(parents=True, exist_ok=True)
    master_svg.write_text(render_svg_source("tile", "matrix-tile"))

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        maskable_svg = tmp_dir / "matrix-maskable.svg"
        maskable_svg.write_text(render_svg_source("maskable", "matrix-maskable"))

        # 1. Website & GitHub README SVG marks
        wordmark_svg = SITE_ASSETS / "matrix-wordmark.svg"
        wordmark_svg.write_text(render_svg_source("wordmark", "matrix-mark"))

        readme_svg = SITE_ASSETS / "matrix-readme-mark.svg"
        readme_svg.write_text(render_svg_source("readme", "matrix-readme"))

        tab_svg = SITE_ASSETS / "matrix-tab-icon.svg"
        tab_svg.write_text(render_svg_source("tab", "matrix-tab"))

        # 2. Canonical brand PNGs
        render_png(master_svg, ROOT / "assets/brand/cowboy-logo.png", 1024)
        render_png(master_svg, SITE_ASSETS / "matrix-brand-icon-512.png", 512)
        shutil.copyfile(
            SITE_ASSETS / "matrix-brand-icon-512.png",
            SITE_ASSETS / "cowboy-brand-icon-v10.png",
        )

        # 3. Web public canonical Matrix icons + versioned favicons
        for size in (180, 192, 512):
            render_png(master_svg, PUBLIC / f"matrix-app-icon-{size}-v1.png", size)
        render_png(maskable_svg, PUBLIC / "matrix-app-icon-maskable-512-v1.png", 512)

        shutil.copyfile(tab_svg, PUBLIC / "matrix-favicon-v1.svg")
        render_ico(
            tab_svg,
            PUBLIC / "matrix-favicon-v1.ico",
            {
                16: SITE_ASSETS / "matrix-tab-icon-16.png",
                32: SITE_ASSETS / "matrix-tab-icon-32.png",
                48: SITE_ASSETS / "matrix-tab-icon-48.png",
            },
        )
        shutil.copyfile(PUBLIC / "matrix-favicon-v1.ico", SITE_ASSETS / "matrix-tab-icon.ico")

        # 4. Compatibility web aliases so existing bookmarks & caches pick up the new logo
        shutil.copyfile(PUBLIC / "matrix-favicon-v1.svg", PUBLIC / "favicon.svg")
        shutil.copyfile(PUBLIC / "matrix-favicon-v1.svg", PUBLIC / "cowboy-favicon-v10.svg")
        for ico in PUBLIC.glob("*.ico"):
            if ico.name != "matrix-favicon-v1.ico":
                shutil.copyfile(PUBLIC / "matrix-favicon-v1.ico", ico)
        for png in PUBLIC.glob("*.png"):
            name = png.name
            if name.startswith("matrix-app-icon-"):
                continue
            if (
                name.startswith("cowboy-app-icon-")
                or name.startswith("apple-touch-icon")
                or name in ("icon-192.png", "icon-512.png", "maskable-512.png")
            ):
                size = (
                    152
                    if "152" in name
                    else 167
                    if "167" in name
                    else 192
                    if "192" in name
                    else 512
                    if "512" in name
                    else 180
                )
                src = maskable_svg if "maskable" in name else master_svg
                render_png(src, png, size)

        # Keep legacy curlseal-026 directory bytes aligned in case an older PWA manifest references it
        legacy_default_dir = PUBLIC / "app-icons/v10/curlseal-026"
        if legacy_default_dir.exists():
            shutil.copyfile(master_svg, legacy_default_dir / "icon.svg")
            shutil.copyfile(tab_svg, legacy_default_dir / "favicon.svg")
            for size in (96, 180, 192, 512):
                render_png(master_svg, legacy_default_dir / f"icon-{size}.png", size)
            shutil.copyfile(
                PUBLIC / "matrix-app-icon-maskable-512-v1.png",
                legacy_default_dir / "maskable-512.png",
            )

        # 5. Web App Manifest
        manifest = {
            "name": "Matrix",
            "short_name": "Matrix",
            "id": "/",
            "scope": "/",
            "start_url": "/",
            "display": "standalone",
            "display_override": ["window-controls-overlay"],
            "orientation": "any",
            "background_color": MANIFEST_BG,
            "theme_color": MANIFEST_BG,
            "launch_handler": {"client_mode": ["navigate-existing", "auto"]},
            "handle_links": "preferred",
            "icons": [
                {
                    "src": f"/matrix-app-icon-{size}-v1.png",
                    "sizes": f"{size}x{size}",
                    "type": "image/png",
                    "purpose": "any",
                }
                for size in (180, 192, 512)
            ]
            + [
                {
                    "src": "/matrix-app-icon-maskable-512-v1.png",
                    "sizes": "512x512",
                    "type": "image/png",
                    "purpose": "maskable",
                }
            ],
        }
        write_json(PUBLIC / "manifest.webmanifest", manifest)

        # 6. Native shell loader + Tauri + Apple + Android + macOS installer
        render_png(master_svg, ROOT / "apps/native-shell/loader/cowboy-icon.png", 180)
        native = ROOT / "apps/native-shell/tauri/icons"
        (native / "android/values/ic_launcher_background.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<resources>\n"
            f'  <color name="ic_launcher_background">{TILE_BG}</color>\n'
            "</resources>\n"
        )
        for png in native.glob("*.png"):
            render_png(master_svg, png, png_width(png), rgba=True)
        shutil.copyfile(PUBLIC / "matrix-favicon-v1.ico", native / "icon.ico")
        for base in (
            native / "ios",
            ROOT / "apps/native-shell/apple/Assets.xcassets/AppIcon.appiconset",
        ):
            for png in base.glob("*.png"):
                render_png(master_svg, png, png_width(png))
        for png in (native / "android").rglob("*.png"):
            src = maskable_svg if "foreground" in png.name else master_svg
            render_png(src, png, png_width(png))

        # Modern ICNS chunks embed PNGs, requiring no macOS iconutil.
        chunks: list[bytes] = []
        for kind, size in (
            (b"icp4", 16),
            (b"icp5", 32),
            (b"icp6", 64),
            (b"ic07", 128),
            (b"ic08", 256),
            (b"ic09", 512),
            (b"ic10", 1024),
        ):
            data = subprocess.check_output(
                [
                    "magick",
                    "-background",
                    "none",
                    str(master_svg),
                    "-resize",
                    f"{size}x{size}",
                    "-strip",
                    "-define",
                    "png:exclude-chunk=date,time",
                    "PNG32:-",
                ]
            )
            chunks.append(kind + struct.pack(">I", len(data) + 8) + data)
        body = b"".join(chunks)
        (native / "icon.icns").write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)
        shutil.copyfile(
            native / "icon.icns",
            ROOT / "apps/macos-installer/Resources/Cowboy.icns",
        )


if __name__ == "__main__":
    main()
