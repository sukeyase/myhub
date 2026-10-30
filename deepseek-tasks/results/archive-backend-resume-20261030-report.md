# Archive backend resume report

2026-10-30. Task owner: `/root/archive_backend_resume`. Parent thread: `01a16425-eb5d-7801-a4df-5d155ae7e774`.

Status: **SOURCE IMPLEMENTATION DELIVERED / NOT VERIFIED BY RUNTIME**. `stopWrites=true` after the report, task errors, and one immutable receipt are written. This is not archive integration acceptance or a completed user-facing archive feature.

## Authority and protected state

- Followed the 2026-10-30 archive resume owner and six-leaf APP/N whitelist in `deepseek-tasks/CURRENT-STATE.md`, the development workflow, the archive design, and the 2026-10-29 Terra first-run report/errors. `PROMPT-INDEX.md` has no archive-specific current entry; the dated CURRENT owner and this task's explicit activation set the active scope. The current MASTER plan has no separate archive-action section; the reviewed archive design provides the narrow implementation contract.
- APP: `.grm-workspaces/refresh-a7fb42f-20261017/green-resources-manager`; N: `.grm-workspaces/node-current-20261023/green-resources-manager`.
- Before editing, all six authorized APP/N leaves had identical text. The existing dirty APP backend, Main, preload, declaration, and quit-wait test were reviewed. Main/preload/types/quit-wait test also contain unrelated earlier dirty changes; those remain intact.
- After implementation, synchronized only these six leaves and rechecked that APP and N have identical text: `electron/ipc/system-handlers.js`, `electron/main.js`, `electron/preload.js`, `src/global.d.ts`, `src/tests/archive-system-handlers.spec.ts`, and `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`.
- No Git write, dependency operation, test, type check, build, GUI, app, or native archive utility was run. No real SaveData/Backups were opened. The user-designated extracted 7-Zip 26.05 was not accessed or run.

## Source work and review

The interrupted backend implementation was already present in APP and N. I retained it and reviewed its archive-only handlers, result handling, output guards, password read option, process owner, Main stop-services connection, public preload/type contract, and both authorized tests.

Two narrow source corrections were made in `electron/ipc/system-handlers.js` and covered in the authorized `archive-system-handlers.spec.ts`:

1. The archive listing guard already rejected explicit link fields and link markers in attributes. It now also rejects link/reparse metadata in `Mode` and `Unix Mode` fields before starting extraction. A synthetic mode-only regression case was added.
2. When compression cleanup leaves an unexpected file in the operation-owned temporary directory, the failure/success warning now reports the first actual remaining path. It previously always reported the expected `archive.zip` path, which may not exist. A controlled fixture case covers the directory-only remainder.

The reviewed implementation also contains these existing backend contracts:

- A process is a success candidate only on exit code zero without a signal. Null/signal closes fail; spawn errors are held until close. Archive logs record only tool/operation and process metadata, not argv, password, stdout, stderr, or raw child errors. Public child failures use fixed messages.
- Compression stages under a unique owned temporary directory and publishes with `COPYFILE_EXCL`; extraction reserves a new directory with non-recursive `mkdir` and uses 7-Zip skip-existing mode. Existing destinations are rejected.
- `read-archive-passwords` accepts `{ createIfMissing: false }` and returns an empty list without creating the password file when it is absent; the legacy no-argument settings behavior remains.
- The archive handlers share an active-operation set and shutdown admission flag. Main waits for `stopArchiveOperationsAndWait()` with the existing HTTP and snapshot stop services. The existing quit-wait test covers pending drain, failed drain, and retry.

The authorized archive spec includes the original normal-close and null/signal cases, password-sentinel checks, no-overwrite/path checks, listing/path/link rejection, no-write password reading, archive drain behavior, and provider/version error cases. The Main spec includes the exit-drain scenarios. These are source review findings only; no post-fix test result is claimed.

## Preserved first evidence and verification boundary

Terra's 2026-10-29 pre-fix run remains the only executed archive-handler evidence: 10 cases, 3 normal controls passed and 7 failed. The three null/signal closes were incorrectly reported as success. Four returned error envelopes contained the synthetic password sentinel; their later console assertions were not reached. The report explicitly records this as controlled VM evidence, not real archive-tool behavior.

**NOT VERIFIED:** all post-fix tests, types, build, the exact provider command behavior, non-interactive encrypted archive classification, Windows filesystem race behavior, actual ZIP/7Z reading/writing, real UI integration, and owned runtime/security scenarios. The full seven-leaf renderer archive flow remains outside this backend activation.

Format/provider limits are explicit:

- RAR/CBR are rejected as unsupported in this batch; no RAR/CBR completion is claimed.
- ZIP/CBZ and 7Z test/extract currently require a recognized 7-Zip 26.05-or-newer provider. WinRAR is used for ZIP compression, but a WinRAR-only installation cannot test/extract through this backend. This is a provider limitation, not a verified user-facing capability.

## Implementation evidence

- Process ownership and drain: `electron/ipc/system-handlers.js` near `trackArchiveOperation` / `stopArchiveOperationsAndWait`; Main service hook: `electron/main.js` `stopServices` list.
- Path/link parsing and no-overwrite behavior: `electron/ipc/system-handlers.js` near `parseSevenZipListing`, `performArchiveCompression`, and `performArchiveExtraction`.
- Updated API contract: `electron/preload.js` archive wrapper and `src/global.d.ts` archive signatures.
- Focused tests: `src/tests/archive-system-handlers.spec.ts` and `src/tests/desktop-rebuild/main-service-quit-wait.spec.ts`.

The implementation writer is stopped. Terra owns all execution and runtime verification; main owns integration review and acceptance.
