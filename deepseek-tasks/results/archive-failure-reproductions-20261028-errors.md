# Archive failure reproductions task errors

2026-10-28. Owner task: `/root/archive_failure_reproductions`. Parent: `01a16425-eb5d-7801-a4df-5d155ae7e774`.

1. The initial combined status/diff query emitted more than the output budget and was truncated. I narrowed inspection to the exact APP/N handler and target paths, then used `git check-ignore` to confirm that `.grm-workspaces` is excluded by the root `.gitignore`. I did not treat the truncated output as a complete diff.
2. An initial Git status query used `src/tests/...` paths relative to the wrong root and returned no rows. I corrected it to root-relative APP/N paths and confirmed the new target files were absent before creation; I did not treat the empty result as proof that the workspaces were clean.
3. An initial recursive test search returned a very large truncated output. I narrowed it to the existing `main-service-quit-wait.spec.ts`, security specs, and actual `system-handlers.js` references to inspect the VM and secureHandle patterns.
4. The first N mirror copy used unsupported PowerShell `Copy-Item -NoClobber` and exited before writing. I then checked the destination was absent and copied the APP spec; later copies only synchronized this task's own new N leaf.
5. Self-review caught wording in the draft report that could imply it performed no file reads. I clarified that the test reads project source while all handler filesystem operations are mocked and no archive/user-data path or real tool is touched.

No failed command changed production or pre-existing files. No tests, types, Build, GUI, native executable, archive utility, or tool interpreter were run. No shared ledger or coordination document was changed.
