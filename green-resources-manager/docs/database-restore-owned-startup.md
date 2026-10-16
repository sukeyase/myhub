# Owned synthetic Electron cold-start restore

This development-only slice admits no default or real user library. It extends the
owned-profile session engine to the actual app layout, `SaveData/database.db`.
The older CLI fixtures use a different root and marker and must not be confused
with these app fixtures.

## Fixture and launch

Create a new synthetic profile using the existing Node SQLite build:

```sh
node tests/restore-owned-startup/seed.cjs unique-name
```

The returned root is `/tmp/grm-owned-app-restore-profiles/unique-name`. Set
`GRM_TEMP_DATA_ROOT` to that exact canonical path when launching Electron. For an
initial developer-triggered restore, additionally set
`GRM_OWNED_RESTORE_ACTION=restore`. Use the existing verified Electron native-module
build/launcher; do not replace an ABI or install dependencies solely for this test.
`GRM_FORCE_PRODUCTION=1` selects the built renderer in an unpackaged run.

Normal subsequent launches on this profile still enter ownership and recovery,
without needing the action or opt-in environment flag. Equivalent alias paths are
detected and rejected rather than passed to ordinary startup. An explicit opt-in
without the required root/marker fails closed. Ordinary unenabled profiles and
Windows remain on their previous startup route. Public UUID restore arguments require a matching durable synthetic request;
unenabled/default profiles still reject them. A normal cold start also consumes a
valid pending request if relaunch was interrupted.

## Boundaries

- Bootstrap sets the existing GPU flags before any asynchronous admission work.
- Electron's existing single-instance behavior remains, with focus buffered while
  the first instance is still admitting its profile.
- A helper acquires kernel flock on a descriptor inherited from Electron. The
  shared open-file-description lock survives the helper's exit and remains held
  until Electron's process exits. It is never released by `stopServices`.
- No application or database-capable context module is imported before that lock.
- The engine restores/reconciles the database before ordinary `main` is imported.
- `startup-admitted.json` is written exclusively and file/directory-synced before
  `main` can import writers or run migrations. Failure blocks startup.
- Once that receipt exists and validates against the session, later launches
  must not run hash-bound rollback recovery. Normal application writes legitimately
  change the restored bytes. Malformed or conflicting receipts block without
  rollback or deletion.
- A distinct `started-<bootId>.json` receipt follows actual database startup and
  main-window load with mounted Vue and the preload exit bridge. The bounded
  readiness wait aborts on renderer loss or timeout, accounting for asynchronous
  route initialization. It acknowledges
  app readiness, not rollback eligibility. An acknowledgment failure after write
  admission can never authorize rollback.
- The engine's fresh read-only process probe remains a separate verification. It
  is not represented as actual renderer startup.
- Normal close uses the existing renderer persistence/exit coordinator. The
  synthetic UI handoff writes a bounded selected-snapshot request only after
  renderer flush and service stop, then schedules relaunch. A UUID must match
  that record; selected snapshot hashes are revalidated before a session begins.
  Existing session recovery does not depend on the selected source still existing.
  UI initiating request ID and engine session ID remain distinct in startup logs
  and acknowledgments.
- One restore session is supported per synthetic profile. Retained snapshots,
  rollback originals and receipts are not automatically removed.

## Focused checks

```sh
node --test --test-concurrency=1 tests/restore-owned-startup/startup.test.cjs
./node_modules/.bin/vitest run --config vitest.portable.config.js \
  src/tests/desktop-rebuild/database-restore-bootstrap.spec.ts
```

The Node checks cover actual SQLite replacement, normal startup, two later starts
after a new committed write, real SIGKILL on both sides of the admission boundary,
malformed/conflicting receipts, root/gate aliases, actual inherited-fd contention
and process-death release, and bootstrap GPU/admission/main ordering. Actual
Electron close/restart and renderer acknowledgment require a separate owned-profile
GUI acceptance run. No power-loss durability claim is made by SIGKILL tests.

## Dated GUI evidence — 2026-10-16 06:45 UTC

The separate cloud Linux Electron owned-synthetic-profile GUI run has now been
performed on main-BzzYBaQ-. The explicit summary/details action opened confirmation;
cancel preserved the original, while confirm exited the initial app with code 0
and automatically relaunched with the snapshot resource. Host-export evidence at
`../../../evidence/restore-ui-native-20261016/host-export-6lm8o8gj/report.json`
matched live/snapshot contents, preserved original-retained and rollback contents
and identical backups, and reported successful integrity checks. The started UI
receipt and committed engine request were correlated rather than inferred from a
visible resource alone.

A subsequent ordinary restart retained the snapshot resource
(`normal-restart-restored-resource.jpg`). `native.log` recorded admitted
`resumed:true` and matching request IDs in `main-renderer-ready` under a new boot;
actual Ctrl+Q exited, with `native-exit.txt` recording `initial_process_exit=0`.
These are bounded synthetic-profile checks, not production/default/Windows
acceptance. The full integrated suite has now passed; the dated final gate below is authoritative. This increment is not yet
published. No post-restart success toast exists. The Node-only limitation above
continues to apply to Node evidence, and no power-loss claim is added.

### Packaged-binary check — 2026-10-16 06:49 UTC

The fresh extracted tar in `WORK/package-restore-final-20261016` ran the actual
main-BzzYBaQ- binary against the already-restored synthetic profile.
`package-restored-resource.jpg` showed the snapshot resource; logs correlated
resumed admission and renderer-ready request IDs (boot e1a45edc, PID4533), followed
by normal exit 0. This checks packaged resume/display/exit only, not a new restore
initiated through the package UI or production restore. Full-suite results are recorded in the final gate below.

## Final gate — 2026-10-16 07:08 UTC

TypeScript exited 0. Portable: 760/760 files, 11,352 passed, 26 skipped,
0 failed (11,378 total), 569.84 seconds, exit 0; all 2,906 closure files were
unchanged. Independent review passed 39/39; dedicated engine (30), startup (21)
and bootstrap (12) receipts remain separate, not additive full-suite counts.
Evidence: `../../../evidence/restore-ui-integration-20261016/portable-final-summary.json`.
Ready for publication, not yet published. Synthetic-only, native/package scope
and production/default/Windows restrictions above remain unchanged.
