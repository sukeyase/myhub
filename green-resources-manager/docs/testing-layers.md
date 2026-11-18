# Test layers and honest prerequisites

The existing `npm test` and `npm run test:run` commands are unchanged and still
collect the full suite. These new commands are diagnostic selections, not a
claim that the full suite passes. No production guard is disabled. No historical
assertions have been deleted or turned into unconditional passes.

Run from `green-resources-manager` in the original repository layout, with its
parent README and LICENSE present. Install locked dependencies and run
`npm run rebuild:node` when the better-sqlite3 ABI differs from the Node runtime.
Electron execution and package proof additionally require Electron's real runtime
and the complete source assets. An Electron JS mock is not evidence of a native
Electron launch.

| Command | Selection | Prerequisites and interpretation |
| --- | --- | --- |
| `npm run test:portable` | Original test glob except the 6 historical collectors and 5 explicit Windows-native specs listed in `scripts/test-layer-contract.cjs` | Runs unit/integration checks, including new non-Windows restore rejection checks. Still contains mixed historical/asset/host-dependent files; failures remain visible until those assertions are separated carefully. A passing targeted invocation is not a full portable-suite pass. |
| `npm run test:windows-native` | 4 restore operational specs plus Windows file-URL spec | Windows, Node-ABI better-sqlite3, Electron dependency for video-window import. Fails configuration on other hosts with an explicit NOT RUN message. This selection is not a replacement for a live Windows app smoke test. |
| `npm run test:historical` | 6 historical collector specs | Requires the original sibling `deepseek-tasks` tools/results, absent from the source snapshot. Missing evidence is a blocked layer, never a successful validation. |
| `npm run test:artifacts` | 7 existing mixed source/asset/package specs | Complete binary assets; fresh app build for dist assertions; historical archive for the recovery assertion. Deliberately overlaps portable, preserving useful unit assertions rather than dropping entire mixed specs. |

Portable prints the excluded spec counts on startup. The exact paths are
versioned in the layer contract; exclusions are not broad `round*` globs.
Platform-independent restore record/codec/state-machine tests remain in the
portable selection. The new platform-guard spec tests inspection, preparation,
request claim, journal read and journal write returning UNSUPPORTED_PLATFORM on
non-Windows before accessing input or opening a database. It is intentionally not
run on Windows, where the operational specs supply the relevant coverage.

## Evidence-based classification (2026-10-13 snapshot)

Snapshot: `1205ee06638132f7111ac4fdbeb66806f6486356`. Path references below are relative
to the application directory unless stated otherwise.

| Specs / location | Cause established from source | Layer and remediation |
| --- | --- | --- |
| `current-ui-{aggregate-card-geometry,paint-capture,profile-geometry}-contract` | Top-level reads of `../deepseek-tasks/tools/current-ui-geometry-inspect-20261004.cjs`; snapshot contains zero deepseek-tasks files | Historical. Recover/version the specific tool if this acceptance proof is still valuable; do not fabricate evidence or delete current application geometry assertions |
| `round23-{owned-visual-lanes,visual-historical-compile,visual-runtime-evidence}` | Requires sibling deepseek-tasks result modules absent from snapshot | Historical; same recovery requirement |
| `desktop-rebuild/database-restore-{target-inspection,preparation,request-file,journal-store}` | Production explicitly rejects process.platform other than win32; operational expectations cannot pass on Linux | Windows-native. Keep guard, execute operational tests on Windows, retain portable rejection and pure codec/state tests |
| `round5b-fix6-video-url` / `round5b-fix6-video-url-windows` | Native pathToFileURL requires host-native page fixtures; literal C:\\app output is Windows-specific | Portable file now covers host-native URL construction, exact navigation and openVideoWindow. Four original Windows-literal cases remain in the Windows-native file. No video production behavior changed; Windows cases NOT RUN on Linux |
| `project-file-cleanup-build-contract` recovery assertion | Checks copies under `../deepseek-tasks/archive/project-file-optimization-20261002/retired-runtime/...`, which are not in snapshot | Historical assertion inside mixed file; currently retained in portable/artifacts. Separate only this archive assertion in a future small test refactor |
| Same spec business-card assertion | Original-author business-card images are retired | Require absence; explicit caller images still work. Never restore retired artwork |
| `ui-framework/{theme-asset-inventory,theme-asset-resolution,save-theme-asset-closure}` | 13 theme raster files are in snapshot but absent locally (A:4, B:4, D:5), explaining 141 vs137, 142 vs138, 260 vs255 | Artifact proof; restore binaries and rerun. Keep pure index/contract assertions portable |
| `round5b-fix9-lite`, `round5b-fix10-lite-layout` dist groups | Require approved Tianai sprite and original pet-placeholder.svg in dist | Preserve Tianai; the original-author hamster fallback is retired |
| `packaging-config-filter` live-project inventory assertion | Requires at least one historical configs .backup file; snapshot has none. Synthetic copy/filter and cleanup assertions remain valuable | Historical workspace assumption. Replace only the nonempty real-backup prerequisite with the already-present controlled backup fixture, retaining real regular-file checks; not changed in this patch |
| `desktop-rebuild/help-task-guides-contract` LICENSE assertions | Reads parent LICENSE; source checkout has it but flattened build-env points to /workspace/shared/LICENSE | Portable integration. Preserve repository layout in harness; not a product defect or reason to exclude |
| `round23-abd-category-icon-visual-harness` | Windows backslash layout fixture meets host-native path defaults; conhost classifier uses native basename/isAbsolute for C:\\Windows paths | Mixed. Keep portable mock/state checks, inject path.win32 where supported for pure Windows-path contract checks, move actual host/process proof to Windows lane |
| `round23-message-center-r4-visual-harness` | Tests explicitly require SystemRoot/WINDIR and a Windows console-host process tree | Mixed. Explicit Windows prerequisite for those groups; no whole-file exclusion |
| `round23-batch-import-cdp-runtime-driver` | Runtime ownership adapter rejects non-win32; expectations require execution evidence/spawn after that refusal; Windows esbuild helper identity also differs | Mixed. Keep pure state/redaction/validation checks, separate actual Windows driver-entry/process proof. Do not weaken ownership checks or call absent evidence a pass |
| `round2c-emoji-gate` | Four literal arrows in help locales are caught by the unchanged baseline scanner | Real pre-existing gate mismatch, not environment. Portable. Optional wording cleanup under existing typography policy; no scanner allowlist weakening |

