# ONS process observer R2 shrink report

2026-10-29 Asia/Shanghai; owner `/root/ons_process_observer`; parent thread `01a16425-eb5d-7801-a4df-5d155ae7e774`.

## Change

- Preserved the unrun R1 script byte-for-byte at `deepseek-tasks/results/ons-process-observer-20261029-r1-unrun.ps1` before rewriting the active script. R1 was 985 lines / 45,545 bytes; R1 receipt and earlier report/error records were not changed.
- Rewrote `.grm-tools/ons-process-observation-20261029.ps1` as a 239-line single-file observer. It has one main `try/catch/finally` and small helpers for error data, create-new evidence files, root-log copies, prior Step 1 evidence, window metadata, and completed pipe tasks.
- Removed the duplicated timeout/error recovery paths, repeated capture attempts, reflection-based error inspection, and root-log stability audit. Observer exceptions now record the phase, error, and known PID without retrying the observation sequence.
- Retained fixed inputs, token-based `ProcessStartInfo.ArgumentList`, concurrent `ReadToEndAsync` calls, the 10-second wait, flushed READY/PID and a single 60-second wait, create-new run evidence, pre/post root log snapshots, signed decimal/hex exit status, and no kill/terminate/second launch.
- Step 2 remains an explicit caller choice and checks a complete Step 1 final record. Main must separately authorize Step 2; the script does not run it automatically.

## Verification boundary

Only source reads, line counting, and a static search of the rewritten file were performed. No PowerShell parser, script, ONS engine, GUI, test, Build, or gate was run. PowerShell parsing/runtime and all process evidence remain **NOT VERIFIED**. This is an implementation handoff for main review, not runtime acceptance.
