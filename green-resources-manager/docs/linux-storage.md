# Packaged Linux writable storage

Packaged Linux initializes its default `SaveData` and writable `configs` overlay
under Electron's `app.getPath('userData')`, before database initialization or any
renderer starts. The installation and launch working directory are not writable
storage targets. Windows and unpackaged development retain their existing roots;
forcing production renderer assets in an unpackaged app does not opt into this
layout.

`GRM_TEMP_DATA_ROOT` remains the highest-priority isolation root. Smoke mode
without that override fails closed. Packaged Linux config defaults are seeded
from the external packaged `configs` directory into the selected root, copying
only missing regular files. Existing edits are not overwritten. Links and
non-regular entries are rejected; backup artifacts are not seeded. Failure to
initialize storage stops startup instead of falling back to the install folder.

The default `SaveData/Settings/settings.json` remains the bootstrap pointer for a
custom library. On packaged Linux, custom paths must be absolute existing
directories. Missing/inaccessible custom roots or malformed bootstrap settings
fail rather than silently opening a different library. SQLite, activity storage,
relative app-owned `SaveData` paths and renderer initialization use that same
selected library. The config overlay stays with the application's default root.
Absolute external resource paths are not rewritten.

No legacy user data is moved or copied. A fresh Linux installation does not
silently consume `SaveData` from its launch working directory. Existing users
should retain their current library until a supported import/relocation workflow
is available. Already-configured valid absolute custom roots remain usable; this
patch is not an import, migration, or restore workflow. Changing the storage
location is explicitly unsupported on all platforms: the settings UI explains
this and the IPC rejects before opening a selection dialog or copying files.
Already-configured custom libraries continue to load. See
[Storage relocation safety](storage-relocation-safety.md).

## Verification limits

The focused tests use synthetic temporary directories and mocked Electron IPC
transport. They cover root selection, custom storage failures, isolation,
missing-only configuration seeding, file operations, renderer startup, and
snapshot precedence. They do not establish a live packaged Electron launch or
native Windows behavior.

Linux cleanup now admits only explicitly enumerated application-owned descendants
inside the selected SaveData or dedicated application temp root. Root directories,
protected database/settings files, foreign-owned entries and symlink escapes remain
denied. Actual resource-type Covers directories allow direct-child file cleanup,
not recursive directory deletion. Smoke/root changes invalidate stale delete
configuration. These checks use synthetic fixtures; desktop acceptance is pending.

The supported snapshot feature is backup creation and validation, not restoration.
The bootstrap restore workflow is not enabled on any platform; lower-level
non-Windows restore guards remain intact.