The manifest hash comparison establishes that these named historical scripts,
tests, scanner and help locales predate this work. This does **not** prove every
baseline test was healthy on Windows. In particular, absent artifacts cannot
establish package correctness, and Windows operational success remains untested.

## Path coverage split (2026-10-14)

The portable video fixture uses a host-native absolute page path and retains
query/hash checks and traversal/backslash rejection with a valid same-page
positive control. The Windows-native manifest selects
`round5b-fix6-video-url-windows.spec.ts`; it no longer excludes the portable
`round5b-fix6-video-url.spec.ts` file.

Windows literal folder-boundary cases, case-insensitive CONFIGS resolution, and
native UNC IO-resolution checks remain inside mixed portable files with explicit
platform skips. Run the **full Windows aggregate**, not only the whole-file
`test:windows-native` selection, to execute these cases. These Windows assertions
are **NOT RUN on Linux**; skipped assertions are not Windows proof. The foreign
UNC lexical/IO-boundary tests on Linux do not perform remote filesystem IO.

## Reporting and next small steps

Always report results by layer and include blocked/not-run layers. Do not sum a
passing focused subset into a full-suite success. The previously missing 27 binary assets have been restored and built. Historical
tools remain missing; native Windows proof is still unavailable on this Linux host.
Real Linux development and unpacked GUI launches now have separate evidence;
AppImage wrapper acceptance remains blocked as described in linux-compatibility.md.

Next: restore original binary assets and repository layout; split only mixed
host/artifact assertion groups while keeping their assertions unchanged; run the
full portable selection; run native Windows and live Electron checks on Windows.
Do not bulk-exclude all old round-number specs, all failing files, or all security
tests. Slow wall-clock performance thresholds should be reported/retested on a
controlled performance lane, not silently increased to obtain a pass.

## Current controlled-loader separation (2026-10-14)

The historical selection still contains six specs.
`round23-visual-current-controlled-loader.spec.ts` now runs in the portable
selection: its canonical identity, seam, injection, ownership and no-side-effect
contracts use the current `scripts/round23-resource-accept.cjs` implementation.
The helper loads the missing historical visual module only when `runCompileOnly`
is called. Its unchanged 15-check expectation is preserved separately in
`round23-visual-historical-compile.spec.ts`, replacing the current-loader spec
in the explicit historical selection. Missing historical source still fails that
check; there is no fallback or recreated evidence. The current entry-expression
compilation assertion remains in the current-loader spec.

The task-owned junction test retains its original assertions. On non-Windows,
Node creates a directory symlink for that fixture, so passing it establishes
symlink-root rejection only. Native Windows junction rejection remains NOT RUN
until executed on Windows.
