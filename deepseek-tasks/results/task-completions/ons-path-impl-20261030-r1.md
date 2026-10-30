# Immutable completion receipt — ONS path implementation

- deliveryId: 52e27912-fe0d-4892-9485-cb217471be6f
- actualTaskId: /root/ons_path_impl
- actualAgentIdentity: /root/ons_path_impl (collaboration canonical task name)
- sourceThreadId: not applicable; current-task subagent
- owner: Luna implementation task
- parentThreadId: 01a16425-eb5d-7801-a4df-5d155ae7e774
- completedAtUtc: 2026-10-29T18:43:21Z
- completedAtLocal: 2026-10-30 02:43:21 Asia/Shanghai
- stopWrites: true
- status: DONE_WITH_CONCERNS / TESTS_NOT_RUN
- reportPath: C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-path-impl-20261030-report.md
- errorsPath: C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-path-impl-20261030-errors.md

Scope: Only the four activated leaves in APP and N: electron/services/game-process.js, src/utils/ResourceActionHandlers.ts, src/tests/game-launch-engine-tools-execution.spec.ts, and src/tests/game-launch-invalid-config-handler.spec.ts. APP/N had identical leaf text before editing and were identical after exact four-leaf sync. Pre-existing APP dirty and untracked content was preserved.

Facts: ONS root selection now prefers same-drive ASCII relative roots (same path becomes `.`), otherwise permits only a bounded ASCII drive-absolute root; unsupported combinations return GAME_ENGINE_ROOT_PATH_UNSUPPORTED with a user-facing handler message. The fixed 242-byte bound was checked against the v0.7.6 256-byte `ScriptHandler::fopen` buffer and longest 12-byte fixed script marker. Main source review caught and the implementation fixed mixed-separator drive-root comparison before this receipt. Tests were added/updated for normal, reject, config-preservation, reservation-release retry, identity, and consumer-message contracts.

Executed: source/design review, read-only Git/diff checks, targeted `git diff --check`, and exact APP-to-N synchronization with line comparison. No tests, TypeScript, Build, application, engine, GUI, native, install, or real-data access was performed. Token/window/ACK behavior remains unverified; Unicode-relative, cross-drive Unicode, and arbitrary game-asset path support are not claimed.
