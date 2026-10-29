# Immutable completion receipt: ONS Step 1 observation

- deliveryId: `terra-ons-observation-20261029-step1-r1-01a16425`
- actualTaskName / owner: `/root/terra_archive_first_and_reader_gates`
- sourceThreadId: not exposed for this child agent
- parentThreadId: `01a16425-eb5d-7801-a4df-5d155ae7e774`
- completedAt: `2026-10-28 17:32:47 UTC`
- stopWrites: `true`

## Facts

- Parsed the fixed R2 observer once: 0 syntax errors. Ran only `-Step 1 -RunId terra-first` once using the fixed existing official engine, ONS-r2 root/cwd and font.
- Bound process PID 3212 exited, code -1 / 0xFFFFFFFF. stdout/stderr capture completed; stderr reported `can't open any of 0.txt, 00.txt, nscript.dat and nscript.___`. The 56-byte owned fixture existed before and after. Actual argv parsing and the underlying cause are not established.
- Root stdout/stderr files were absent before and after; absence was recorded in the manifest. Process exited before READY, so no GUI/token observation or input occurred. PID 3212 and matching official engine process were absent in the post-run read-only check; no kill was issued.
- First process JSONL and pipe stdout/stderr are preserved under `deepseek-tasks/results/ons-process-observer-20261029-step1-terra-first-*`. The PowerShell wrapper exit 0 is not treated as engine success.
- No Step 2 or second engine launch, APP, tests/tsc/Build, production/test/tool/fixture edit, installation/download, native rebuild or real user-data access. Font, GUI/token, application ACK/integration and root cause remain NOT VERIFIED.

Report: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-ons-observation-20261029-report.md`
Errors: `C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/terra-ons-observation-20261029-errors.md`
