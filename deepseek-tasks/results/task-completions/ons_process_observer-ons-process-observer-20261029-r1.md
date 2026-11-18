# Immutable completion receipt: ONS process observer script

- deliveryId: `812b5806-3fad-4a0e-846a-c2c85f26141a`
- actualTaskId / owner: `/root/ons_process_observer`
- sourceThreadId: not exposed by the multi-agent task listing; this receipt does not substitute the parent ID
- parentThreadId: `01a16425-eb5d-7801-a4df-5d155ae7e774`
- completed: 2026-10-28 17:17 UTC (2026-10-29 01:17 Asia/Shanghai)
- stopWrites: true after this receipt and one parent notification

## Scope and delivery

Implemented only `.grm-tools/ons-process-observation-20261029.ps1` and the task-private records:

- `deepseek-tasks/results/ons-process-observer-20261029-report.md`
- `deepseek-tasks/results/ons-process-observer-20261029-errors.md`
- This immutable receipt

The script pins the approved ONS executable, owned ONS-r2 working directory, font, and token-by-token arguments. Step 1 uses the absolute root. Step 2 requires an explicit new run ID and an existing Step 1 final record with completed/stable evidence. It snapshots pre-existing root logs before launch; create-new run files retain process metadata, bounded wait results, pipe captures, and post-run root logs. A live process emits flushed READY/PID evidence, receives only a bounded observation wait, and is never killed or terminated by the script. No second launch or arbitrary command/path/environment input is supported.

## Actual execution and evidence boundary

Implementation writes are complete. The script was **not run**. There is no new PID, `WaitForExit`, `ExitCode`, stdout/stderr, engine file-log, GUI/token, test, Build, or gate evidence. Script syntax/runtime and all real-process behavior remain **NOT VERIFIED** for main review. Step 2 remains conditional on a later separate authorization and main review.

No production/tests/QA, shared coordination document, real SaveData, or engine input was modified or opened. The shared queue and error ledger were not written.
