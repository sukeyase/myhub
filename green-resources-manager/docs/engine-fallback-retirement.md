# Engine fallback retirement

2026-10-14. Scope: only the generic yellow `public/icon/engine/default.png`
fallback, not the twenty named engine/language product marks.

## Active rendering

- `src/configs/resources/base/FormField.ts`: all 34 former generic-default
  entries now have an empty icon filename. Engine names, ordering and values
  are unchanged; the twenty distinct named product filenames are unchanged.
- `ResourceMetadataForm.vue`: the engine dropdown uses `EngineOptionIcon.vue`.
  Missing icon values and legacy `default.png` option definitions render the
  existing canonical `AppIcon name="software"` at 16px, using `currentColor`.
  Geometry comes from the existing runtime registry; no separate asset, new
  icon family or theme override was introduced. A failed product/custom image
  also falls back to this SVG; changing the filename resets that failure state.
- Named/custom option filenames retain their existing `./icon/engine/` URL
  construction. Custom engine labels and emitted selection values are retained.
- `ResourcesEditDialog.vue` delegates the form to `ResourceMetadataForm`; its
  unused duplicate `getOptionIcon` helper has been removed. The unrelated
  generic `FormField.vue` select does not render engine images.
- `FunSelectSlot.vue` / `FunOption.vue` were inspected: option content is a Vue
  slot, so an inline SVG is supported without a standalone image file.

## Retained payload and boundaries

The old PNG remains on disk, inactive, pending native proof and a separately
verified payload-removal step. Its SHA-256 is recorded below. Because Vite copies
`public`, a subsequent build still copies this unused file into `dist`; this
change does **not** claim binary deletion or package payload retirement.

No product images, app icon, A/B/D themes, central icon definitions, Tianai sprite,
audio files, user settings or license notices were changed. Reusing existing
project geometry does not establish provenance of third-party product marks.

## Verification

Focused portable run (direct Vitest, no dependency install or native rebuild):

`./node_modules/.bin/vitest run --config vitest.portable.config.js src/tests/engine-option-icon-retirement.spec.ts src/tests/resource-metadata-form.spec.ts src/tests/app-icon.spec.ts`

Result: **3 files, 40 tests passed**. New coverage checks empty/legacy fallback,
all twenty named product files and URLs, missing-image recovery, filename-change
retry, the actual open/select/close dropdown with custom labels/values, and
removal of both old URL helpers. Existing invalid-prop tests emit expected Vue
warnings. This is focused renderer/component proof, not a complete portable
aggregate or native visual/package proof. Native A/B/D display acceptance and
packaged runtime validation remain for the parent task.
bab3c924c57844395a74f6da3f05a8cc55b0873498a700e70f6cbd989a7ccf34  public/icon/engine/default.png


## Linux native follow-up (2026-10-14 20:45 UTC)

Root-operated Electron 29.4.6 with the isolated synthetic QA profile opened the actual Add Game form under A, B and D. Each menu shows the neutral compact glyph for CryEngine/Source Engine and keeps Unity/Unreal/Godot marks. Selecting CryEngine updates the input and closes the menu; the draft was cancelled, with no game saved or executable launched. Four raw screenshots and the native report are retained in the stage evidence.

Final TypeScript check passed after two test-only typing repairs; Vite production build passed in 14.01 seconds. This does not establish Windows behavior or payload removal. Inspection found a separate existing shared-select styling problem (square border, orange focus, white popup); it remains open for the next UI pass.
