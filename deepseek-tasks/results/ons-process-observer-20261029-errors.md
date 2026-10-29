# ONS process observer task errors

Owner: `/root/ons_process_observer`; parent thread `01a16425-eb5d-7801-a4df-5d155ae7e774`.

1. The initial combined read of several long coordination files was truncated. The diagnostic plan was then read by itself in full; no files were changed by the failed read.
2. One read-only PowerShell status query had a parser error from piping a `foreach` statement. A corrected query returned the intended path-existence results; no files were changed by the failed query.
3. Two attempts to rewrite the script through the shell did not execute: the JavaScript isolate did not provide `btoa`, then the full command exceeded Windows' command-length limit. The existing script was subsequently edited through the patch tool; neither failed attempt launched a process or wrote a file.
4. One corrective patch used a stale expected line and applied no changes. A targeted read confirmed the post-run snapshot record already had the needed stability field; subsequent edits used the current context.

No ONS process or script run was performed, so there are no runtime errors or test failures to report. The PowerShell parser and runtime remain unverified.
