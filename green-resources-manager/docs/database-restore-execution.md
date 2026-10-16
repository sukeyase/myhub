# Database restore execution: bounded coordinator and remaining admission work

Status: 2026-10-16. Internal orchestration implemented; user-facing restoration is
**not enabled**. `electron/bootstrap.js` still exits 78 for a syntactically valid
restore launch request. Snapshot inspect still reports `restoreReady: false`.
No new IPC, preload method, settings action, native filesystem owner or automatic
restart has been connected. No personal library was accessed during development.

## Existing components reused

- `database-restore-preparation`: validates target and snapshot, builds candidate
  and rollback snapshots, checks source/staging identities and closes read leases
- `database-restore-journal-record`, `database-restore-journal-plan` and
  `database-restore-phase-transition`: validate request-bound journal identity,
  revision and allowed observed state transitions
- `database-restore-recovery-policy`: fail-closed decision for observed target,
  rollback, offline, connections, sidecars and schema
- `database-restore-journal-store`: existing Windows checkpoint writer/reader;
  coordinator receipts use its exact successful write shape
- `database-restore-execution-coordinator`: new internal owner sequencing only

The coordinator takes trusted main-process owners bound to one admitted request,
not user paths, renderer booleans or arbitrary IPC callbacks. `execute(requestId)`
validates the UUID through the existing journal validator. One instance admits one
execution, including after failure. Invalid identifiers do not consume it.

## Slice A implemented: internal Linux file owner

`database-restore-posix-files.js` now supplies a Linux-only, root-bound adapter.
It is not imported by bootstrap, main, IPC or UI. Existing Windows filesystem
owners and non-Windows rejection guards are unchanged.

- Receipts are frozen, instance-owned capabilities tracked in WeakMaps; fabricated,
  serialized or other-instance identities are rejected
- Directory chains and regular files use exact case-sensitive canonical paths,
  ancestor realpath/lstat checks, device/inode identities and no-follow descriptor
  checks. Unexpected links, mount-device changes and sidecars block operations
- Before opening SQLite, inspection reads the 100-byte header through an
  identity-verified no-follow descriptor and rejects non-SQLite files or any
  read/write format byte other than rollback-journal format 1. Read-only inspection
  then uses the existing snapshot source factory and real `inspectOpenDatabase`,
  closes and rechecks identity/sidecars. It performs no migrations and never
  creates a missing database
- Metadata writes are exclusive and bounded to 64 KiB. Database copies stream
  64 KiB chunks with a 16 GiB maximum file size, exclusive destination creation,
  full SHA-256 comparison, semantic verification and file/directory fsync
- No-overwrite moves use exclusive hardlink creation, verify the exact two-name
  same-inode state, fsync source contents and the retained destination directory,
  then unlink the old name and fsync both parent directories. The old name is
  removed only after a verified retained name exists; no database bytes are
  irreversibly deleted
- Failures never clean up created files. Results report destination creation,
  source-removal attempt/completion and whether mutation was attempted. A thrown
  syscall may have completed: false completion flags do not prove no disk change
- Crash recovery is deliberately absent. An interrupted two-name hardlink state
  is rejected by ordinary one-link inspection and must be reconciled by Slice B,
  never silently treated as a normal database

The adapter requires a real offline lease from its future caller; it cannot
establish one. Path rechecks do not make Node path-based syscalls an atomic
sandbox against a hostile concurrent same-UID process. No claim is made about
network filesystem durability, physical power-loss behavior or unsupported hosts.
Synthetic faults include device-ID mismatch; that is not a real cross-mount test.
The current tests invoke real migrations and the real semantic inspector on
created temporary files. They do not use a personal database or enable restore.

## Owner contracts

