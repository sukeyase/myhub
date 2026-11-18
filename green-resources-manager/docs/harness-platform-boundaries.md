# Harness platform boundary accounting

Verification: Linux x64, Node v24.19.0. Only the two affected specs ran through vitest.portable.config.js. No production source, platform guard, runtime ownership policy, or dependency changes. No Windows runtime execution.

Command: `./node_modules/.bin/vitest run --config vitest.portable.config.js src/tests/round23-batch-import-cdp-runtime-driver.spec.ts src/tests/round23-message-center-r4-visual-harness.spec.ts --reporter=json --outputFile=/tmp/harness-after.json`

## Exact before/after accounting

- round23-batch-import-cdp-runtime-driver.spec.ts: baseline 73 ({'passed': 60, 'failed': 13}); after 85 ({'passed': 72, 'skipped': 13}). All original identities retained.
- round23-message-center-r4-visual-harness.spec.ts: baseline 116 ({'passed': 113, 'failed': 3}); after 119 ({'passed': 119}). All original identities retained.

Baseline identities are from evidence/full-suite-settings-owners-20261015.json. This is affected-spec verification, not a full-suite or native pass.

## Every prior failure

- `projects source evidence for compile-only and pre-sequence failure records`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `records bounded launcher output and exit metadata when the child exits before runtime proof`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `records a terminating signal separately from a missing exit code`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `keeps only the bounded stdout and stderr tails and reports truncation`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `keeps the decoded UTF-8 tail within the byte bound when truncation bisects a code point`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `redacts the session, data, profile roots and credential-like environment values before persistence`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `redacts sensitive values when the bounded tail begins inside them`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `reports missing stdout and stderr streams without changing the early-exit failure`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `keeps launcher process proof and normal sequence behavior without exit diagnostics`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `R29 accepts the exact installed Vite esbuild service child and records its bounded diagnostic`: Pure classifier: PASS with controlled supported fixture; no native execution proof.
- `persists bounded sanitized process-classifier diagnostics when duplicate mains fail before process proof`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `R29 persists sanitized unexpected-helper diagnostics in execution and cleanup evidence before CDP`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `loads the frozen Windows preload once in a real Node child using the driver launch environment`: Windows integrated entry or real child: NOT RUN. Original body and assertions retained under itWindows.
- `classifies the exact launcher-child SystemRoot console host into owned cleanup proof`: Pure classifier: PASS with controlled supported fixture; no native execution proof.
- `proves the R14 nine-process tree identically with Electron children before or after main`: Pure classifier: PASS with controlled supported fixture; no native execution proof.
- `rejects console-host lookalikes, nested hosts, and missing cleanup identity`: Pure classifier: PASS with controlled supported fixture; no native execution proof.

Additional Windows-only identity `compares session path roots case-insensitively on Windows` previously returned early and counted as passed on Linux. It now explicitly reports NOT RUN. The mixed file remains selected; exactly 13 cases skip on Linux.

## Portable coverage recovered and added

- Seven actual launcher-output helper cases: exit code, signal, bounded stdout/stderr tails, split UTF-8, root/credential redaction, clipped sensitive prefixes, unavailable streams. Each checks actual evidence construction/serialization, byte bounds and listener disposal. These do not claim integrated evidence persistence or a child spawn.
- Actual source projection and compile-only output: private nested/root/runner/file fields remain excluded. The original integrated pre-sequence persistence test remains Windows-only.
- Three fail-closed loader controls: missing seam, duplicate seam and oversized source are rejected before evaluation. Loader verifies canonical realpath, a 256 KiB source bound, and exactly one occurrence of each named implementation/export/entry anchor. It appends test-only exports to unmodified canonical code; it does not replace helper logic or platform guards.
- Non-Windows real integrated admission: original platform is used; refusal is required before spawn, root creation, mkdir, writeFile or session/evidence mutation.
- R29 installed-helper classifier positive and paired negative controls explicitly select win32/x64 only at the pure classifier seam. Exact path, direct ancestry, creation window, command signature, sanitized bounded diagnostics, and duplicate-Vite controls remain intact.
- Message-center SystemRoot stubs are scoped to classifier tests and restored after every test. All R14 positive/negative tree cases use the same supported environment. Three absent/empty/relative SystemRoot controls first prove the nine-process positive tree and then demand rejection. This is synthetic classification, never native process ownership evidence.

## Still required

Execute the 12 integrated Windows entry/child identities and the Windows path-policy identity on Windows under the original guard. A green Linux run cannot establish Windows launch, real-child preload, integrated execution/cleanup persistence, or native process ownership. No original assertions were deleted or relaxed; native bodies are preserved.
