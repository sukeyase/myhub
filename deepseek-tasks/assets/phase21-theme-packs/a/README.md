# Phase 21 · Theme A · Minimal Glass

A complete SVG and background-bitmap asset pack for the minimal blue glass theme. Functional UI assets remain code-native SVG; four large background surfaces use generated PNG artwork.

## Contents

- **73 core icons** converted from `icon-data.json`
- **16 concept icons** merged from the approved A concept set
- **21 future icons** for panels, transfer, zoom, connectivity and packages
- **1 app mark**, **6 empty states**, **10 default covers**, **8 decorations**
- **4 raster backgrounds** for light, dark, sidebar and splash surfaces
- `preview.svg` and `scale-preview.svg` for visual QA

## Scale contract

Functional icons use `viewBox="0 0 24 24"`, a transparent canvas, round line caps/joins and a nominal 1.8-unit stroke. The path vocabulary avoids micro-details so silhouettes remain readable at **14, 16, 20, 24, 32 and 48 px**. Use whole-pixel CSS sizes, preserve aspect ratio, and avoid adding CSS filters that blur 14–16 px strokes.

The SVG root sets `color: #3976cf`; inline consumers may override `color`. Non-functional assets keep purpose-specific view boxes: empty states 160×140, covers 200×240, decorations 400×180 and the app mark 64×64.

## Raster backgrounds

| File | Pixels | Recommended minimum | Normalized safe area | Suggested fit |
| --- | ---: | ---: | --- | --- |
| `raster/widescreen-light.png` | 1672×941 | 1600×900 | x 20%–80%, y 16%–84% | `cover` |
| `raster/widescreen-dark.png` | 1672×941 | 1600×900 | x 20%–80%, y 16%–84% | `cover` |
| `raster/sidebar-panel.png` | 1024×1536 | 768×1152 | x 12%–88%, y 15%–78% | `cover` or `contain` |
| `raster/splash-background.png` | 1672×941 | 1600×900 | x 26%–74%, y 24%–69% | `cover` |

Safe-area percentages are relative to each source image. Keep controls, titles and marks inside these rectangles when possible. With `cover`, center the source and crop from the decorative outer edges first. At ultrawide ratios, prefer a matching background color behind the bitmap instead of enlarging far beyond 125%; at narrow window ratios, allow left/right decoration to crop while preserving the center.

The sidebar image is intentionally portrait and edge-tolerant. Use `background-position: center` for `cover`; use `contain` only when a surrounding silver-blue fill can absorb letterboxing.

## Regeneration

Run `node generate-assets.js` from this directory to regenerate the SVG portion. It reads source assets but writes only inside this theme pack. The files under `raster/` are curated generated outputs and are not recreated by that script.