| Owner | Required behavior before production admission |
| --- | --- |
| `acquireOffline({requestId})` | Finish the existing renderer exit handshake, stop all writers/services, close/checkpoint all database handles and establish exclusive process ownership. Return `{ok:true, lease}` only after success. Lease is an opaque object, not a renderer-supplied token. It must remain held across every asynchronous step until controlled restart |
| `prepare(context)` | Call the existing preparation owner under the offline lease. Return its exact `{ok, schemaVersion, verification:'database-only-preparation', restoreReady:false}` success result. Validate the selected snapshot manifest, current schema and semantic integrity; preserve original and rollback data |
| `observe(context)` | Freshly inspect actual filesystem, retained rollback and handles, returning exactly `target`, `rollback`, `offline`, `connections`, `sidecars`, `schema` using the existing policy vocabulary. No cached boolean proof or optimistic fallback |
| `moveOriginal(context)` | Recheck lease and path identities; preserve original using a same-filesystem, no-overwrite operation with durable directory metadata. Throw on failure; a thrown operation may already have changed disk |
| `installCandidate(context)` | Preserve staged candidate and original; durably place a verified candidate only in the expected absent destination, never overwrite an unexpected file. A successful return alone does not prove candidate integrity |
| `verifyInstalled(context)` | Reopen installed candidate read-only through schema/semantic validation, then close it. Return exactly `{ok:true}` only after closing successfully |
| `restoreOriginal(context)` | Under the same offline lease, restore from a reverified retained original/rollback. Retain any installed candidate separately; never irreversibly delete it or overwrite unexpected files |
| `writeCheckpoint({requestId,lease,journal,expected})` | Use the request-bound journal store; return its exact success receipt with the same request, phase and revision. A failed/malformed receipt is uncertain even if a write might have reached disk |
| `restartAndVerify(context)` | Transfer ownership only after durable commit, launch through a controlled startup owner and verify the new process opened this request's committed database. Return exactly `{ok:true,requestId,phase:'committed'}`. Merely calling `app.relaunch()` does not satisfy verification |

`context` is a frozen `{requestId,lease,journal}` wrapper; journal objects are
frozen. The coordinator retains all files and performs no cleanup. There is no
artificial timeout which could race an unresolved mutating operation. The future
native adapter must report hangs/cancellation without abandoning a live writer.

## Sequence and failure boundaries

1. Drain/close and acquire offline lease; prepare and freshly inspect
2. Persist `prepared:0`; inspect again before moving the original
3. Move original; observe absent target; persist `original-moved:1`
4. Reobserve absent target; install; reopen/verify and close; observe candidate;
   persist `candidate-installed:2`
5. Freshly observe again; persist `committed:3`; restart and verify acknowledgment

Before any file mutation, failures stop without attempting replacement. After a
mutation exception, the existing recovery policy decides from fresh facts. A
verified retained original can be restored and recorded as `rolled-back`; an
ambiguous identity, live connection, sidecar or schema mismatch stops for recovery
without a guessed overwrite. A rejected checkpoint receipt always stops for disk
reconciliation: it may have persisted, including a commit or rollback checkpoint.
No automatic restart occurs after a rollback in this bounded implementation.

After commit, an absent/incorrect/throwing restart acknowledgment yields
`RESTORE_RESTART_UNVERIFIED` with `committed:true` and `restartAttempted:true`.
It must never trigger rollback underneath a potentially live new application.
`recoveryRequired` indicates unresolved execution state; it is not permission to
retry the coordinator or proof that files have been corrupted.

## Linux is not a guard-only change

The SQLite snapshot source and backup services already contain portable code,
but several restore-specific filesystem owners genuinely assume Windows:

- Request metadata, request file and journal directory admission require drive
  paths; directory walking splits on backslashes and compares paths folded to
  lowercase. POSIX `/tmp/...` cannot satisfy these contracts
- Preparation requires drive/UNC paths and lowercases normalized paths without a
  platform conditional. On Linux that could alias distinct `Library`/`library`
- Target inspection is guarded at entry. Its path/identity/header/sidecar and
  read-only SQLite checks can be reused only after auditing platform comparison
  and no-follow behavior; removing one guard does not port the downstream owners
- Process exclusion is not implied by absence of `-wal`, `-shm` or `-journal`.
  Linux permits renaming an open database; a second process can keep writing the
  old inode. Electron's default single-instance behavior and SQLite locks must be
  coordinated with the actual selected library identity

Concrete next implementation:

1. Factor a platform-specific canonical path/identity owner, preserving existing
   Windows behavior and adding case-sensitive POSIX paths, ancestor symlink
   rejection, regular-file/link-count checks and stable device/inode observations
2. Adapt request metadata/claim and journal storage to that owner. Retain exclusive
   create, consumed-request identity, TTL and expected revision guards. Add parent
   directory fsync for durable creation/rename on supported local filesystems
3. Implement retained-original/candidate placement with no overwrite and
   same-filesystem requirements; reject cross-device operations and unsupported
   filesystems. Handle sidecars and validate immediately before/after each move
4. Integrate the existing application exit coordinator and database/service
   shutdown owner with a library-bound exclusive offline lease. Do not introduce a
   second renderer settings persistence path
