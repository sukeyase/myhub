# ONS process observation: Step 1

2026-10-29 Asia/Shanghai, actual agent `/root/terra_archive_first_and_reader_gates`, parent thread `01a16425-eb5d-7801-a4df-5d155ae7e774`. This is a direct owned-engine diagnostic, not an application launch or product acceptance.

## Setup and exact execution

Read the complete current Step 1 diagnostic plan, the 239-line R2 observer and its report/errors/receipt, the project skill rules and complete Computer Use skill/guidance/confirmation instructions. PowerShell Parser parsed the fixed observer once and returned **0 syntax errors**; parsing did not invoke the script. Before the run there was no matching official engine process/window. The owned fixture directory contained only the 56-byte `0.txt`, matching the planned text with token `GRM_ONS_YURI_B1_FIXTURE`, and no `ons_args`; engine and system-font metadata were present. All seven script-defined Step 1 output paths were absent before execution.

Executed `.grm-tools/ons-process-observation-20261029.ps1 -Step 1 -RunId terra-first` exactly once. The observer used the fixed official ONS Yuri 0.7.6 executable, owned `ONS-r2` as cwd and absolute `--root`, `C:/Windows/Fonts/msyh.ttc` as `--font`, and separate planned argument tokens. No environment was modified. The Process object started PID **3212** at 2026-10-28 17:31:51.043 UTC. Actual live Win32 process metadata was unavailable, and actual command-line token parsing was not verified; the manifest's argument list is the planned ProcessStartInfo input, not a claim that the engine parsed those tokens.

## Bound process and output evidence

- The observer's 10-second `WaitForExit` returned `true` after an observed 2 ms of that wait; this wait started after process setup and metadata inspection, so 2 ms is not the process's total lifetime. It recorded status `EXITED`, process exit code **-1 / 0xFFFFFFFF**, and complete asynchronous stdout/stderr capture.
- Captured stdout identifies `ONScripter Yuri v0.7.6`. Captured stderr says: `can't open any of 0.txt, 00.txt, nscript.dat and nscript.___`.
- Both root-log checks were completed before and after the run; `stdout.txt` and `stderr.txt` were absent on each check, so no corresponding snapshot files exist. `beforeLogsComplete=true` and `afterLogsComplete=true` mean those checks completed, not that root logs existed.
- The owned root still contained only the matching 56-byte `0.txt` after the run; `ons_args` remained absent. A subsequent read-only process check found PID 3212 absent and zero matching official-engine processes. No kill or termination was issued.
- Because the process exited before READY, no window or token was captured or interacted with. The PowerShell wrapper's exit 0 does not establish engine success; the bound engine exit and stderr above are the result.

The stderr directly establishes that this invocation reported inability to open its script candidates even though the owned fixture was present. It does not identify the underlying path, encoding, argument-parsing, or other cause. The plan identifies the absolute-root path as a possible controlled contrast; **Step 2 has not been authorized or run**. Font use, SDL initialization, GUI content and token display, actual application behavior/ACK and any repair remain **NOT VERIFIED**.

First evidence, preserved as created by the observer:

- `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-process-observer-20261029-step1-terra-first-process.jsonl`
- `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-process-observer-20261029-step1-terra-first-pipe-stdout.txt`
- `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-process-observer-20261029-step1-terra-first-pipe-stderr.txt`

No production/test/tool/fixture source was edited, no previous diagnostic evidence was overwritten, no APP/GUI session or reader/menu/TypeScript/Build gate was launched, and no download, install, native rebuild, real SaveData access, or second engine launch occurred.
