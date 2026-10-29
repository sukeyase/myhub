# Archive first-test task errors

2026-10-29 local. Actual agent: `/root/terra_archive_first_and_reader_gates`.

1. An initial broad Git status/file inventory produced truncated output. It was not treated as a complete status or diff; the relevant legacy tracked handler diff and exact APP/N file comparisons were subsequently inspected separately.
2. A combined search across long coordination documents and the shared ledger was too broad and was truncated. Narrow searches and the current top-level owner/authority sections were used instead; no historical match was treated as current execution authority.
3. A read-only configuration probe guessed `vitest.config.ts`, which was absent, and passed Windows wildcard paths directly to `rg`, producing errors. File discovery identified the actual `vite.config.js`, which was then inspected. A separate globbed search for Vitest CLI internals failed similarly and was corrected using `rg -g`. No files were changed by these failed probes, and none ran tests.
4. The first 90 lines of the large INDEX were truncated when printed with unrelated older entries. The current override and exact archive keyword search were checked separately. The CURRENT owner line and the direct activation are the authority for this bounded run.

The seven expected test failures are recorded in the report and raw first evidence; they are test results, not tool execution mistakes. No retries were performed.