5. Implement boot-time request admission and crash recovery which reconcile disk
   identity with all durable journal revisions, including crashes between a file
   operation and its checkpoint, and uncertain committed/rolled-back writes
6. Add controlled restart acknowledgment, then the reviewed snapshot-selection/
   confirmation UI and main-process IPC; expose restoration only after native
   failure-injection acceptance on the supported platform

Windows-native validation remains necessary for the existing Windows owners.
Linux work can be developed independently against actual temporary SQLite files;
spoofing `process.platform` or relaxing guards is not an acceptable substitute.

## Verification in this batch

The new focused suite covers sequencing, one-shot/concurrent admission, malformed
request/dependency/observation data, all offline gates, uncertain writes at every
phase, wrong-request receipts, failure before/after rename or install, safe
rollback, rollback failure/uncertainty and restart acknowledgment failure.

Two tests use real temporary SQLite files and real rename/copy operations: a
successful replacement followed by an independent read-only reopen, and rollback
after candidate copy fails. They assert original/candidate bytes remain intact;
the failed installed candidate is retained separately. These are deliberately
synthetic test owners, not evidence of production filesystem security, fsync,
process exclusion, an Electron restart, or a Windows restore run. Only generated
temporary test directories are removed by teardown.

Focused results for this exact coordinator/spec: six files / 106 tests passed
(coordinator, journal plan, phase transition, recovery policy, bootstrap and
non-Windows platform guards). Coordinator-only shuffled run also passed 35/35
with seed 20261016; independent review reran 35/35. `node --check` passed. These
results are not full-suite, TypeScript, native Electron or release acceptance.

## Next bounded production design (research only)

The current `main.js` application-exit `stopServices` callback waits for HTTP API
shutdown and snapshot-control `stopAndWait` only. `will-quit` cleans folder windows,
shortcuts and tray. Repositories independently open short-lived database handles;
there is no central handle registry or global write-admission barrier. Treating
that callback as `connections: 'clear'` would be incorrect.

The smallest credible integration is consequently **cold startup restore**:

- Use the existing renderer save/exit handshake, then require the old Electron
  process to have actually exited. Acquire the same instance/library exclusion
  before importing `main.js`, initializing databases, creating renderers or
  registering normal write-capable IPC. Do not infer old-process exit from PID
  polling alone or from successful service shutdown
- Start with the default packaged-Linux library if necessary; custom paths across
  different userData profiles require an additional canonical-library-bound lock.
  That first-version limitation must be explicit rather than silently restoring a
  different library
- The request record currently contains target/staging paths but no selected
  snapshot path. Stage the validated selected snapshot at a fixed request-owned
  location before exit (preserving the selected source), then prepare a fresh
  rollback/candidate after cold admission. Alternatively version the request
  format explicitly. Do not append an unvalidated path argument to bootstrap
- Both normal and restore startup must consult pending recovery before loading
  main. Build an append-only, request-bound POSIX journal reader/reconciler with
  retained files and no-overwrite operations; test crashes after each file move,
  before/after every checkpoint, and after commit before normal startup
- For restart verification, first do independent readonly semantic inspection and
  close while offline; then admit the normal process and obtain a request-bound
  startup acknowledgment after it has opened the expected database. The commit
  remains committed if this acknowledgment fails. Never roll back under a process
  that may already be writing

Reusable stronger database fixtures already exist in
`database-restore-target-inspection.spec.ts:createMigratedDatabase`: use
`runMigrations` on a new temporary database and insert sentinel rows for games,
settings, user, pages and tags. `database-snapshot-backup.spec.ts` has a similar
migrated fixture. Portable `inspectOpenDatabase` can validate these fixtures
without bypassing the Windows target-inspector guard. It checks delete journal
mode, integrity, exact current schema version and required identity columns.
Future coordinator integration tests should use it for target/candidate/rollback
observations, including corrupted or wrong-schema retained rollback rejection.
The current two SQLite tests intentionally remain simpler sequencing evidence.

### Precise next-phase implementation slices

These slices are a proposal, not implemented behavior. Keep the current runtime
frozen until its validation/publication milestone closes.

**Slice A: POSIX identity and durable retained-file operations, still unwired.**
Implement a dedicated internal adapter rather than removing Windows guards:

- `captureDirectoryChain(root)` and `assertDirectoryChain(identity)`: absolute,
  normalized, case-sensitive POSIX paths; lstat and realpath every ancestor;
  reject symlinks/non-directories and changed device/inode pairs
