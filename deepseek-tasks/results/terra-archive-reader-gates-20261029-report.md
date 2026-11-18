# Archive first-reproduction test report

2026-10-29 local (2026-10-28 UTC). Actual agent: `/root/terra_archive_first_and_reader_gates`. Parent thread: `01a16425-eb5d-7801-a4df-5d155ae7e774`. This is controlled first-reproduction evidence, not a product fix or integration acceptance.

## Scope and setup

Read the current project instructions, CURRENT, WORKFLOW, INDEX, relevant MASTER/ledger references, the prior archive report/errors/receipt, the new spec, real archive handler source and the relevant legacy tracked Git diff. CURRENT identifies this agent as the sole test owner and explicitly activates only this first archive spec; the separate menu writer was active. The indexed historical entries confer no additional authority.

Before the run, the APP and N copies of `src/tests/archive-system-handlers.spec.ts` and `electron/ipc/system-handlers.js` compared byte-for-byte equal. The five additionally loaded VM modules (`round23-smoke-external-adapter.js`, `ipc-gate.js`, `trusted-webcontents.js`, `validate-sender-frame.js`, and `round23-ipc-denial-observer.js`) also matched between APP and N. These comparisons remained equal after the run. The APP/N paths are ignored by the root Git checkout, so its Git diff does not establish their contents. The legacy tracked handler was already dirty and its diff is not the N-under-test diff.

The single execution used Node v24.15.0 / ABI 137, Vitest 4.0.18, and the existing N dependencies:

```text
node node_modules/vitest/vitest.mjs run src/tests/archive-system-handlers.spec.ts --reporter=default --reporter=json --outputFile.json=<first.json> --no-cache --no-color
```

The run began 2026-10-28 16:44:43 UTC and exited 1. Both TEMP and TMP pointed to newly created, previously absent owned root `C:/Users/34036/Desktop/codex/GreenResourcesManager/.grm-workspaces/terra-archive-first-owned-20261029-01a16425`; its immediate contents were empty when checked afterwards. It was retained, and no old roots or caches were deleted. The first raw log and JSON are:

- `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-reader-gates-20261029-first.log`
- `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-archive-reader-gates-20261029-first.json`

## Actual result

Vitest reported one test file, 10 tests: **3 passed, 7 failed, 0 pending**. The JSON `testResults` has one file record and ten assertions; the JSON's aggregate suite count includes the nested suite and is not a second file.

The normal `close(0, null)` controls passed independently for `compress-file`, `extract-archive` and `test-archive-password`. Each reached its actual registered `secureHandle` handler and the controlled child-process boundary; the password control also asserted `passwordCorrect: true`.

The seven first failures were:

1. `compress-file`: `close(null, 'SIGTERM')` returned `success: true` where false was expected.
2. `extract-archive`: same null/signal case returned `success: true` where false was expected.
3. `test-archive-password`: same null/signal case returned `success: true` where false was expected. Its following `passwordCorrect` assertion did not execute because the preceding assertion failed.
4. `extract-archive`: a synthetic password sentinel injected into child output was present in the returned error envelope.
5. `extract-archive`: the sentinel injected into a child spawn error was present in the returned error envelope.
6. `test-archive-password`: the child-output sentinel was present in the returned error envelope.
7. `test-archive-password`: the spawn-error sentinel was present in the returned error envelope.

Each of cases 4–7 first asserted the synthetic spawned arguments contain the sentinel and the operation returned `success: false`; the returned-envelope assertion then failed. Consequently their following captured-console assertions were not reached. The actual source separately shows raw arguments/output/error logging around `system-handlers.js` lines 765, 781–806, 865–869, 1054 and 1116–1121; that is source evidence, not a passed or failed console assertion from this run. The source at 384–385, 795–809 and 1077–1086 also explains the null/signal success results; the unreached `passwordCorrect` assertion cannot be counted as independently observed by this test.

## Boundary

The spec evaluates the real CommonJS handler and actual secure IPC/sender validation in a VM. It substitutes filesystem, child process, and Windows process boundaries; its sentinel is synthetic. No real archive utility, GUI, app, real SaveData or Backups was opened. Project source files were read. No production, test, tool, shared coordination, or shared ledger file was edited. No npm pretest, dependency download/install, native rebuild, TypeScript, Build, reader tests or menu tests ran, and the failed spec was not rerun.

The four log-redaction assertions, real Windows archive execution, frontend integration, broader archive contracts, reader/menu gates and repair verification remain **NOT VERIFIED**. The first run establishes the listed controlled failures only; any production or test correction and future gates require separate authorization and ownership.
