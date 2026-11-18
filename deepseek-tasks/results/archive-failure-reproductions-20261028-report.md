# Archive backend first repros (tests only)

2026-10-28. Owner task: `/root/archive_failure_reproductions`. Parent thread: `01a16425-eb5d-7801-a4df-5d155ae7e774`. Status: implementation written and stopped; no gates run.

## Scope completed

Added only `src/tests/archive-system-handlers.spec.ts` to APP and its exact N mirror. Both copies contain 433 lines and were text-compared equal. The new spec has 10 cases:

- Three normal `close(0, null)` controls, one each for `compress-file`, `extract-archive`, and `test-archive-password`.
- Three `close(null, 'SIGTERM')` failure expectations for those same registered handlers.
- Two extract/password-test output leak cases. Each injects the synthetic password sentinel into the real handler's argv, stdout, and stderr, then checks every captured console argument and the returned envelope.
- Two extract/password-test spawn-error leak cases. Each injects the sentinel into argv and the emitted `Error`, then checks captured console arguments and the returned envelope.

The VM evaluates the actual APP `system-handlers.js`, `ipc-gate.js` (`secureHandle`), `trusted-webcontents.js`, `validate-sender-frame.js`, and required Round 23 adapter/observer sources. It captures the real secure handler registrations and invokes them through an authorized synthetic main-window event. The fixture controls only filesystem, child-process, and synthetic Windows process boundaries; it keeps Node's real `path` module and the actual tool-path selection/handler validation code. Synthetic input paths represent an existing text file, ZIP, output parent, and WinRAR executable. The test reads project source files, but invokes no real archive tool and touches no archive or user-data path.

## Source evidence and expected first failures

Current APP/N handler text is equal. Source inspection confirms all three close callbacks consume only `code`; `compress-file` and `extract-archive` treat `code === null` as success, and `test-archive-password` treats it as `passwordCorrect`. Extract and password-test also log raw argv and child output/error data, and return raw child error/output messages on their relevant paths. Relevant current source areas: `system-handlers.js` around compress close 384–391, extract close 795–815, and password-test close 1077–1096; raw argument/output logging is around extract 765–806 and password-test 1054–1100.

By inspection, the seven null/signal and sentinel cases are expected to fail against the current source, while the three code-zero controls are expected to pass. **These are source-derived expectations only: the spec was not executed, so no red or green test result is claimed.**

The root Git checkout excludes `.grm-workspaces` through `.gitignore`, so its Git diff does not describe APP/N. The tracked legacy `green-resources-manager/electron/ipc/system-handlers.js` was already dirty; its existing diff includes smoke-adapter and icon-path changes. That file and all production files were left untouched. There were no matching archive-specific entries in the shared error ledger; it was not modified.

## Verification boundary

No Vitest, TypeScript, Build, GUI, native process, archive tool, or other interpreter/gate was run. No production source changed. The next owner can run this bounded first-repro spec only after the task handoff; the proposed 11-leaf archive production batch remains unactivated.

Report: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/archive-failure-reproductions-20261028-report.md`.
Errors: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/archive-failure-reproductions-20261028-errors.md`.
Unique receipt: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/task-completions/archive_failure_reproductions-archive-failure-reproductions-20261028-r1.md`.
After these task-owned documents were written, `stopWrites=true`.