- `captureRegularFile(path)` and `assertRegularFile(identity)`: no-follow open,
  fstat/lstat/realpath agreement, size/time/device/inode/link-count checks; reject
  directories, sockets, symlinks and unexpected hardlinks. Treat inaccessible
  paths as unknown, never absent
- `inspectSidecars(path)`: explicit absence of all WAL/SHM/journal siblings;
  unknown/permission failures are blocking
- `inspectDatabase(path)`: existing snapshot source factory plus
  `inspectOpenDatabase`, followed by guaranteed close and final identity/sidecar
  rechecks; it never creates a missing database or migrates one during inspection
- `writeExclusiveDurable(path, bytes)`: exclusive creation, bounded bytes,
  descriptor fsync, close, parent-directory fsync and identity recheck. A failure
  after creation returns uncertain and retains evidence
- `copyExclusiveDurable(sourceIdentity, destination)`: same-device destination,
  no-overwrite creation, retained source, complete-byte/digest and semantic check,
  file/parent fsync, and before/after identity checks
- `movePreservingNoReplace(sourceIdentity, destination)`: do not use ordinary
  POSIX rename as if it were no-overwrite. Choose and test an actual no-replace
  primitive. If implemented by exclusive hardlink plus unlink, journal the
  intermediate two-name/same-inode state and accept exactly those two owned names
  only for that operation; retain at least one verified name at every point.
  Reject cross-device operations. Do not weaken general hardlink rejection

Acceptance: actual migrated temporary SQLite databases; candidate/original byte
preservation; case-distinct paths; symlink ancestor/file swaps; external hardlinks;
sidecars; unknown lstat; permission errors; disk-full/short-write/fsync/close
failures; cross-device rejection; destination collision without overwrite; fault
injection after each operation. Process-kill crash tests require a temporary-data
child process and must not touch a normal library. No product restore entry yet.

**Slice B: versioned POSIX request and recovery protocol.**
Keep Windows request v1 semantics and tests intact. A POSIX request v2 should
explicitly bind request ID, current schema version, creation/expiry, expected
canonical default-library identity and immutable staged-selection manifest. The
staging root is derived by main from its own userData and request UUID, never
accepted as an arbitrary renderer path. Fixed children are `selected`, `prepared`,
`journal` and retained originals/candidates. Reject a custom library rather than
falling back to the default. Respect `GRM_TEMP_DATA_ROOT` for isolated QA; a test
root must never be inferred as authorization to use a real library.

The selected snapshot is validated and copied exclusively into `selected`, with
manifest/database digests bound in the request before app exit. Candidate and
rollback are built fresh in `prepared` after cold admission. Write a durable
preparation identity manifest tying both files to the admitted request. Claimed
requests cannot replay. TTL gates new execution; it must not prevent recovery of
an already-started operation after a long downtime. Recovery reads the complete
valid checkpoint chain, not just the largest filename or an expected revision
provided by a caller. Any gaps/conflicts/torn writes stop before main starts.

Required crash-state handling, using actual identity evidence:

| Last durable state / disk facts | Allowed recovery |
| --- | --- |
| No prepared checkpoint, unchanged original | Keep original; incomplete staging remains retained; no restore execution |
| Prepared, original still verified | Keep original; never automatically resume a stale request |
| Prepared, target absent and verified retained original | Restore retained original, verify and record rollback |
| Original-moved, target absent or verified candidate | Restore verified retained original and record rollback |
| Original-moved, unexpected/unverified target | Fail closed and retain everything under current policy; automatic rollback requires an additional durable operation-ownership record, not a guessed target classification |
| Candidate-installed, verified candidate and rollback | Verify and durably finalize before admitting main |
| Candidate-installed, absent/rejected candidate and verified rollback | Existing policy can select rollback, but filesystem owner must still prove it will not overwrite an unrelated target |
| Committed, candidate verified, startup not admitted | Open through the controlled normal startup path; never redo replacement |
| Rolled-back, restored original verified | Admit normal startup only after reconciliation; do not retry restore |
| Any uncertain checkpoint write | Reconcile all durable files and identities first; never trust the caller's last in-memory phase |

A separate durable `startup-admitted` marker must be written before allowing
normal business writes. After that marker, the database may legitimately differ
from the staged candidate bytes: do not roll it back or require the old digest on
a subsequent launch. A request-bound `startup-verified` receipt can then record
successful initialization. Admission is not the same as successful startup, and
neither receipt grants authority to delete retained originals. Specify these
records/versioning and test their crash windows before connecting the coordinator.

