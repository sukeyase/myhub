# Library relocation safety

Changing the library directory through `set-save-data-directory` is unavailable
on every platform, packaged or development builds. The IPC remains registered
and returns `{ success: false, code: 'STORAGE_RELOCATION_UNSUPPORTED', error }`.
It does not display a directory dialog, inspect a destination, copy files, or
write settings. Existing configured custom libraries still resolve through the
existing storage loader. The no-argument default-directory getter and optional
`initialization` getter retain their existing meanings.

The removed legacy implementation recursively copied live SQLite files, followed
links, admitted nested destinations, and could report success after settings
writes failed. Re-enabling relocation requires a separate design covering a
consistent database snapshot, attachment/link boundaries, destination validation,
atomic settings changes, rollback, and application restart. This patch does not
provide a migration or recommend manually moving a live library.

The storage-mode selector is disabled and rejects programmatic change events,
preserving the currently configured mode. The save-data picker displays a localized explanation in all four supported
languages. Its existing browse contract returns the safe refusal; unrelated
file, folder, screenshot, executable, and image pickers are unchanged. An expected
refusal does not mark pending work as a failure that prevents leaving Settings.

## Verification

- `storage-relocation-refusal.spec.ts`: actual IPC bodies in a VM with synthetic
  dependencies, packaged/unpackaged Windows/Linux/macOS, malformed destinations,
  no dialog/storage access, default/custom getter semantics, unrelated auto-start
- `storage-relocation-notice.spec.ts`: localized and accessible notice, unchanged
  path/no emitted mutation, successful Settings exit after refusal, unrelated
  pickers unaffected
- `packaged-linux-storage.spec.ts`: temporary-library integration coverage,
  including existing custom-library loading and unchanged bootstrap/database
  bytes after refusal
- Existing picker/Settings exit and control-association tests retained

This is synthetic/local verification, not a Windows runtime or release-package
acceptance result. No user library is accessed or migrated by these tests.
