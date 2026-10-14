# Linux compatibility: first adaptation

Status (2026-10-14): real Linux Electron and an unpacked Linux distribution have
started successfully in an isolated cloud desktop. SQLite, shipped categories,
image import, duplicate detection and resource cards have been exercised. This is
not a fully accepted Linux release; Windows native acceptance is still pending.

The AppImage builds, but this cloud host lacks libfuse.so.2. Its extracted AppRun
entry also terminated with a segmentation fault; directly launching the same
extracted Electron binary succeeded. The packaging wrapper/environment therefore
remains a separate compatibility issue, not a successful AppImage launch claim.
A tar.gz distribution was extracted, started with an isolated SQLite library and
quit normally with exit code 0; it does not require FUSE mounting.

The cloud virtual display requires the existing GRM_DISABLE_GPU=1 test setting.
User hardware acceleration defaults and Electron security switches are unchanged.
The AppImage desktop entry explicitly sets only the WM class instead of inheriting
electron-builder 24's default --no-sandbox argument.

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
- `npm run electron-build:linux` selects AppImage and tar.gz targets.
  `electron-build` remains the Windows packaging entry. Dependencies are unchanged.

- Unbound local absolute POSIX resource paths now pass the common opening guard.
  Existing Windows bindings never fall back to a POSIX original path; creation and
  rebinding remain Windows-only. Missing local resources keep the ordinary missing
  resource result.
- CBZ entry URLs encode archive and entry names separately and preserve POSIX roots,
  Windows drives and UNC path spelling. The custom archive scheme is registered
  rather than trying to intercept an unregistered protocol.

## Validation

`src/tests/linux-local-pages.spec.ts` covers native POSIX matching, role/frame/
identity denial, Windows dispatch isolation, video/pet navigation and blank URLs.
Existing Windows page-auth tests explicitly simulate win32 instead of expecting
Windows pages to be trusted on a Linux runtime. Their negative assertions remain.
Run installed Vitest directly to avoid the dependency-rebuild lifecycle hook:

    node node_modules/vitest/vitest.mjs run src/tests/linux-local-pages.spec.ts

## Remaining limitations and release blockers

- `disguise/` is optional user customization, not a missing required asset payload.
  No directory/images/text means the existing generic theme cover and default text.
  Packaged Linux uses `userData/disguise` when present, otherwise reads an optional
  bundled `disguise` beside `resources` without writing there. If neither exists,
  only `userData/disguise` is created. Create that directory to override bundled
  customization. Windows/unpackaged retain `cwd/disguise`; temporary/smoke runs
  stay within their isolated data root. Main returns escaped native file URLs;
  the renderer no longer reconstructs paths from a different root.
  The optional `extraFiles` entry remains: installed electron-builder's
  `app-builder-lib/out/fileMatcher.js` `copyFiles` warns and skips a missing source.
  This behavior is verified with synthetic missing/present directories, not a
  full installer build. Other asset inventory checks remain separate.
- `src/third-party` contains a Windows-x86_64 Ruffle payload. Flash/external-player
  parity needs a properly licensed Linux payload and platform selection.
- Windows volume discovery/binding (PowerShell, mountvol), Windows game/shortcut
  handling, registry integration and WinRAR/7-Zip command workflows are not ported.
  Snapshot backup and validation are available, but the bootstrap restore workflow
  is not enabled on any platform. Existing restore guards remain intact.
- Packaged Linux now defaults to Electron userData/SaveData and a writable
  userData/configs overlay seeded with missing packaged defaults. Windows and
  unpackaged roots are unchanged. No existing user data is automatically moved or
  copied; invalid/unavailable configured custom storage fails closed. Storage
  directory relocation is explicitly unsupported on all platforms before any
  dialog or copy; the unsafe legacy live-database copy helper has been removed.
  Existing configured absolute custom roots remain usable.
- Linux cleanup permits only narrow application-owned descendants of the selected
  SaveData or dedicated app temp directory, with ownership and no-link checks.
  Protected files, roots and external paths remain denied; resource-type Covers
  roots allow file cleanup only. This does not enable database restore. See
  [Packaged Linux writable storage](linux-storage.md) for the layout, focused
  synthetic coverage and remaining verification limits. For authorized isolated
  testing use a fresh absolute GRM_TEMP_DATA_ROOT and GRM_SMOKE_TEST=1; never point
  tests at personal SaveData or Backups.
- Electron 29.4.6 with the official better-sqlite3 12.6.2 Electron ABI 121 Linux x64
  prebuild loaded successfully in the real development and unpacked app. The native
  dependency lived in a separate packaging workspace; Node test dependencies were
  not replaced. Rebuilding with npmRebuild=false was only used after preparing and
  verifying that Electron-specific binary; it is not a general installation shortcut.
- The shared/pet-layout.json runtime file is now included for Windows and Linux.
  Missing it previously crashed the packaged main process before the UI appeared.
- A real desktop session with the required shared libraries must verify file opening,
  tray/icons, pet transparency/positioning, video codecs, X11/Wayland behavior and
  AppImage runtime requirements. No sandbox or webSecurity flags are relaxed.
- Strict trusted-page URL rules intentionally still reject encoded backslashes,
  encoded dots and double-encoding-like filenames. Do not weaken trust rules just
  to accept an unusual installation-directory spelling.

Windows restore fixtures and historical Windows runtime evidence remain separate
from portable source tests. Their platform guards are not compatibility bugs.
