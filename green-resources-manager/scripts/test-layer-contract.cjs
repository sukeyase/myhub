'use strict'
// Only whole-file prerequisites verified in docs/testing-layers.md belong here.
const historical = [
  'src/tests/current-ui-aggregate-card-geometry-contract.spec.ts',
  'src/tests/current-ui-paint-capture-contract.spec.ts',
  'src/tests/current-ui-profile-geometry-contract.spec.ts',
  'src/tests/round23-owned-visual-lanes.spec.ts',
  'src/tests/round23-visual-current-controlled-loader.spec.ts',
  'src/tests/round23-visual-runtime-evidence.spec.ts',
]
const windowsNative = [
  'src/tests/round5b-fix6-video-url-windows.spec.ts',
  'src/tests/desktop-rebuild/database-restore-target-inspection.spec.ts',
  'src/tests/desktop-rebuild/database-restore-preparation.spec.ts',
  'src/tests/desktop-rebuild/database-restore-request-file.spec.ts',
  'src/tests/desktop-rebuild/database-restore-journal-store.spec.ts',
]
// Deliberately overlaps portable: these files mix useful source assertions and
// artifact checks. No whole-file exclusion until those responsibilities split.
const artifacts = [
  'src/tests/project-file-cleanup-build-contract.spec.ts',
  'src/tests/packaging-config-filter.spec.ts',
  'src/tests/round5b-fix9-lite.spec.ts',
  'src/tests/round5b-fix10-lite-layout.spec.ts',
  'src/tests/ui-framework/theme-asset-inventory.spec.ts',
  'src/tests/ui-framework/theme-asset-resolution.spec.ts',
  'src/tests/ui-framework/save-theme-asset-closure.spec.ts',
]
module.exports = { historical, windowsNative, artifacts }
