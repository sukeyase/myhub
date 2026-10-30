# Archive backend resume task errors

2026-10-30. Task owner: `/root/archive_backend_resume`.

1. An initial repository-wide status and multi-document read was too broad and truncated. It was not used as a complete inventory; I narrowed status/diff to the six authorized APP/N leaves and read the requested documents and code in focused sections.
2. I first looked for the installed Skills under the `.codex/skills` root and got a missing-path error. The project instructions and skill catalog identified the repository-local `.agents/skills` copies; I read the complete `awesome-bug-fix` and `awesome-test-writing` instructions before editing.
3. An initial `PROMPT-INDEX.md` read/search was issued from APP, where the coordination documents are not present. I corrected to P and confirmed there is no archive-specific current index entry; CURRENT's dated 2026-10-30 owner and the explicit task activation remain authoritative.
4. One read-only `git show HEAD:electron/ipc/system-handlers.js` used the wrong path because APP's Git prefix includes `green-resources-manager/`; it failed without changing files. The current source, scoped Git diff, design, and saved Terra first-run evidence were read directly instead.
5. A PowerShell filter tried to parse `rg` output as structured objects and emitted null-property errors while selecting console lines. It was corrected with `Select-String`; the archive process logs were then confirmed to contain only non-secret process metadata.
6. Initial broad output from the source/diff review was truncated. Exact backend blocks, tests, and the Main service seam were subsequently read in smaller ranges. No runtime gate was started during these investigations.

The first-run 3-pass/7-fail result is preserved product evidence, not an author/tool mistake. No tests, types, build, GUI, archive executable, or real user data were accessed in this task. The two new regression cases are unrun and remain for Terra to execute.
