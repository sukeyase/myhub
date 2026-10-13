# Linux compatibility: first adaptation

Status: source-level foundation, not a verified Linux release. No GUI launch,
AppImage installation, native SQLite/Electron ABI validation, or desktop integration
is claimed by this change.

## Implemented

- Production main/folder IPC pages and per-window pet/video page authorization
  accept strict native POSIX file URLs. POSIX comparison is case-sensitive.
- Video, pet, folder and app-tab navigation use the same native exact-path check.
- Windows retains its existing strict drive-letter parser and case-insensitive
  comparison. Linux does not accept Windows drive targets as local pages.
- Remote hosts (including localhost), ambiguous slash spellings, traversal,
  encoded separators/NUL, malformed or double encoding remain denied. Sender
  object identity, top-level frames, role restrictions and bound pages are unchanged.
- Blank-tab URLs use Node's pathToFileURL, including paths containing Unicode,
  spaces, # and ?.
- `npm run electron-build:linux` explicitly selects the existing AppImage target.
  `electron-build` remains the Windows packaging entry. Dependencies are unchanged.

## Validation

`src/tests/linux-local-pages.spec.ts` covers native POSIX matching, role/frame/
identity denial, Windows dispatch isolation, video/pet navigation and blank URLs.
Existing Windows page-auth tests explicitly simulate win32 instead of expecting
Windows pages to be trusted on a Linux runtime. Their negative assertions remain.
Run installed Vitest directly to avoid the dependency-rebuild lifecycle hook:

    node node_modules/vitest/vitest.mjs run src/tests/linux-local-pages.spec.ts

## Remaining limitations and release blockers

- This source snapshot is missing `disguise/`, still referenced by extraFiles.
  Restore the legitimate asset payload before verifying complete packages; do not
  remove the entry merely to produce an incomplete installer. Other asset inventory
  checks are separate from Linux compatibility.
- `src/third-party` contains a Windows-x86_64 Ruffle payload. Flash/external-player
  parity needs a properly licensed Linux payload and platform selection.
- Windows volume discovery/binding (PowerShell, mountvol), Windows game/shortcut
  handling, registry integration, WinRAR/7-Zip command workflows, and Windows-only
  restore services are not ported. Existing explicit unsupported-platform failures
  and restore safety guards are retained.
- Packaged Linux now defaults to Electron userData/SaveData and a writable
  userData/configs overlay seeded with missing packaged defaults. Windows and
  unpackaged roots are unchanged. No existing user data is automatically moved or
  copied; invalid/unavailable configured custom storage fails closed. Packaged
  Linux storage-directory relocation is explicitly unsupported before any dialog
  or copy because the legacy helper is not safe for live SQLite relocation.
  Existing configured absolute custom roots remain usable.
- The inherited POSIX delete guard still denies system-tree descendants such as
  /home, /tmp and /var, including otherwise legitimate cache/cover cleanup. This
  storage patch does not broaden deletion or restore permissions. See
  [Packaged Linux writable storage](linux-storage.md) for the layout, focused
  synthetic coverage and remaining verification limits. For authorized isolated
  testing use a fresh absolute GRM_TEMP_DATA_ROOT and GRM_SMOKE_TEST=1; never point
  tests at personal SaveData or Backups.
- Electron 29 and better-sqlite3 must be validated together under the Linux Electron
  ABI. A Node-only test pass is not proof of Electron ABI compatibility. Packaging
  may download/rebuild dependencies; do not run it without that authorization.
- A real desktop session with the required shared libraries must verify file opening,
  tray/icons, pet transparency/positioning, video codecs, X11/Wayland behavior and
  AppImage runtime requirements. No sandbox or webSecurity flags are relaxed.
- Strict trusted-page URL rules intentionally still reject encoded backslashes,
  encoded dots and double-encoding-like filenames. Do not weaken trust rules just
  to accept an unusual installation-directory spelling.

Windows restore fixtures and historical Windows runtime evidence remain separate
from portable source tests. Their platform guards are not compatibility bugs.