Acceptance: real child-process termination after each move/copy/checkpoint;
truncated/duplicate/gapped/conflicting records; expired fresh request versus
expired in-progress recovery; stale replay; wrong library/request; candidate,
original and identity-manifest corruption; admitted database with valid subsequent
writes. Recovery either establishes a verified original/restored database or
blocks normal startup with all evidence retained. No silent best-effort fallback.

**Slice C: cold bootstrap and controlled normal-start acknowledgment.**
Current call graph is `bootstrap -> parse -> require main -> module imports/GPU
configuration -> app.requestSingleInstanceLock -> whenReady -> configureDataRoot
-> config overlay -> initializeDatabase -> legacy imports -> windows/IPC`.
Current restore branch exits 78 before importing main.

Proposed call graph:

1. Bootstrap parses the launch mode and configures early runtime/GPU flags before
   any readiness wait. Move existing early configuration into a reusable owner;
   do not delay those flags until after Electron is ready
2. Acquire one application instance lock in bootstrap for **both** normal and
   restore modes. Main consumes the already-granted startup context rather than
   acquiring another lock. A losing launch does not touch requests/databases;
   existing second-instance focus behavior remains in normal mode only
3. Configure storage selection without migrations/config overlay/writable database
   creation; resolve existing default-library identity with the strict resolver.
   Refuse unsupported custom/cross-profile configurations. Application instance
   locking alone is not claimed to protect a shared custom library
4. Before importing main, reconcile pending operation and admission records. A
   fresh admitted restore claims its request, prepares and runs the coordinator
   through real POSIX owners. The prior application's actual exit plus retained
   lock establishes application-process exclusion; source/sidecar/identity checks
   remain necessary and do not promise defense against arbitrary external editors
5. After durable commit and independent semantic verification, record startup
   admission and enter normal main initialization in this newly started Electron
   process, preserving the instance lock without a release/reacquire window
6. Main reports the request-bound completion only after expected database identity,
   schema and normal initialization are verified. Any later startup failure stays
   a committed restore with unverified startup; never invoke filesystem rollback
   after normal write admission

The UI-side relaunch request is scheduled only through the successful existing
renderer save/quit path. Cancellation or failed save must not silently arrange a
restore on an unrelated later quit. `app.relaunch()` by itself is neither old-
process-exit proof nor a startup acknowledgment. Pending cold-restore intent needs
an explicit arm/disarm owner tied to that successful exit attempt.

Acceptance: fake-Electron call-order tests plus real isolated Linux Electron
launches with `GRM_TEMP_DATA_ROOT`; second simultaneous launch rejection; rejected
settings exit/cancellation; old process still alive; no database access before
recovery gate; normal mode with pending journal; verified restart; startup crash
before/after admission; ordinary startup behavior unchanged. Only then add the
existing snapshot settings page's explicit select/inspect/confirm/restore flow
through `secureHandle`, and label database-only scope and retained recovery data.
Windows remains disabled until its own native adapter/integration acceptance.

### Slice A focused verification receipt

The new Linux adapter suite passes 51 tests. Combined with the existing semantic
inspector (14) and non-Windows restore guards (5), the focused run passed 3 files /
70 tests. A subsequent shuffled adapter-only run passed 51/51 with seed 20261016;
`node --check electron/services/database-restore-posix-files.js` exited 0.

The initial 43-test run had one assertion failure: the close-failure test expected
more than two closes, although the input and output were both closed. The revised
assertion requires exactly two distinct descriptor closes; the rerun passed, then
coverage expanded to 51 tests. Large Buffer comparisons now use exact
`Buffer.equals` instead of structural object comparison, preserving byte equality
while avoiding test-framework traversal overhead. No production performance claim
is based on that test-only change.

Fault tests demonstrate retained artifacts and conservative uncertainty, including
completed-then-thrown unlink, post-unlink directory fsync failure, wrong-schema or
corrupt SQLite, sidecars appearing mid-copy, output substitution, third hardlink
and native database-close failure. Fault injection is not real power-loss or
multi-process crash testing; those remain Slice B acceptance requirements.

