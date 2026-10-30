# Immutable completion receipt — ONS path integration design

- deliveryId: c267cc36-89fe-49ab-8429-8e19e7f5bcf1
- actualTaskId: /root/ons_path_integration_design
- actualAgentIdentity: /root/ons_path_integration_design (collaboration canonical task name; standalone threadId not exposed)
- sourceThreadId: not applicable; current-task subagent
- parentThreadId: 01a16425-eb5d-7801-a4df-5d155ae7e774
- completedAtUtc: 2026-10-29T18:21:34Z
- completedAtLocal: 2026-10-30 Asia/Shanghai
- stopWrites: true
- status: DESIGN_ONLY_READY_FOR_MAIN_REVIEW
- reportPath: C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-path-integration-design-20261030.md
- errorsPath: C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results/ons-path-integration-design-20261030-errors.md

Facts: Step1 same Chinese cwd plus absolute root exited -1 with script-open error; Step2 only root='.' produced PID27048/window metadata and later exit0, but token visual/application ACK not proved. Current buildToolLaunchPlan already chooses entryDirectory for resource cwd, yet always emits absolute ONS root. Proposed minimal contract preserves custom cwd/entry/persistent identity, selects printable-ASCII relative root or ASCII absolute fallback, and explicitly rejects unrepresentable/unsupported combinations with consumer-visible code. Unicode relative or cross-drive Unicode root is not claimed compatible; no junction/native platform proposed. Exact four APP leaves, controlled cases and future application runtime matrix are in report; N sync requires main activation.

Executed: read-only project/source/Git and official public source inspection. Only report/errors/this receipt written. No APP/N/QA/shared mutation, no app/engine/GUI/tests/types/Build/native/install/downloaded execution/real SaveData access/Git writes or derived tasks. No implementation authority inferred; design delivery is not acceptance.
