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

## Source payload retirement and boundaries

After the native rendering acceptance recorded below, the generic source PNG
was removed on 2026-10-14. All twenty named product PNGs remain. The earlier
published commit `2c561b72e5faad1cd45c0cfe0c017c16a9eb1162` retains the old
payload for recovery; its SHA-256 is recorded below. Active source references
were checked: only the intentional legacy filename rejection remains. Neither
the Electron consumers nor package configuration explicitly references it.

Vite copies `public` into `dist`, and the package includes `dist/**/*`. A fresh
Vite build is therefore needed to establish removal from build output, followed
by separate package inspection. This source-only step did not build or clean
existing dist/package artifacts and does **not** claim packaged payload removal.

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
aggregate or native visual/package proof. Subsequent native A/B/D display
acceptance is recorded below; fresh payload-build and package validation remain
for the parent task.
bab3c924c57844395a74f6da3f05a8cc55b0873498a700e70f6cbd989a7ccf34  public/icon/engine/default.png


## Linux native follow-up (2026-10-14 20:45 UTC)

Root-operated Electron 29.4.6 with the isolated synthetic QA profile opened the actual Add Game form under A, B and D. Each menu shows the neutral compact glyph for CryEngine/Source Engine and keeps Unity/Unreal/Godot marks. Selecting CryEngine updates the input and closes the menu; the draft was cancelled, with no game saved or executable launched. Four raw screenshots and the native report are retained in the stage evidence.

Final TypeScript check passed after two test-only typing repairs; Vite production build passed in 14.01 seconds. This does not establish Windows behavior or payload removal. Inspection found a separate existing shared-select styling problem (square border, orange focus, white popup); it remains open for the next UI pass.

## Source payload regression check (2026-10-14 21:04 UTC)

Added `src/tests/engine-default-payload-retirement.spec.ts`, independent of the
shared-select UI work. It asserts the generic source PNG is absent, the exact
twenty retained product files have PNG signatures, every nonempty engine
configuration resolves, and packaging has no explicit reference to the removed
file. Existing legacy-filename fallback component coverage remains unchanged.

The earlier native report is `evidence/portable-next-batch/native/native-report.md`
in the task evidence directory. It predates source payload deletion: it proves
the replacement render/selection behavior, not deletion from a later artifact.
Fresh Vite and package proof remain pending. No build, global TypeScript run,
GUI operation, package configuration change or upload was performed in this step.
