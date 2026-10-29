# ONS process observer implementation

2026-10-29 Asia/Shanghai; owner `/root/ons_process_observer`; parent thread `01a16425-eb5d-7801-a4df-5d155ae7e774`.

## Delivered

- Added the single authorized observer script: `.grm-tools/ons-process-observation-20261029.ps1`.
- It pins the v0.7.6 executable, owned ONS-r2 root/current working directory, system font, and four argument tokens. Step 1 passes the absolute root; Step 2 passes `.` and requires a new run ID plus a complete Step 1 manifest. Step 2 is never the default.
- It checks only the fixed executable/font metadata, the owned synthetic `0.txt` bytes, the `ons_args` absence, and the two root log paths. It reads no SaveData and does not copy the font or fixture.
- Before starting, it create-new snapshots any existing root `stdout.txt` and `stderr.txt`. All run evidence is create-new under `deepseek-tasks/results/` and is named by step and run ID; collisions stop the launch.
- It uses `ProcessStartInfo` with `UseShellExecute=false`, visible-window settings, unchanged environment, and `ArgumentList.Add` for each token. Both redirected streams start `ReadToEndAsync` before process metadata or waits.
- It records the started process ID/start time, the planned file/argv/cwd, and a single-PID `Win32_Process` metadata lookup when available. The plan is not described as parsed argv. Start exceptions retain type, message, and `NativeErrorCode` when present.
- It binds `WaitForExit(10000)` to that process. If still alive, it flushes a `READY` event and PID/window metadata, then makes one bounded `WaitForExit(60000)` observation window for Terra. It never kills/terminates, waits on incomplete stream tasks after a live timeout, or launches a second process. A still-live or unknown state is returned explicitly.
- After an observed exit it records signed decimal and hexadecimal `ExitCode`, captures both pipe outputs with a bounded reader drain, and snapshots the root engine logs. Step 2 requires Step 1 to have exited with complete, stable pipe and root-log evidence.

Evidence names follow `ons-process-observer-20261029-step{1|2}-{runId}-process.jsonl`, `...-pipe-{stdout|stderr}.txt`, and `...-root-{stdout|stderr}-{before|after}.txt`.

## Verification boundary

The script was not run. No ONS process, GUI, tests, Build, or gate was started. PowerShell parsing/runtime behavior, filesystem permissions, actual process metadata, `NativeErrorCode`, child output, exit status, window/token visibility, and Step 2 behavior remain **NOT VERIFIED**. The report records implementation scope only; main review is pending.

No production, tests, QA fixture, shared CURRENT/queue/ledger, engine files, or real user data were changed or opened.