Independent review found and reproduced a real issue in the initial adapter:
opening a sidecar-free WAL-mode database read-only could create WAL/SHM files
before semantic inspection rejected it. The adapter now checks the SQLite header
magic and both read/write format bytes through a verified no-follow descriptor
**before** native SQLite open. Three real WAL regressions cover inspect, copy and
move, asserting the native constructor is never called and directory contents and
database bytes are unchanged; two unknown-format cases also reject before open.
The corrected adapter suite passes 56/56 and `node --check` exits 0. The earlier
51/70 results are historical pre-fix evidence, not final acceptance.

Final corrected focused run: 3 files / 75 tests passed (adapter 56, semantic
inspection 14, platform guards 5), shuffled with seed 20261016. Independent review
reran 56/56 and found no remaining blocker within the documented offline,
trusted-root, unwired scope. Node syntax check exited 0. Source freeze SHA-256:
`116b7449c2e828f32ca99aebbecfbdd154fcad98ad3d48b448db97678b2c453a`;
spec SHA-256:
`dcc6d55ee46a5e07c948fde7cfd3c214f8dfd81701dc92247059b8daae863c03`.
No full suite, integrated TypeScript, packaged/native GUI, real crash or product
restore acceptance is claimed by these focused results.

## Owned synthetic-profile vertical CLI (integrated development slice)

The reviewed vertical engine now lives in
`electron/services/database-restore-session.js`. It reuses the existing coordinator,
journal planner, snapshot and semantic inspectors, with narrow digest/read,
incomplete-file retention and two-name reconciliation methods merged into the
existing POSIX adapter. No duplicate adapter or coordinator is shipped.

The runtime session owner accepts a trusted, already-offline context:
`{root, owner, target, snapshot, stage, candidate, rollback, original, verifyRestart}`.
The caller must hold whole-session exclusive ownership. The synchronous
`verifyRestart(session, hash)` callback returns
`{ok:true, requestId, sha256, schemaVersion}`. Its presence is checked before work starts.
The service imports only runtime-local dependencies; it never imports scripts or
tests. The current CLI supplies only fresh-process read-only verification, so its
`restartVerified` result is not evidence of Electron writable startup admission.

Run from the project root on Linux using the existing Node-compatible dependencies:

```sh
node tests/restore-owned-profile/seed.cjs my-demo
# Use the absolute profile path printed by seed:
GRM_TEMP_DATA_ROOT=/absolute/printed/profile node scripts/restore-owned-profile/restore-owned-profile.cjs restore /absolute/printed/profile
GRM_TEMP_DATA_ROOT=/absolute/printed/profile node scripts/restore-owned-profile/restore-owned-profile.cjs recover /absolute/printed/profile
```

The gate accepts only marked direct children of
`path.join(os.tmpdir(), 'grm-owned-restore-profiles')`, with matching explicit
`GRM_TEMP_DATA_ROOT`. There is no personal/default data fallback. The CLI holds
`/usr/bin/flock` for its worker lifetime; another helper exits 75. This cooperative
lock does not establish application shutdown. Same-UID hostile mutation is outside
scope. Normal bootstrap, Windows owners and user-facing restore remain unchanged.

The session retains rollback.db, candidate.db, original-retained.db and preserved
partial targets. session.json contains version, request, schema and original/candidate
hashes. Existing journal revisions r0–r3 record progress. Interrupted original and
quarantine hardlinks are reconciled only with exact inode/link/hash evidence.
Before candidate-installed, recovery restores original; after it, recovery completes
commit. Recovery can itself be killed and repeated. Torn/partial metadata blocks
without automatic repair. Interrupted preparation may retain incomplete staging
files but has not moved original. SIGKILL does not establish power-loss durability.

Focused acceptance is a standalone sequential Node test, with fault injection
confined to tests and generated profiles/evidence entirely outside the repository:

```sh
node --test --test-concurrency=1 tests/restore-owned-profile/vertical.test.cjs
```

Integrated initial run: 30/30 passed, including actual migrated SQLite and the real
semantic inspector, 13 restore SIGKILL checkpoints and 11 recovery re-interruption
cases, repeated recovery, identical hashes, lock contention, WAL no-mutation and
torn journal refusal. Original/rollback/candidate bytes are checked after recovery.
The next admission increment must connect cold bootstrap before database imports,
establish one shared normal-startup/profile lock, bind request/profile ownership,
and implement actual startup acknowledgement plus a durable writable-admission
boundary. The read-only probe cannot substitute for that work.

Final integrated repeat: 30/30 passed in 20.8 seconds. Existing adapter/coordinator
regressions: 2 files, 91/91 passed. All changed/new JavaScript syntax checks passed.
No full suite, packaged Electron run or writable-startup acceptance was run here.
